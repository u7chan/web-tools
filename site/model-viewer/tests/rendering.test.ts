import { expect, test } from "bun:test"
import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Line,
  Mesh,
  MeshBasicMaterial,
} from "three"
import { highlightSide } from "../src/selection.ts"
import { withOutlinedMeshesOnly } from "../src/toon.ts"

test("only meshes with normals are drawn in the outline pass", () => {
  const solid = new Mesh(new BoxGeometry())
  const withoutNormals = new Mesh(new BoxGeometry().deleteAttribute("normal"))
  const line = new Line(new BufferGeometry())
  withoutNormals.layers.set(3)
  const model = new Group().add(solid, withoutNormals, line)
  const masks = () => [solid, withoutNormals, line].map((o) => o.layers.mask)
  const before = masks()

  let during: number[] = []
  withOutlinedMeshesOnly(model, () => {
    during = masks()
  })
  expect(during).toEqual([1, 0, 0])
  expect(masks()).toEqual(before)
  expect(() =>
    withOutlinedMeshesOnly(model, () => {
      throw new Error("lost context")
    }),
  ).toThrow()
  expect(masks()).toEqual(before)
})

test("the highlight covers the sides that the shown materials draw", () => {
  const material = (side: typeof FrontSide | typeof BackSide) =>
    new MeshBasicMaterial({ side })
  expect(highlightSide(material(FrontSide))).toBe(FrontSide)
  expect(highlightSide(material(BackSide))).toBe(BackSide)
  expect(highlightSide(new MeshBasicMaterial({ side: DoubleSide }))).toBe(
    DoubleSide,
  )
  expect(highlightSide([material(FrontSide), material(BackSide)])).toBe(
    DoubleSide,
  )
})
