import type { PolyMesh } from "./mesh-primitives.ts"

type Json = Record<string, unknown>

const FLOAT = 5126
const UNSIGNED_SHORT = 5123
const VERTEX_BUFFER = 34962
const INDEX_BUFFER = 34963

export class GlbBuilder {
  readonly nodes: Json[] = []
  readonly materials: Json[] = []
  readonly skins: Json[] = []
  readonly animations: Json[] = []
  readonly sceneRoots: number[] = []
  private readonly meshes: Json[] = []
  private readonly images: Json[] = []
  private readonly accessors: Json[] = []
  private readonly bufferViews: Json[] = []
  private readonly chunks: Uint8Array[] = []
  private byteLength = 0

  private addView(data: Uint8Array, target?: number) {
    this.bufferViews.push({
      buffer: 0,
      byteOffset: this.byteLength,
      byteLength: data.byteLength,
      target,
    })
    const padded = new Uint8Array(Math.ceil(data.byteLength / 4) * 4)
    padded.set(data)
    this.chunks.push(padded)
    this.byteLength += padded.byteLength
    return this.bufferViews.length - 1
  }

  addFloats(rows: number[][], options: { target?: number; bounds?: boolean }) {
    const width = rows[0]?.length ?? 1
    const data = new Float32Array(rows.flat())
    const extreme = (pick: (...values: number[]) => number) =>
      Array.from({ length: width }, (_, axis) =>
        rows.reduce(
          (found, _row, i) => pick(found, data[i * width + axis] ?? 0),
          data[axis] ?? 0,
        ),
      )
    this.accessors.push({
      bufferView: this.addView(new Uint8Array(data.buffer), options.target),
      componentType: FLOAT,
      count: rows.length,
      type: width === 1 ? "SCALAR" : `VEC${width}`,
      ...(options.bounds && { min: extreme(Math.min), max: extreme(Math.max) }),
    })
    return this.accessors.length - 1
  }

  addMat4s(matrices: number[][]) {
    const data = new Float32Array(matrices.flat())
    this.accessors.push({
      bufferView: this.addView(new Uint8Array(data.buffer)),
      componentType: FLOAT,
      count: matrices.length,
      type: "MAT4",
    })
    return this.accessors.length - 1
  }

  private addJoints(rows: [number, number, number, number][]) {
    const data = new Uint16Array(rows.flat())
    this.accessors.push({
      bufferView: this.addView(new Uint8Array(data.buffer), VERTEX_BUFFER),
      componentType: UNSIGNED_SHORT,
      count: rows.length,
      type: "VEC4",
    })
    return this.accessors.length - 1
  }

  addMesh(
    name: string,
    source: PolyMesh,
    scale: number,
    material: number,
    skinJoint?: number,
  ) {
    const positions: number[][] = []
    const normals: number[][] = []
    const uvs: number[][] = []
    const index: number[] = []
    const known = new Map<string, number>()

    source.faces.forEach((face, faceIndex) => {
      const corners = face.map(({ vertex, uv }, i) => {
        const normal = source.normals[faceIndex]?.[i] ?? [0, 1, 0]
        const key = [vertex, ...normal.map((n) => n.toFixed(3)), ...uv].join()
        const existing = known.get(key)
        if (existing !== undefined) return existing
        const position = source.positions[vertex] ?? [0, 0, 0]
        positions.push(position.map((value) => value * scale))
        normals.push(normal)
        uvs.push([uv[0], 1 - uv[1]])
        known.set(key, positions.length - 1)
        return positions.length - 1
      })
      for (let i = 1; i < corners.length - 1; i++) {
        index.push(corners[0] ?? 0, corners[i] ?? 0, corners[i + 1] ?? 0)
      }
    })

    const attributes: Record<string, number> = {
      POSITION: this.addFloats(positions, {
        target: VERTEX_BUFFER,
        bounds: true,
      }),
      NORMAL: this.addFloats(normals, { target: VERTEX_BUFFER }),
      TEXCOORD_0: this.addFloats(uvs, { target: VERTEX_BUFFER }),
    }
    if (skinJoint !== undefined) {
      attributes.JOINTS_0 = this.addJoints(
        positions.map(() => [skinJoint, 0, 0, 0]),
      )
      attributes.WEIGHTS_0 = this.addFloats(
        positions.map(() => [1, 0, 0, 0]),
        { target: VERTEX_BUFFER },
      )
    }
    this.accessors.push({
      bufferView: this.addView(
        new Uint8Array(new Uint16Array(index).buffer),
        INDEX_BUFFER,
      ),
      componentType: UNSIGNED_SHORT,
      count: index.length,
      type: "SCALAR",
    })
    this.meshes.push({
      name,
      primitives: [
        { attributes, indices: this.accessors.length - 1, material },
      ],
    })
    return this.meshes.length - 1
  }

  /** Returns a texture index; every image gets exactly one texture. */
  addPng(name: string, data: Uint8Array) {
    this.images.push({
      name,
      mimeType: "image/png",
      bufferView: this.addView(data),
    })
    return this.images.length - 1
  }

  build(generator: string): Uint8Array<ArrayBuffer> {
    const json = {
      asset: { version: "2.0", generator },
      scene: 0,
      scenes: [{ nodes: this.sceneRoots }],
      nodes: this.nodes,
      meshes: this.meshes,
      materials: this.materials,
      ...(this.skins.length > 0 && { skins: this.skins }),
      textures: this.images.map((_, source) => ({ source })),
      images: this.images,
      animations: this.animations,
      accessors: this.accessors,
      bufferViews: this.bufferViews,
      buffers: [{ byteLength: this.byteLength }],
    }
    const text = Buffer.from(JSON.stringify(json))
    const jsonChunk = Buffer.alloc(Math.ceil(text.length / 4) * 4, " ")
    text.copy(jsonChunk)
    const binChunk = Buffer.concat(this.chunks)

    const header = Buffer.alloc(20)
    header.write("glTF", 0)
    header.writeUInt32LE(2, 4)
    header.writeUInt32LE(28 + jsonChunk.length + binChunk.length, 8)
    header.writeUInt32LE(jsonChunk.length, 12)
    header.write("JSON", 16)
    const binHeader = Buffer.alloc(8)
    binHeader.writeUInt32LE(binChunk.length, 0)
    binHeader.write("BIN\0", 4)
    return new Uint8Array(
      Buffer.concat([header, jsonChunk, binHeader, binChunk]),
    )
  }
}
