import { unzlibSync } from "three/addons/libs/fflate.module.js"
import { type MeshStats, measurePolygons } from "./mesh-stats.ts"

export type FbxInspection = {
  format: "binary" | "ascii"
  version: number
  creator: string | null
  upAxis: "X" | "Y" | "Z" | null
  /** Centimetres per file unit. */
  unitScale: number
  /** Keyed by Model id, because one Geometry can be instanced by several Models. */
  models: Map<number, MeshStats>
}

type RawFacts = {
  version: number
  creator: string | null
  upAxis: number | null
  unitScale: number | null
  geometries: Map<number, MeshStats>
  connections: [child: number, parent: number][]
}

const BINARY_MAGIC = "Kaydara FBX Binary"
const AXES = ["X", "Y", "Z"] as const

export function inspectFbx(buffer: ArrayBuffer): FbxInspection {
  const head = new TextDecoder("latin1").decode(
    new Uint8Array(buffer, 0, Math.min(BINARY_MAGIC.length, buffer.byteLength)),
  )
  const isBinary = head === BINARY_MAGIC
  const facts = isBinary ? readBinary(buffer) : readAscii(buffer)

  const models = new Map<number, MeshStats>()
  for (const [child, parent] of facts.connections) {
    const stats = facts.geometries.get(child)
    if (stats) models.set(parent, stats)
  }

  return {
    format: isBinary ? "binary" : "ascii",
    version: facts.version,
    creator: facts.creator,
    upAxis: AXES[facts.upAxis ?? -1] ?? null,
    unitScale: facts.unitScale || 1,
    models,
  }
}

function emptyFacts(): RawFacts {
  return {
    version: 0,
    creator: null,
    upAxis: null,
    unitScale: null,
    geometries: new Map(),
    connections: [],
  }
}

