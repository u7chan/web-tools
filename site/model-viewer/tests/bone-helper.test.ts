import { describe, expect, test } from "bun:test"
import { Bone, Group } from "three"
import { BoneOverlay, collectBones } from "../src/bone-helper.ts"

function makeRig() {
  const root = new Group()
  const hips = new Bone()
  hips.name = "Hips"
  hips.position.set(0, 1, 0)

  const spine = new Bone()
  spine.name = "Spine"
  spine.position.set(0, 0.3, 0)

  const head = new Bone()
  head.name = "Head"
  head.position.set(0, 0.35, 0)

  const leftLeg = new Bone()
  leftLeg.name = "LeftLeg"
  leftLeg.position.set(0.15, -0.5, 0)

  hips.add(spine, leftLeg)
  spine.add(head)
  root.add(hips)
  root.updateMatrixWorld(true)
  return { root, hips, spine, head, leftLeg }
}

describe("bone-helper", () => {
  test("collects bones in DFS order with parent indices and depths", () => {
    const { root } = makeRig()
    const entries = collectBones(root)
    expect(
      entries.map(({ index, name, parentIndex, depth }) => ({
        index,
        name,
        parentIndex,
        depth,
      })),
    ).toEqual([
      { index: 0, name: "Hips", parentIndex: null, depth: 0 },
      { index: 1, name: "Spine", parentIndex: 0, depth: 1 },
      { index: 2, name: "Head", parentIndex: 1, depth: 2 },
      { index: 3, name: "LeftLeg", parentIndex: 0, depth: 1 },
    ])
  })

  test("tracks updated bone world positions including leaf bones", () => {
    const { root, hips, head } = makeRig()
    const overlay = new BoneOverlay(root)
    expect(overlay.positions[0]?.y).toBeCloseTo(1, 5)
    expect(overlay.positions[2]?.y).toBeCloseTo(1.65, 5)

    hips.position.set(0.5, 1.2, 0)
    head.position.set(0, 0.5, 0)
    root.updateMatrixWorld(true)
    overlay.update()

    expect(overlay.positions[0]?.x).toBeCloseTo(0.5, 5)
    expect(overlay.positions[2]?.y).toBeCloseTo(2.0, 5)
    overlay.dispose()
  })

  test("handles zero-length bones and single-bone skeletons safely", () => {
    const root = new Group()
    const a = new Bone()
    const b = new Bone()
    a.add(b)
    root.add(a)
    root.updateMatrixWorld(true)

    const overlay = new BoneOverlay(root)
    expect(() => overlay.update()).not.toThrow()
    overlay.setXray(false)
    overlay.setPalette(true)
    overlay.setHighlight(0)
    overlay.dispose()
  })
})
