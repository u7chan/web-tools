import { describe, expect, test } from "bun:test"
import {
  buildTimelineTicks,
  clipFrameCount,
  detectClipFps,
  frameAt,
} from "../src/timeline.ts"

const clipFromTimes = (times: number[]) => ({
  tracks: [{ times: Float32Array.from(times) }] as never,
})

describe("timeline", () => {
  test("detects standard frame rates from keyframe intervals", () => {
    expect(detectClipFps(clipFromTimes([0, 1 / 12, 2 / 12]))).toBe(12)
    expect(detectClipFps(clipFromTimes([0, 1 / 24, 2 / 24]))).toBe(24)
    expect(detectClipFps(clipFromTimes([0, 1 / 30, 2 / 30]))).toBe(30)
    expect(detectClipFps(clipFromTimes([0, 1 / 60, 2 / 60]))).toBe(60)
  })

  test("falls back to 30 fps for sparse or empty tracks", () => {
    expect(detectClipFps(clipFromTimes([0, 0.7, 1.5, 3]))).toBe(30)
    expect(detectClipFps(clipFromTimes([]))).toBe(30)
    expect(detectClipFps(null)).toBe(30)
  })

  test("computes total frames and current frame index", () => {
    expect(clipFrameCount(4, 12)).toBe(48)
    expect(clipFrameCount(3, 30)).toBe(90)
    expect(clipFrameCount(0, 30)).toBe(0)
    expect(frameAt(0, 3, 90)).toBe(0)
    expect(frameAt(1.5, 3, 90)).toBe(45)
    // Viewer clamps seeks slightly before duration so looping clips do not wrap.
    expect(frameAt(2.9999, 3, 90)).toBe(90)
  })

  test("builds major and minor ticks with non-overlapping labels", () => {
    const ticks = buildTimelineTicks(90, 420)
    expect(ticks[0]).toMatchObject({
      frame: 0,
      ratio: 0,
      major: true,
      label: "0",
      align: "start",
    })
    expect(ticks.at(-1)).toMatchObject({
      frame: 90,
      ratio: 1,
      major: true,
      label: "90",
      align: "end",
    })
    const labeled = ticks.filter((tick) => tick.label !== null)
    expect(labeled.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < labeled.length; i++) {
      const prev = labeled[i - 1]
      const curr = labeled[i]
      if (!prev || !curr) continue
      expect((curr.ratio - prev.ratio) * 420).toBeGreaterThanOrEqual(30)
    }
    expect(ticks.some((tick) => !tick.major)).toBe(true)
  })

  test("adapts tick density on narrow viewports", () => {
    const narrow = buildTimelineTicks(90, 140)
    const labeled = narrow.filter((tick) => tick.label !== null)
    expect(labeled.length).toBeLessThanOrEqual(4)
    expect(labeled[0]?.label).toBe("0")
    expect(labeled.at(-1)?.label).toBe("90")
  })
})
