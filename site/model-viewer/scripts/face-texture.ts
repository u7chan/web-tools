import { crc32, deflateSync } from "node:zlib"

const WIDTH = 256
const HEIGHT = 160

const capsule = (
  x: number,
  y: number,
  [ax, ay, bx, by]: [number, number, number, number],
  radius: number,
) => {
  const dx = bx - ax
  const dy = by - ay
  const along = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)
  const t = Math.min(1, Math.max(0, along))
  return Math.hypot(x - ax - dx * t, y - ay - dy * t) - radius
}

const smile = (x: number, y: number) => {
  if (y < 92) return Number.POSITIVE_INFINITY
  return Math.abs(Math.hypot(x - 128, y - 84) - 26) - 4.5
}

function chunk(type: string, data: Uint8Array) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

export function facePng(): Uint8Array {
  const rows = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const distance = Math.min(
        capsule(x, y, [78, 58, 78, 76], 13),
        capsule(x, y, [178, 58, 178, 76], 13),
        smile(x, y),
      )
      const ink = Math.min(1, Math.max(0, 0.5 - distance))
      const mix = (from: number, to: number) => from + (to - from) * ink
      const at = y * (WIDTH * 3 + 1) + 1 + x * 3
      rows[at] = mix(28, 150)
      rows[at + 1] = mix(36, 240)
      rows[at + 2] = mix(44, 224)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(WIDTH, 0)
  header.writeUInt32BE(HEIGHT, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return new Uint8Array(
    Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows, { level: 9 })),
      chunk("IEND", new Uint8Array()),
    ]),
  )
}
