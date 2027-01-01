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
  MeshDepthMaterial,
} from "three"
import { castVisibleShadow } from "../src/scene-helpers.ts"
import { highlightSide } from "../src/selection.ts"
import { ToonStyle, withOutlinedMeshesOnly } from "../src/toon.ts"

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

test("only surfaces faded out completely cast no shadow", () => {
  const faded = new MeshBasicMaterial({ transparent: true, opacity: 0 })
  const glass = new MeshBasicMaterial({ transparent: true, opacity: 0.5 })
  // Without blending the opacity has no effect, so this one is drawn solid.
  const opaque = new MeshBasicMaterial({ opacity: 0 })
  const depth = new MeshDepthMaterial()
  const casts = (mesh: Mesh, materialIndex: number | null) => {
    const group = materialIndex === null ? null : { materialIndex }
    const rest = [null, mesh, null, null, mesh.geometry, depth, group] as never
    mesh.onBeforeShadow(...(rest as Parameters<Mesh["onBeforeShadow"]>))
    const isCast = depth.depthWrite
    mesh.onAfterShadow(...(rest as Parameters<Mesh["onAfterShadow"]>))
    expect(depth.depthWrite).toBe(true)
    return isCast
  }

  const parts = new Mesh(new BoxGeometry(), [faded, glass, opaque])
  castVisibleShadow(parts)
  expect([0, 1, 2].map((index) => casts(parts, index))).toEqual([
    false,
    true,
    true,
  ])
  const single = new Mesh(new BoxGeometry(), faded)
  castVisibleShadow(single)
  expect(casts(single, null)).toBe(false)
  faded.opacity = 1
  expect(casts(single, null)).toBe(true)
})

test("toon materials follow source alphaTest and opacity updates", () => {
  const toonStyle = new ToonStyle({} as never)
  const source = new MeshBasicMaterial({ opacity: 1, alphaTest: 0.5 })
  const toon = toonStyle.materialFor(source, true)
  expect(toon.alphaTest).toBe(0.5)

  source.opacity = 0.32
  source.alphaTest = 0.16
  source.transparent = true
  toonStyle.sync()
  expect(toon.opacity).toBeCloseTo(0.32)
  expect(toon.alphaTest).toBeCloseTo(0.16)
  expect(toon.transparent).toBe(true)

  source.opacity = 1
  source.alphaTest = 0.5
  source.transparent = false
  toonStyle.sync()
  expect(toon.opacity).toBe(1)
  expect(toon.alphaTest).toBe(0.5)
  expect(toon.transparent).toBe(false)
  toonStyle.clear()
})
