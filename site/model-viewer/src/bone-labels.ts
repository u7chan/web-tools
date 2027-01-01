import type { Camera, Vector3 } from "three"
import type { BoneEntry } from "./bone-helper.ts"

export type SkeletonLabelMode = "off" | "index" | "name"

export type ProjectedBone = {
  index: number
  name: string
  depth: number
  x: number
  y: number
  /** NDC depth in [-1, 1]; smaller is closer to the camera. */
  z: number
}

export type PlacedLabel = {
  index: number
  text: string
  /** Joint position in CSS pixels. */
  jointX: number
  jointY: number
  /** Label box origin (top-left) and size in CSS pixels. */
  x: number
  y: number
  width: number
  height: number
  highlighted: boolean
}

const HIT_RADIUS = 14
const LABEL_HEIGHT = 18
const LABEL_PAD_X = 6
const LABEL_OFFSET_X = 9
const LABEL_OFFSET_Y = -20
const COLLISION_PAD = 2

export function projectBones(
  entries: readonly BoneEntry[],
  positions: readonly Vector3[],
  camera: Camera,
  width: number,
  height: number,
  scratch: Vector3,
): ProjectedBone[] {
  const projected: ProjectedBone[] = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const pos = positions[i]
    if (!entry || !pos) continue
    scratch.copy(pos).project(camera)
    if (scratch.z < -1 || scratch.z > 1) continue
    const x = (scratch.x * 0.5 + 0.5) * width
    const y = (0.5 - scratch.y * 0.5) * height
    if (x < -40 || x > width + 40 || y < -40 || y > height + 40) continue
    projected.push({
      index: entry.index,
      name: entry.name,
      depth: entry.depth,
      x,
      y,
      z: scratch.z,
    })
  }
  return projected
}

export function pickHoveredBone(
  points: readonly ProjectedBone[],
  pointerX: number,
  pointerY: number,
  hitRadius = HIT_RADIUS,
): number | null {
  let bestIndex: number | null = null
  let bestDistSq = hitRadius * hitRadius
  let bestZ = Number.POSITIVE_INFINITY

  for (const point of points) {
    const dx = point.x - pointerX
    const dy = point.y - pointerY
    const distSq = dx * dx + dy * dy
    if (distSq > hitRadius * hitRadius) continue
    const noticeablyCloser = distSq + 9 < bestDistSq
    const roughlyTiedCloserZ =
      Math.abs(distSq - bestDistSq) <= 9 && point.z < bestZ
    if (bestIndex === null || noticeablyCloser || roughlyTiedCloserZ) {
      bestIndex = point.index
      bestDistSq = distSq
      bestZ = point.z
    }
  }
  return bestIndex
}

function estimateWidth(text: string): number {
  let units = 0
  for (const char of text) {
    // Wide CJK glyphs roughly take twice the width of ASCII characters.
    units += char.charCodeAt(0) > 0x7f ? 1.8 : 1
  }
  return Math.ceil(units * 6.5) + LABEL_PAD_X * 2
}

type Rect = { x: number; y: number; width: number; height: number }

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width + COLLISION_PAD &&
  a.x + a.width + COLLISION_PAD > b.x &&
  a.y < b.y + b.height + COLLISION_PAD &&
  a.y + a.height + COLLISION_PAD > b.y

function fitRect(
  jointX: number,
  jointY: number,
  width: number,
  height: number,
  viewport: { width: number; height: number },
): Rect {
  const margin = 4
  let x = jointX + LABEL_OFFSET_X
  if (x + width > viewport.width - margin) {
    x = jointX - LABEL_OFFSET_X - width
  }
  x = Math.min(
    Math.max(margin, x),
    Math.max(margin, viewport.width - width - margin),
  )
  let y = jointY + LABEL_OFFSET_Y
  if (y < margin) y = jointY + 8
  y = Math.min(
    Math.max(margin, y),
    Math.max(margin, viewport.height - height - margin),
  )
  return { x, y, width, height }
}

