import { MathUtils, Vector3 } from "three"
import { find } from "./dom.ts"
import type { Viewer } from "./viewer.ts"

/** The ball's radius as a share of half the pad; the margin is for light from behind. */
const BALL = 0.5
const KEY_STEP = MathUtils.degToRad(5)
const AMBIENT = 0.16

/**
 * Turns a point on the pad, in ball radii from the centre, into the direction
 * towards the light as seen by the camera (x right, y up, z to the viewer).
 * The rim is light from the side, and twice the radius is light from behind.
 */
export function directionAt(x: number, y: number): Vector3 {
  const reach = Math.hypot(x, y)
  if (reach <= 1) return new Vector3(x, y, Math.sqrt(1 - reach * reach))
  const angle = (Math.min(reach, 2) * Math.PI) / 2
  const side = Math.sin(angle) / reach
  return new Vector3(x * side, y * side, Math.cos(angle))
}

/** The inverse of `directionAt`. */
export function pointFor({ x, y, z }: Vector3): { x: number; y: number } {
  if (z >= 0) return { x, y }
  const side = Math.hypot(x, y)
  const reach = Math.acos(Math.max(z, -1)) / (Math.PI / 2)
  if (side < 1e-6) return { x: 0, y: reach }
  return { x: (x / side) * reach, y: (y / side) * reach }
}

function describe({ x, y, z }: Vector3) {
  const degrees = (radians: number) => Math.round(MathUtils.radToDeg(radians))
  const across = degrees(Math.atan2(x, z))
  const up = degrees(Math.asin(MathUtils.clamp(y, -1, 1)))
  return `${across < 0 ? "左" : "右"} ${Math.abs(across)}°、${up < 0 ? "下" : "上"} ${Math.abs(up)}°`
}

function drawBall(context: CanvasRenderingContext2D, light: Vector3) {
  const { width: size } = context.canvas
  const radius = (size / 2) * BALL
  const image = context.createImageData(size, size)
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = (column + 0.5 - size / 2) / radius
      const y = (size / 2 - row - 0.5) / radius
      const reach = Math.hypot(x, y)
      const coverage = (1 - reach) * radius + 0.5
      if (coverage <= 0) continue
      const z = Math.sqrt(Math.max(0, 1 - reach * reach))
      const lit = Math.max(0, x * light.x + y * light.y + z * light.z)
      const level = 255 * (AMBIENT + (1 - AMBIENT) * lit) ** (1 / 2.2)
      const alpha = 255 * Math.min(1, coverage)
      image.data.set([level, level, level, alpha], (row * size + column) * 4)
    }
  }
  context.putImageData(image, 0, 0)
}

function drawHandle(context: CanvasRenderingContext2D, light: Vector3) {
  const { canvas } = context
  const scale = canvas.width / canvas.clientWidth
  const radius = 6 * scale
  const half = canvas.width / 2
  const point = pointFor(light)
  const inside = (value: number) =>
    MathUtils.clamp(
      half + value * half * BALL,
      radius * 1.4,
      2 * half - radius * 1.4,
    )
  context.beginPath()
  context.arc(inside(point.x), inside(-point.y), radius, 0, Math.PI * 2)
  context.fillStyle = getComputedStyle(canvas).color
  context.fill()
  context.lineWidth = 2 * scale
  context.strokeStyle = "#fff"
  context.stroke()
}

/** A ball lit like the model. Dragging over it moves the light. */
export function setUpLightPad(viewer: Viewer) {
  const pad = find<HTMLCanvasElement>("#light-pad")
  const custom = find<HTMLInputElement>('input[name="light"][value="custom"]')
  const context = pad.getContext("2d")
  let light = new Vector3(0, 0, 1)

  const draw = () => {
    // The pad has no size while its panel is closed.
    if (!context || pad.clientWidth === 0) return
    pad.width = pad.height = Math.round(
      pad.clientWidth * Math.min(devicePixelRatio, 2),
    )
    drawBall(context, light)
    drawHandle(context, light)
  }
  const move = (direction: Vector3) => {
    if (!custom.checked) custom.click()
    viewer.setLightFromView(direction)
  }

  viewer.onLightChange = (direction) => {
    light = direction
    pad.ariaValueText = describe(direction)
    draw()
  }
  new ResizeObserver(draw).observe(pad)
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw)

  const follow = ({ clientX, clientY }: PointerEvent) => {
    const { left, top, width } = pad.getBoundingClientRect()
    const half = width / 2
    move(
      directionAt(
        (clientX - left - half) / (half * BALL),
        (half - clientY + top) / (half * BALL),
      ),
    )
  }
  pad.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return
    pad.setPointerCapture(event.pointerId)
    follow(event)
  })
  pad.addEventListener("pointermove", (event) => {
    if (pad.hasPointerCapture(event.pointerId)) follow(event)
  })
  pad.addEventListener("keydown", (event) => {
    const step = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    }[event.key]
    if (!step) return
    event.preventDefault()
    const [across = 0, up = 0] = step
    const limit = Math.PI / 2 - 0.01
    const height = MathUtils.clamp(
      Math.asin(MathUtils.clamp(light.y, -1, 1)) + up * KEY_STEP,
      -limit,
      limit,
    )
    const turn = Math.atan2(light.x, light.z) + across * KEY_STEP
    move(new Vector3().setFromSphericalCoords(1, Math.PI / 2 - height, turn))
  })
  setUpStageDrag(find("#stage"), () => light, move)
}

/** Dragging over the model with L held moves the light instead of the camera. */
function setUpStageDrag(
  stage: HTMLElement,
  current: () => Vector3,
  move: (direction: Vector3) => void,
) {
  let isHeld = false
  let drag: { id: number; x: number; y: number } | null = null
  let swallowsClick = false

  const hold = (next: boolean) => {
    isHeld = next
    stage.classList.toggle("aiming", isHeld || drag !== null)
  }
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key.toLowerCase() === "l") hold(true)
  })
  window.addEventListener("keyup", (event) => {
    if (event.key.toLowerCase() === "l") hold(false)
  })
  window.addEventListener("blur", () => hold(false))

  // Capturing on the parent keeps the press from the camera and the selection.
  stage.addEventListener(
    "pointerdown",
    (event) => {
      swallowsClick = false
      if (!isHeld || !(event.target instanceof HTMLCanvasElement)) return
      event.stopPropagation()
      swallowsClick = true
      const { x, y } = pointFor(current())
      const scale = Math.min(stage.clientWidth, stage.clientHeight) / 4
      drag = {
        id: event.pointerId,
        x: event.clientX / scale - x,
        y: event.clientY / scale + y,
      }
      stage.setPointerCapture(event.pointerId)
    },
    true,
  )
  stage.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return
    const scale = Math.min(stage.clientWidth, stage.clientHeight) / 4
    move(
      directionAt(
        event.clientX / scale - drag.x,
        drag.y - event.clientY / scale,
      ),
    )
  })
  stage.addEventListener("lostpointercapture", (event) => {
    if (drag?.id !== event.pointerId) return
    drag = null
    hold(isHeld)
  })
  stage.addEventListener(
    "click",
    (event) => {
      if (swallowsClick) event.stopPropagation()
      swallowsClick = false
    },
    true,
  )
}