function readBinary(buffer: ArrayBuffer): RawFacts {
  const view = new DataView(buffer)
  const decoder = new TextDecoder()
  const facts = emptyFacts()
  facts.version = view.getUint32(23, true)

  const wide = facts.version >= 7500
  const headerSize = wide ? 25 : 13
  const readOffset = (at: number) =>
    wide ? Number(view.getBigUint64(at, true)) : view.getUint32(at, true)

  type Node = { name: string; props: number; children: number; end: number }

  const readNode = (at: number): Node | null => {
    if (at + headerSize > buffer.byteLength) return null
    const end = readOffset(at)
    if (end === 0) return null
    const propsLength = readOffset(at + (wide ? 16 : 8))
    const nameLength = view.getUint8(at + headerSize - 1)
    const nameStart = at + headerSize
    const props = nameStart + nameLength
    return {
      name: decoder.decode(new Uint8Array(buffer, nameStart, nameLength)),
      props,
      children: props + propsLength,
      end,
    }
  }

  function* nodes(from: number, to: number) {
    let at = from
    while (at < to) {
      const node = readNode(at)
      if (!node || node.end <= at) return
      yield node
      at = node.end
    }
  }

  const readString = (at: number) => {
    const length = view.getUint32(at + 1, true)
    return {
      value: decoder.decode(new Uint8Array(buffer, at + 5, length)),
      next: at + 5 + length,
    }
  }
  const readInt64 = (at: number) => Number(view.getBigInt64(at + 1, true))
  /** Ids are 64-bit in current exporters and 32-bit in some older ones. */
  const readId = (at: number) => {
    const type = String.fromCharCode(view.getUint8(at))
    if (type === "L") return { value: readInt64(at), next: at + 9 }
    if (type === "I") {
      return { value: view.getInt32(at + 1, true), next: at + 5 }
    }
    return null
  }
  const readNumber = (at: number) => {
    const type = String.fromCharCode(view.getUint8(at))
    if (type === "D") return view.getFloat64(at + 1, true)
    if (type === "F") return view.getFloat32(at + 1, true)
    if (type === "I") return view.getInt32(at + 1, true)
    if (type === "L") return readInt64(at)
    return null
  }
  const readInt32Array = (at: number) => {
    const length = view.getUint32(at + 1, true)
    const compressed = view.getUint32(at + 5, true) === 1
    const byteLength = compressed ? view.getUint32(at + 9, true) : length * 4
    const bytes = new Uint8Array(buffer.slice(at + 13, at + 13 + byteLength))
    const raw = compressed
      ? unzlibSync(bytes, { out: new Uint8Array(length * 4) })
      : bytes
    return new Int32Array(raw.buffer, raw.byteOffset, length)
  }

  const readSettings = (from: number, to: number) => {
    for (const block of nodes(from, to)) {
      if (block.name !== "Properties70") continue
      for (const entry of nodes(block.children, block.end)) {
        let cursor = readString(entry.props)
        const key = cursor.value
        if (key !== "UpAxis" && key !== "UnitScaleFactor") continue
        for (let i = 0; i < 3; i++) cursor = readString(cursor.next)
        const value = readNumber(cursor.next)
        if (key === "UpAxis") facts.upAxis = value
        else facts.unitScale = value
      }
    }
  }

  for (const top of nodes(27, buffer.byteLength)) {
    if (top.name === "Creator") {
      facts.creator = readString(top.props).value
    } else if (top.name === "GlobalSettings") {
      readSettings(top.children, top.end)
    } else if (top.name === "Connections") {
      for (const link of nodes(top.children, top.end)) {
        const child = readId(readString(link.props).next)
        const parent = child && readId(child.next)
        if (parent) facts.connections.push([child.value, parent.value])
      }
    } else if (top.name === "Objects") {
      for (const object of nodes(top.children, top.end)) {
        if (object.name !== "Geometry") continue
        let vertexCount = 0
        let indices: Int32Array | null = null
        for (const part of nodes(object.children, object.end)) {
          if (part.name === "Vertices") {
            vertexCount = view.getUint32(part.props + 1, true) / 3
          } else if (part.name === "PolygonVertexIndex") {
            indices = readInt32Array(part.props)
          }
        }
        const id = readId(object.props)
        if (id && indices) {
          facts.geometries.set(id.value, measurePolygons(vertexCount, indices))
        }
      }
    }
  }
  return facts
}

function readAscii(buffer: ArrayBuffer): RawFacts {
  const text = new TextDecoder().decode(buffer)
  const facts = emptyFacts()
  const number = (pattern: RegExp) => {
    const match = text.match(pattern)
    return match ? Number(match[1]) : null
  }

  facts.version = number(/FBXVersion:\s*(\d+)/) ?? 0
  facts.creator = text.match(/^\s*Creator:\s*"([^"]*)"/m)?.[1] ?? null
  facts.upAxis = number(/"UpAxis"[^\n]*,\s*(-?\d+)\s*$/m)
  facts.unitScale = number(/"UnitScaleFactor"[^\n]*,\s*([\d.eE+-]+)\s*$/m)

  const geometryStart = /^\tGeometry:\s*(\d+)[^\n]*\{/gm
  for (const match of text.matchAll(geometryStart)) {
    const start = match.index + match[0].length
    const closing = text.indexOf("\n\t}", start)
    const body = text.slice(start, closing < 0 ? undefined : closing)
    const vertices = body.match(/\bVertices:\s*\*(\d+)/)
    const indices = body.match(/\bPolygonVertexIndex:[^{]*\{\s*a:([^}]*)\}/)
    if (!vertices || !indices?.[1]) continue
    facts.geometries.set(
      Number(match[1]),
      measurePolygons(
        Number(vertices[1]) / 3,
        indices[1].split(",").map(Number),
      ),
    )
  }

  for (const match of text.matchAll(/^\s*C:\s*"O[OP]",\s*(\d+),\s*(\d+)/gm)) {
    facts.connections.push([Number(match[1]), Number(match[2])])
  }
  return facts
}
