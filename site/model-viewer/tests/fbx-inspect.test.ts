import { describe, expect, test } from "bun:test"
import { type BufferGeometry, LineBasicMaterial, type Mesh } from "three"
import { FBXLoader } from "three/addons/loaders/FBXLoader.js"
import { inspectFbx } from "../src/fbx-inspect.ts"
import { createWireframe } from "../src/wireframe.ts"
import { housePrism } from "./fbx-fixture.ts"
import { type FbxNode, int, toAsciiFbx, toBinaryFbx } from "./fbx-writer.ts"

const with32BitIds = (item: FbxNode): FbxNode => ({
  ...item,
  props: item.props.map((prop) => (prop.type === "L" ? int(prop.value) : prop)),
  children: item.children.map(with32BitIds),
})

describe.each([
  ["binary", toBinaryFbx(housePrism).buffer],
  ["ascii", toAsciiFbx(housePrism).buffer],
] as const)("%s FBX", (format, buffer) => {
  const inspection = inspectFbx(buffer)
  const stats = [...inspection.models.values()]
  const meshes = new FBXLoader()
    .parse(buffer, "")
    .children.map((child) => child as Mesh<BufferGeometry>)

  test("header and scene settings are read", () => {
    expect(inspection).toMatchObject({
      format,
      version: 7400,
      creator: "fixture",
      upAxis: "Z",
      unitScale: 2.54,
    })
  })

  test("polygons are counted as authored, once per model", () => {
    expect(stats).toHaveLength(2)
    expect(stats[0]).toEqual({
      vertices: 10,
      polygons: 8,
      triangles: 2 * 3 + 4 * 2 + 2,
      quads: 4,
      ngons: 2,
      polygonSizes: [5, 5, 4, 4, 4, 4, 3, 3],
    })
  })

  test("the triangle count agrees with what three.js draws", () => {
    for (const mesh of meshes) {
      const corners = mesh.geometry.getAttribute("position").count
      expect(corners / 3).toBe(stats[0]?.triangles ?? 0)
    }
  })

  test("the wireframe omits the diagonals added by triangulation", () => {
    const [mesh] = meshes
    if (!mesh) throw new Error("no mesh")
    const edgeCount = (sizes: number[] | null) =>
      (createWireframe(mesh, new LineBasicMaterial(), sizes).geometry.getIndex()
        ?.count ?? 0) / 2
    expect(edgeCount(stats[0]?.polygonSizes ?? null)).toBe(
      2 * 5 + 4 * 4 + 2 * 3,
    )
    expect(edgeCount(null)).toBe(16 * 3)
  })
})

test("32-bit object ids give the same counts as 64-bit ones", () => {
  const counts = (nodes: FbxNode[]) => inspectFbx(toBinaryFbx(nodes).buffer)
  expect(counts(housePrism.map(with32BitIds))).toEqual(counts(housePrism))
})
