import { deflateSync } from "node:zlib"

type Typed =
  | { type: "I" | "L" | "D"; value: number }
  | { type: "S"; value: string }
  | { type: "R"; value: Uint8Array }
  | { type: "d" | "i" | "f" | "l"; value: number[] }

export type FbxNode = { name: string; props: Typed[]; children: FbxNode[] }

export const int = (value: number): Typed => ({ type: "I", value })
export const long = (value: number): Typed => ({ type: "L", value })
export const double = (value: number): Typed => ({ type: "D", value })
export const str = (value: string): Typed => ({ type: "S", value })
export const raw = (value: Uint8Array): Typed => ({ type: "R", value })
export const doubles = (value: number[]): Typed => ({ type: "d", value })
export const ints = (value: number[]): Typed => ({ type: "i", value })
export const floats = (value: number[]): Typed => ({ type: "f", value })
export const longs = (value: number[]): Typed => ({ type: "l", value })

export const node = (
  name: string,
  props: Typed[] = [],
  children: FbxNode[] = [],
): FbxNode => ({ name, props, children })

/** An object whose name is stored as `Class::Name` in ASCII and `Name\0\1Class` in binary. */
export const objectName = (className: string, name: string) =>
  str(`${name}\u0000\u0001${className}`)

const VERSION = 7400
const NULL_RECORD = Buffer.alloc(13)
const FOOTER_ID = Buffer.from("fabcab09d0c8d466b176fb831cf7267e", "hex")
const FOOTER_MAGIC = Buffer.from("f85a8c6adef5d97eece90ce3758f290b", "hex")

const ELEMENT_BYTES = { d: 8, l: 8, f: 4, i: 4 } as const

function encodeProp(prop: Typed): Buffer {
  const tag = Buffer.from(prop.type)
  switch (prop.type) {
    case "I": {
      const body = Buffer.alloc(4)
      body.writeInt32LE(prop.value)
      return Buffer.concat([tag, body])
    }
    case "L": {
      const body = Buffer.alloc(8)
      body.writeBigInt64LE(BigInt(prop.value))
      return Buffer.concat([tag, body])
    }
    case "D": {
      const body = Buffer.alloc(8)
      body.writeDoubleLE(prop.value)
      return Buffer.concat([tag, body])
    }
    case "S":
    case "R": {
      const body = Buffer.from(prop.value as string)
      const length = Buffer.alloc(4)
      length.writeUInt32LE(body.length)
      return Buffer.concat([tag, length, body])
    }
    default: {
      const size = ELEMENT_BYTES[prop.type]
      const body = Buffer.alloc(prop.value.length * size)
      prop.value.forEach((value, i) => {
        const at = i * size
        if (prop.type === "d") body.writeDoubleLE(value, at)
        else if (prop.type === "f") body.writeFloatLE(value, at)
        else if (prop.type === "i") body.writeInt32LE(value, at)
        else body.writeBigInt64LE(BigInt(value), at)
      })
      const packed = deflateSync(body)
      const header = Buffer.alloc(12)
      header.writeUInt32LE(prop.value.length, 0)
      header.writeUInt32LE(1, 4)
      header.writeUInt32LE(packed.length, 8)
      return Buffer.concat([tag, header, packed])
    }
  }
}

function encodeNode(item: FbxNode, offset: number): Buffer {
  const name = Buffer.from(item.name)
  const props = Buffer.concat(item.props.map(encodeProp))
  const header = Buffer.alloc(13)
  const parts: Uint8Array[] = [header, name, props]
  let end = offset + header.length + name.length + props.length
  for (const child of item.children) {
    const encoded = encodeNode(child, end)
    parts.push(encoded)
    end += encoded.length
  }
  if (item.children.length > 0) {
    parts.push(NULL_RECORD)
    end += NULL_RECORD.length
  }
  header.writeUInt32LE(end, 0)
  header.writeUInt32LE(item.props.length, 4)
  header.writeUInt32LE(props.length, 8)
  header.writeUInt8(name.length, 12)
  return Buffer.concat(parts)
}

export function toBinaryFbx(nodes: FbxNode[]): Uint8Array<ArrayBuffer> {
  const version = Buffer.alloc(4)
  version.writeUInt32LE(VERSION)
  const parts: Uint8Array[] = [
    Buffer.from("Kaydara FBX Binary  \u0000\u001a\u0000", "latin1"),
    version,
  ]
  let offset = 27
  for (const item of nodes) {
    const encoded = encodeNode(item, offset)
    parts.push(encoded)
    offset += encoded.length
  }
  parts.push(NULL_RECORD, FOOTER_ID)
  offset += NULL_RECORD.length + FOOTER_ID.length
  parts.push(
    Buffer.alloc(16 - (offset % 16)),
    Buffer.alloc(4),
    version,
    Buffer.alloc(120),
    FOOTER_MAGIC,
  )
  return new Uint8Array(Buffer.concat(parts))
}

function formatProp(prop: Typed): string {
  if (prop.type === "R") {
    return `"${Buffer.from(prop.value).toString("base64")}"`
  }
  if (prop.type !== "S") return String(prop.value)
  const [name, className] = prop.value.split("\u0000\u0001")
  return className === undefined ? `"${name}"` : `"${className}::${name}"`
}

function formatNode(item: FbxNode, depth: number): string {
  const tabs = "\t".repeat(depth)
  const [first] = item.props
  if (first && Array.isArray(first.value)) {
    return `${tabs}${item.name}: *${first.value.length} {\n${tabs}\ta: ${first.value.join(",")}\n${tabs}}\n`
  }
  if (first?.type === "R") {
    return `${tabs}${item.name}: ,\n${tabs}\t${formatProp(first)}\n`
  }
  const props = item.props.map(formatProp).join(", ")
  if (item.children.length === 0 && item.props.length > 0) {
    return `${tabs}${item.name}: ${props}\n`
  }
  const children = item.children.map((child) => formatNode(child, depth + 1))
  return `${tabs}${item.name}: ${props} {\n${children.join("")}${tabs}}\n`
}

export function toAsciiFbx(nodes: FbxNode[]): Uint8Array<ArrayBuffer> {
  const body = nodes
    // ASCII FBX has no bare top-level properties; parsers reject them.
    .filter((item) => item.children.length > 0)
    .map((item) => formatNode(item, 0))
    .join("")
  return new TextEncoder().encode(
    `; FBX ${VERSION / 1000}.0 project file\n${body}`,
  )
}
