import type { Settings } from "./viewer.ts"

export const STORAGE_KEY = "web-tools:model-viewer:settings"

export const DEFAULT_SETTINGS: Settings = {
  projection: "perspective",
  wireframe: "off",
  shading: "original",
  toonShade: true,
  outlineScale: 1,
  outlineColor: "#081d29",
  background: "auto",
  backgroundColor: "#8fb8de",
  exposure: 1,
  light: "auto",
  lightDirection: null,
  rotateSpeed: 2,
  autoRotate: false,
  axes: true,
  axesDepth: true,
  grid: true,
  floor: false,
  floorShade: true,
  floorScale: 1,
  floorTint: "auto",
  floorColor: "#c9a77c",
  doubleSided: false,
  skeleton: false,
  skeletonXray: true,
  skeletonLabels: "off",
  skeletonGhost: false,
  grounded: false,
}

const PROJECTIONS = ["perspective", "orthographic"] as const
const WIREFRAMES = ["off", "overlay", "only"] as const
const SHADINGS = ["original", "toon", "clay", "normal", "uv"] as const
const BACKGROUNDS = ["auto", "white", "gray", "black", "custom"] as const
const LIGHTS = ["auto", "custom"] as const
const FLOOR_TINTS = ["auto", "custom"] as const
const SKELETON_LABELS = ["off", "index", "name"] as const
const HEX_COLOR = /^#[0-9a-f]{6}$/i

const oneOf = <T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback

const bool = (value: unknown, fallback: boolean) =>
  typeof value === "boolean" ? value : fallback

const clamped = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback

const hexColor = (value: unknown, fallback: string) =>
  typeof value === "string" && HEX_COLOR.test(value)
    ? value.toLowerCase()
    : fallback

const direction = (
  value: unknown,
  fallback: [number, number, number] | null,
): [number, number, number] | null => {
  if (value === null) return null
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !value.every(
      (n): n is number => typeof n === "number" && Number.isFinite(n),
    )
  ) {
    return fallback
  }
  const [x, y, z] = value as [number, number, number]
  const length = Math.hypot(x, y, z)
  if (length <= 1e-6) return fallback
  return [x / length, y / length, z / length]
}

export function parseSettings(
  raw: unknown,
  defaults: Settings = DEFAULT_SETTINGS,
): Settings {
  const data =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  return {
    projection: oneOf(data.projection, PROJECTIONS, defaults.projection),
    wireframe: oneOf(data.wireframe, WIREFRAMES, defaults.wireframe),
    shading: oneOf(data.shading, SHADINGS, defaults.shading),
    toonShade: bool(data.toonShade, defaults.toonShade),
    outlineScale: clamped(data.outlineScale, 0, 4, defaults.outlineScale),
    outlineColor: hexColor(data.outlineColor, defaults.outlineColor),
    background: oneOf(data.background, BACKGROUNDS, defaults.background),
    backgroundColor: hexColor(data.backgroundColor, defaults.backgroundColor),
    exposure: clamped(data.exposure, 0.2, 2.5, defaults.exposure),
    light: oneOf(data.light, LIGHTS, defaults.light),
    lightDirection: direction(data.lightDirection, defaults.lightDirection),
    rotateSpeed: clamped(data.rotateSpeed, 0.5, 10, defaults.rotateSpeed),
    autoRotate: bool(data.autoRotate, defaults.autoRotate),
    axes: bool(data.axes, defaults.axes),
    axesDepth: bool(data.axesDepth, defaults.axesDepth),
    grid: bool(data.grid, defaults.grid),
    floor: bool(data.floor, defaults.floor),
    floorShade: bool(data.floorShade, defaults.floorShade),
    floorScale: clamped(data.floorScale, 0.5, 4, defaults.floorScale),
    floorTint: oneOf(data.floorTint, FLOOR_TINTS, defaults.floorTint),
    floorColor: hexColor(data.floorColor, defaults.floorColor),
    doubleSided: bool(data.doubleSided, defaults.doubleSided),
    skeleton: bool(data.skeleton, defaults.skeleton),
    skeletonXray: bool(data.skeletonXray, defaults.skeletonXray),
    skeletonLabels: oneOf(
      data.skeletonLabels,
      SKELETON_LABELS,
      defaults.skeletonLabels,
    ),
    skeletonGhost: bool(data.skeletonGhost, defaults.skeletonGhost),
    grounded: bool(data.grounded, defaults.grounded),
  }
}

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function loadSettings(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
  defaults: Settings = DEFAULT_SETTINGS,
): Settings {
  if (!storage) return { ...defaults }
  try {
    const text = storage.getItem(STORAGE_KEY)
    if (!text) return { ...defaults }
    return parseSettings(JSON.parse(text), defaults)
  } catch {
    return { ...defaults }
  }
}

export function saveSettings(
  settings: Settings,
  storage: Pick<Storage, "setItem"> | null = defaultStorage(),
) {
  if (!storage) return
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Ignore quota or privacy-mode storage errors.
  }
}
