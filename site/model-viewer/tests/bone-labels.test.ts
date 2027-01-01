import { describe, expect, test } from "bun:test"
import {
  type ProjectedBone,
  pickHoveredBone,
  placeBoneLabels,
} from "../src/bone-labels.ts"

const viewport = { width: 800, height: 600 }

const bone = (
  index: number,
  name: string,
  x: number,
  y: number,
  depth = 0,
  z = 0,
): ProjectedBone => ({ index, name, x, y, depth, z })

describe("bone-labels", () => {
  test("picks the nearest bone within hit radius and breaks ties by depth", () => {
    const points = [
      bone(0, "Back", 100, 100, 0, 0.4),
      bone(1, "Front", 101, 100, 1, -0.2),
      bone(2, "Far", 200, 200, 0, -0.5),
    ]
    expect(pickHoveredBone(points, 100, 100)).toBe(1)
    expect(pickHoveredBone(points, 150, 150)).toBeNull()
    expect(pickHoveredBone(points, 205, 200)).toBe(2)
  })

  test("shows only hovered badge when label mode is off", () => {
    const points = [bone(0, "Hips", 100, 100), bone(1, "Spine", 100, 160)]
    expect(placeBoneLabels(points, "off", null, viewport)).toEqual([])
    const hovered = placeBoneLabels(points, "off", 1, viewport)
    expect(hovered).toHaveLength(1)
    expect(hovered[0]).toMatchObject({
      index: 1,
      text: "#1 Spine",
      highlighted: true,
    })
  })

  test("formats index and name labels and skips overlapping crowded joints", () => {
    const points = [
      bone(0, "Hips", 200, 200, 0),
      bone(1, "Spine", 200, 260, 1),
      bone(2, "Overlap1", 202, 202, 3),
      bone(3, "Overlap2", 203, 203, 4),
    ]
    const byIndex = placeBoneLabels(points, "index", null, viewport)
    expect(byIndex.map((l) => l.text)).toEqual(["0", "1"])

    const byName = placeBoneLabels(points, "name", null, viewport)
    expect(byName.map((l) => l.text)).toEqual(["Hips", "Spine"])
  })

  test("always prioritizes the hovered bone over overlapping neighbors", () => {
    const points = [
      bone(0, "Hips", 200, 200, 0),
      bone(5, "FingerTip", 201, 201, 5),
    ]
    const placed = placeBoneLabels(points, "name", 5, viewport)
    expect(placed).toHaveLength(1)
    expect(placed[0]).toMatchObject({
      index: 5,
      text: "#5 FingerTip",
      highlighted: true,
    })
  })
})
