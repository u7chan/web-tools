import type { AnimationClip } from "three"

export type TimelineTick = {
  frame: number
  ratio: number
  major: boolean
  label: string | null
  align: "start" | "center" | "end"
}

const STANDARD_FPS = [120, 60, 50, 48, 30, 25, 24, 15, 12] as const
const DEFAULT_FPS = 30
const MIN_DT = 1 / 125
const MIN_LABEL_GAP = 48
const MIN_END_LABEL_GAP = 30
const MIN_TICK_GAP = 8

/**
 * Estimates the clip's authored frame rate from its smallest positive keyframe
 * interval when it closely matches a standard animation rate, falling back to 30 fps.
 */
export function detectClipFps(
  clip: Pick<AnimationClip, "tracks"> | null | undefined,
): number {
  if (!clip) return DEFAULT_FPS
  let minDt = Number.POSITIVE_INFINITY
  for (const track of clip.tracks) {
    const { times } = track
    for (let i = 1; i < times.length; i++) {
      const dt = (times[i] ?? 0) - (times[i - 1] ?? 0)
      if (dt >= MIN_DT && dt < minDt) minDt = dt
    }
  }
  if (!Number.isFinite(minDt)) return DEFAULT_FPS
  const estimated = 1 / minDt
  for (const fps of STANDARD_FPS) {
    if (Math.abs(estimated - fps) / fps <= 0.03) return fps
  }
  return DEFAULT_FPS
}

export function clipFrameCount(duration: number, fps: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  return Math.max(1, Math.round(duration * fps))
}

export function frameAt(
  time: number,
  duration: number,
  totalFrames: number,
): number {
  if (totalFrames <= 0 || duration <= 0 || !Number.isFinite(time)) return 0
  const ratio = Math.min(1, Math.max(0, time / duration))
  return Math.min(totalFrames, Math.max(0, Math.round(ratio * totalFrames)))
}

function niceFrameStep(raw: number): number {
  if (raw <= 1) return 1
  const power = 10 ** Math.floor(Math.log10(raw))
  const scaled = raw / power
  const base = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10
  return base * power
}

function pickMinorStep(
  majorStep: number,
  totalFrames: number,
  widthPx: number,
): number | null {
  for (const divisor of [5, 4, 2]) {
    if (majorStep % divisor !== 0) continue
    const step = majorStep / divisor
    if ((step / totalFrames) * widthPx >= MIN_TICK_GAP) return step
  }
  return null
}

export function buildTimelineTicks(
  totalFrames: number,
  widthPx: number,
): TimelineTick[] {
  if (totalFrames <= 0 || widthPx <= 0) return []
  const maxMajors = Math.max(2, Math.floor(widthPx / MIN_LABEL_GAP))
  const majorStep = niceFrameStep(totalFrames / maxMajors)
  const minorStep = pickMinorStep(majorStep, totalFrames, widthPx)
  const step = minorStep ?? majorStep

  const ticks: TimelineTick[] = []
  let lastLabelX = -Number.POSITIVE_INFINITY

  for (let frame = 0; frame < totalFrames; frame += step) {
    const ratio = frame / totalFrames
    const x = ratio * widthPx
    const isMajor = frame % majorStep === 0
    const nearEnd = widthPx - x < MIN_END_LABEL_GAP
    const showLabel =
      isMajor &&
      (frame === 0 || (!nearEnd && x - lastLabelX >= MIN_LABEL_GAP * 0.8))
    if (showLabel) lastLabelX = x
    ticks.push({
      frame,
      ratio,
      major: isMajor,
      label: showLabel ? String(frame) : null,
      align: frame === 0 ? "start" : "center",
    })
  }

  const showEndLabel = widthPx - lastLabelX >= MIN_END_LABEL_GAP
  ticks.push({
    frame: totalFrames,
    ratio: 1,
    major: true,
    label: showEndLabel ? String(totalFrames) : null,
    align: "end",
  })

  return ticks
}
