import {
  BufferGeometry,
  InstancedMesh,
  type LineBasicMaterial,
  LineSegments,
  type Mesh,
  SkinnedMesh,
} from "three"

/**
 * FBXLoader emits each polygon as consecutive triangles, so an edge used by two
 * triangles of the same polygon is a diagonal that the author never modelled.
 */
function polygonEdgeIndex(
  positions: ArrayLike<number>,
  polygonSizes: number[],
): number[] {
  const index: number[] = []
  const key = (at: number) =>
    `${positions[at * 3]},${positions[at * 3 + 1]},${positions[at * 3 + 2]}`
  let start = 0
  for (const size of polygonSizes) {
    const corners = Math.max(1, size - 2) * 3
    if (corners === 3) {
      index.push(start, start + 1, start + 1, start + 2, start + 2, start)
      start += 3
      continue
    }
    const edges = new Map<string, [number, number] | null>()
    for (let triangle = start; triangle < start + corners; triangle += 3) {
      for (let side = 0; side < 3; side++) {
        const a = triangle + side
        const b = triangle + ((side + 1) % 3)
        const [from, to] = [key(a), key(b)].sort()
        const edge = `${from}|${to}`
        edges.set(edge, edges.has(edge) ? null : [a, b])
      }
    }
    for (const edge of edges.values()) if (edge) index.push(...edge)
    start += corners
  }
  return index
}

function triangleEdgeIndex(geometry: BufferGeometry): number[] {
  const source = geometry.getIndex()
  const corners = source?.count ?? geometry.getAttribute("position").count
  const at = (corner: number) => source?.getX(corner) ?? corner
  const index: number[] = []
  for (let corner = 0; corner + 2 < corners; corner += 3) {
    const [a, b, c] = [at(corner), at(corner + 1), at(corner + 2)]
    index.push(a, b, b, c, c, a)
  }
  return index
}

/** three.js has no skinned or instanced lines; these flags make it draw GL_LINES. */
const drawAsLines = (mesh: Mesh) =>
  Object.assign(mesh, {
    isMesh: false,
    isLine: true,
    isLineSegments: true,
  }) as unknown as LineSegments

export function createWireframe(
  mesh: Mesh,
  material: LineBasicMaterial,
  polygonSizes: number[] | null,
): LineSegments {
  const source = mesh.geometry
  const position = source.getAttribute("position")
  const geometry = new BufferGeometry()
  for (const name of ["position", "skinIndex", "skinWeight"]) {
    const attribute = source.getAttribute(name)
    if (attribute) geometry.setAttribute(name, attribute)
  }
  geometry.morphAttributes = source.morphAttributes.position
    ? { position: source.morphAttributes.position }
    : {}
  geometry.morphTargetsRelative = source.morphTargetsRelative

  const expectedCorners = polygonSizes?.reduce(
    (sum, size) => sum + Math.max(1, size - 2) * 3,
    0,
  )
  geometry.setIndex(
    polygonSizes && expectedCorners === position.count
      ? polygonEdgeIndex(position.array, polygonSizes)
      : triangleEdgeIndex(source),
  )

  let wireframe: LineSegments
  if (mesh instanceof SkinnedMesh) {
    const skinned = new SkinnedMesh(geometry, material)
    skinned.bind(mesh.skeleton, mesh.bindMatrix)
    wireframe = drawAsLines(skinned)
  } else if (mesh instanceof InstancedMesh) {
    const instanced = new InstancedMesh(geometry, material, mesh.count)
    instanced.instanceMatrix = mesh.instanceMatrix
    wireframe = drawAsLines(instanced)
  } else {
    wireframe = new LineSegments(geometry, material)
  }
  wireframe.morphTargetInfluences = mesh.morphTargetInfluences
  wireframe.morphTargetDictionary = mesh.morphTargetDictionary
  wireframe.frustumCulled = false
  wireframe.raycast = () => {}
  return wireframe
}
