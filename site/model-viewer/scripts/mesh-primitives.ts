type Vec2 = [number, number]
type Vec3 = [number, number, number]
type Corner = { vertex: number; uv: Vec2 }

export type PolyMesh = {
  positions: Vec3[]
  faces: Corner[][]
  normals: Vec3[][]
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1
  return [a[0] / length, a[1] / length, a[2] / length]
}

const SMOOTHING_COSINE = Math.cos((42 * Math.PI) / 180)

function finish(positions: Vec3[], faces: Corner[][]): PolyMesh {
  const at = (corner: Corner | undefined) =>
    positions[corner?.vertex ?? 0] as Vec3
  const faceVector = (face: Corner[]) => {
    const sum: Vec3 = [0, 0, 0]
    for (let i = 1; i < face.length - 1; i++) {
      const part = cross(
        sub(at(face[i]), at(face[0])),
        sub(at(face[i + 1]), at(face[0])),
      )
      sum[0] += part[0]
      sum[1] += part[1]
      sum[2] += part[2]
    }
    return sum
  }

  const volume = faces.reduce(
    (sum, face) => sum + dot(faceVector(face), at(face[0])),
    0,
  )
  const oriented = volume < 0 ? faces.map((face) => [...face].reverse()) : faces

  const vectors = oriented.map(faceVector)
  const around = new Map<number, number[]>()
  oriented.forEach((face, index) => {
    for (const { vertex } of face) {
      const list = around.get(vertex) ?? []
      list.push(index)
      around.set(vertex, list)
    }
  })
  const normals = oriented.map((face, index) => {
    const own = unit(vectors[index] as Vec3)
    return face.map(({ vertex }) => {
      const sum: Vec3 = [0, 0, 0]
      for (const neighbour of around.get(vertex) ?? []) {
        const vector = vectors[neighbour] as Vec3
        if (dot(unit(vector), own) < SMOOTHING_COSINE) continue
        sum[0] += vector[0]
        sum[1] += vector[1]
        sum[2] += vector[2]
      }
      return unit(sum)
    })
  })
  return { positions, faces: oriented, normals }
}

/** A box whose faces bulge into each other; higher `squareness` means flatter faces. */
export function softBox(size: Vec3, divisions = 10, squareness = 5): PolyMesh {
  const positions: Vec3[] = []
  const faces: Corner[][] = []
  const welded = new Map<string, number>()

  const place = (cube: Vec3) => {
    const key = cube.map((value) => value.toFixed(4)).join()
    const known = welded.get(key)
    if (known !== undefined) return known
    const warped = cube.map((value) => Math.tan((value * Math.PI) / 4))
    const norm =
      warped.reduce((sum, value) => sum + Math.abs(value) ** squareness, 0) **
      (1 / squareness)
    positions.push(
      warped.map((value, axis) => (value / norm) * (size[axis] ?? 1)) as Vec3,
    )
    welded.set(key, positions.length - 1)
    return positions.length - 1
  }

  for (const axis of [0, 1, 2]) {
    for (const side of [-1, 1]) {
      const corner = (i: number, j: number): Corner => {
        const u = i / divisions
        const v = j / divisions
        const cube: Vec3 = [0, 0, 0]
        cube[axis] = side
        const [right, up] = axis === 1 ? [0, 2] : axis === 0 ? [2, 1] : [0, 1]
        cube[right as number] = u * 2 - 1
        cube[up as number] = v * 2 - 1
        return { vertex: place(cube), uv: [u, v] }
      }
      for (let i = 0; i < divisions; i++) {
        for (let j = 0; j < divisions; j++) {
          const quad = [
            corner(i, j),
            corner(i + 1, j),
            corner(i + 1, j + 1),
            corner(i, j + 1),
          ]
          const flips = axis === 2 ? side < 0 : side > 0
          faces.push(flips ? quad.reverse() : quad)
        }
      }
    }
  }
  return finish(positions, faces)
}

/** Revolves `[radius, height]` points around Y. Open ends are closed with one n-gon. */
export function lathe(profile: Vec2[], segments = 24): PolyMesh {
  const positions: Vec3[] = []
  const faces: Corner[][] = []
  const rings = profile.map(([radius, height]) => {
    if (radius === 0) {
      positions.push([0, height, 0])
      return Array<number>(segments).fill(positions.length - 1)
    }
    return Array.from({ length: segments }, (_, i) => {
      const angle = (i / segments) * Math.PI * 2
      positions.push([
        Math.sin(angle) * radius,
        height,
        Math.cos(angle) * radius,
      ])
      return positions.length - 1
    })
  })

  const corner = (ring: number, i: number): Corner => ({
    vertex: rings[ring]?.[i % segments] ?? 0,
    uv: [i / segments, ring / (profile.length - 1)],
  })
  for (let ring = 0; ring < profile.length - 1; ring++) {
    for (let i = 0; i < segments; i++) {
      const quad = [
        corner(ring, i),
        corner(ring, i + 1),
        corner(ring + 1, i + 1),
        corner(ring + 1, i),
      ]
      faces.push(
        quad.filter(
          (item, at) => item.vertex !== quad[(at + 1) % quad.length]?.vertex,
        ),
      )
    }
  }

  const cap = (ring: number, reversed: boolean) => {
    if (profile[ring]?.[0] === 0) return
    const face = Array.from({ length: segments }, (_, i): Corner => {
      const angle = (i / segments) * Math.PI * 2
      return {
        vertex: rings[ring]?.[i] ?? 0,
        uv: [0.5 + Math.sin(angle) / 2, 0.5 - Math.cos(angle) / 2],
      }
    })
    faces.push(reversed ? face.reverse() : face)
  }
  cap(0, true)
  cap(profile.length - 1, false)
  return finish(positions, faces)
}

export function sphere(radius: number, rings = 10, segments = 20): PolyMesh {
  return lathe(
    Array.from({ length: rings + 1 }, (_, i): Vec2 => {
      const angle = (i / rings) * Math.PI
      const isPole = i === 0 || i === rings
      return [isPole ? 0 : Math.sin(angle) * radius, -Math.cos(angle) * radius]
    }),
    segments,
  )
}
