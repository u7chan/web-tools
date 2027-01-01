import { expect, test } from "bun:test"
import { directionAt, pointFor } from "../src/light-pad.ts"

test("the pad covers light from the front, the side and behind", () => {
  expect(directionAt(0, 0).z).toBeCloseTo(1)
  expect(directionAt(1, 0).x).toBeCloseTo(1)
  expect(directionAt(0, 2).z).toBeCloseTo(-1)
  expect(directionAt(30, 40).z).toBeCloseTo(-1)
})

test("the handle stays where the light was dragged to", () => {
  for (const [x, y] of [
    [0.3, -0.5],
    [-0.9, 0.2],
    [1.2, 0.7],
    [-0.4, -1.8],
  ] as const) {
    const direction = directionAt(x, y)
    expect(direction.length()).toBeCloseTo(1)
    expect(pointFor(direction).x).toBeCloseTo(x)
    expect(pointFor(direction).y).toBeCloseTo(y)
  }
})