export function placeBoneLabels(
  points: readonly ProjectedBone[],
  mode: SkeletonLabelMode,
  hovered: number | null,
  viewport: { width: number; height: number },
  measure: (text: string) => number = estimateWidth,
): PlacedLabel[] {
  if (points.length === 0 || (mode === "off" && hovered === null)) return []

  const placed: PlacedLabel[] = []
  const hoveredPoint =
    hovered === null ? null : (points.find((p) => p.index === hovered) ?? null)

  if (hoveredPoint) {
    const text = `#${hoveredPoint.index} ${hoveredPoint.name}`
    const width = measure(text)
    const rect = fitRect(
      hoveredPoint.x,
      hoveredPoint.y,
      width,
      LABEL_HEIGHT,
      viewport,
    )
    placed.push({
      index: hoveredPoint.index,
      text,
      jointX: hoveredPoint.x,
      jointY: hoveredPoint.y,
      ...rect,
      highlighted: true,
    })
  }

  if (mode === "off") return placed

  const ordered = points
    .filter((point) => point.index !== hovered)
    .sort((a, b) => a.depth - b.depth || a.z - b.z)

  for (const point of ordered) {
    const text = mode === "index" ? String(point.index) : point.name
    const width = measure(text)
    const rect = fitRect(point.x, point.y, width, LABEL_HEIGHT, viewport)
    if (placed.some((existing) => overlaps(existing, rect))) continue
    placed.push({
      index: point.index,
      text,
      jointX: point.x,
      jointY: point.y,
      ...rect,
      highlighted: false,
    })
  }

  return placed
}

const FONT = '600 11px system-ui, -apple-system, "Hiragino Sans", sans-serif'

/** Renders crisp 2D bone labels on top of the WebGL viewport. */
export class BoneLabelLayer {
  readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D | null
  private width = 0
  private height = 0
  private dpr = 1
  private hasContent = false

  constructor(anchor: HTMLCanvasElement) {
    this.canvas = document.createElement("canvas")
    this.canvas.className = "bone-labels"
    this.canvas.setAttribute("aria-hidden", "true")
    anchor.after(this.canvas)
    this.context = this.canvas.getContext("2d")
  }

  get hasVisibleContent() {
    return this.hasContent
  }

  resize(width: number, height: number, dpr: number) {
    this.width = width
    this.height = height
    this.dpr = dpr
    this.canvas.width = Math.max(1, Math.round(width * dpr))
    this.canvas.height = Math.max(1, Math.round(height * dpr))
    this.hasContent = false
  }

  clear() {
    if (!this.hasContent || !this.context) return
    this.context.setTransform(1, 0, 0, 1, 0, 0)
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.hasContent = false
  }

  measureText(text: string): number {
    if (!this.context) return estimateWidth(text)
    this.context.font = FONT
    return Math.ceil(this.context.measureText(text).width) + LABEL_PAD_X * 2
  }

  draw(labels: readonly PlacedLabel[], isLightBackground: boolean) {
    const context = this.context
    if (!context || this.width === 0 || this.height === 0) return
    if (labels.length === 0) {
      this.clear()
      return
    }

    context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    context.clearRect(0, 0, this.width, this.height)
    context.font = FONT
    context.textBaseline = "middle"
    context.textAlign = "left"

    const normalBg = isLightBackground
      ? "rgba(255, 255, 255, 0.84)"
      : "rgba(20, 26, 30, 0.78)"
    const normalFg = isLightBackground ? "#1b2329" : "#e7ebed"
    const normalBorder = isLightBackground
      ? "rgba(27, 35, 41, 0.18)"
      : "rgba(231, 235, 237, 0.18)"
    const activeBg = isLightBackground ? "#d94816" : "#ffd166"
    const activeFg = isLightBackground ? "#ffffff" : "#1c1914"

    // Draw normal labels first so the hovered badge always sits on top.
    for (const pass of [false, true]) {
      for (const label of labels) {
        if (label.highlighted !== pass) continue
        const bg = label.highlighted ? activeBg : normalBg
        const fg = label.highlighted ? activeFg : normalFg
        const radius = 4

        if (label.highlighted) {
          context.beginPath()
          context.moveTo(label.jointX, label.jointY)
          context.lineTo(
            Math.min(Math.max(label.x, label.jointX), label.x + label.width),
            label.y + label.height / 2,
          )
          context.strokeStyle = activeBg
          context.lineWidth = 1.25
          context.stroke()
        }

        context.beginPath()
        context.roundRect(label.x, label.y, label.width, label.height, radius)
        context.fillStyle = bg
        context.fill()
        if (!label.highlighted) {
          context.strokeStyle = normalBorder
          context.lineWidth = 1
          context.stroke()
        }

        context.fillStyle = fg
        context.fillText(
          label.text,
          label.x + LABEL_PAD_X,
          label.y + label.height / 2 + 0.5,
        )
      }
    }

    this.hasContent = true
  }
}
