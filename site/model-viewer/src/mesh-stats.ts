import { InstancedMesh, type Mesh } from "three"

export type MeshStats = {
  vertices: number
  polygons: number
  triangles: number
  quads: number
  ngons: number
  /** Corner count of every polygon in file order; null when the format only stores triangles. */
  polygonSizes: number[] | null
}

export function measurePolygons(
  vertexCount: number,
  polygonVertexIndex: Iterable<number>,
): MeshStats {
  const polygonSizes: number[] = []
  const stats: MeshStats = {
    vertices: vertexCount,
    polygons: 0,
    triangles: 0,
    quads: 0,
    ngons: 0,
    polygonSizes,
  }
  let corners = 0
  for (const index of polygonVertexIndex) {
    corners++
    if (index >= 0) continue
    stats.polygons++
    stats.triangles += Math.max(1, corners - 2)
    if (corners === 4) stats.quads++
    if (corners > 4) stats.ngons++
    polygonSizes.push(corners)
    corners = 0
  }
  return stats
}

export function measureMesh(mesh: Mesh): MeshStats {
  const copies = mesh instanceof InstancedMesh ? mesh.count : 1
  const vertices = mesh.geometry.getAttribute("position")?.count ?? 0
  const corners = mesh.geometry.getIndex()?.count ?? vertices
  const triangles = Math.floor(corners / 3) * copies
  return {
    vertices: vertices * copies,
    polygons: triangles,
    triangles,
    quads: 0,
    ngons: 0,
    polygonSizes: null,
  }
}

export function sumStats(all: Iterable<MeshStats>): MeshStats {
  const total: MeshStats = {
    vertices: 0,
    polygons: 0,
    triangles: 0,
    quads: 0,
    ngons: 0,
    polygonSizes: null,
  }
  for (const stats of all) {
    total.vertices += stats.vertices
    total.polygons += stats.polygons
    total.triangles += stats.triangles
    total.quads += stats.quads
    total.ngons += stats.ngons
  }
  return total
}
