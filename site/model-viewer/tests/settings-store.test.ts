import { describe, expect, test } from "bun:test"
import {
  DEFAULT_SETTINGS,
  loadSettings,
  parseSettings,
  STORAGE_KEY,
  saveSettings,
} from "../src/settings-store.ts"

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

describe("settings-store", () => {
  test("saves and restores rendering and light settings", () => {
    const storage = memoryStorage()
    const custom = {
      ...DEFAULT_SETTINGS,
      projection: "orthographic" as const,
      wireframe: "overlay" as const,
      shading: "toon" as const,
      toonShade: false,
      outlineScale: 2.5,
      outlineColor: "#112233",
      background: "custom" as const,
      backgroundColor: "#abcdef",
      exposure: 1.4,
      light: "custom" as const,
      lightDirection: [0, 0.6, 0.8] as [number, number, number],
      floor: true,
      floorScale: 2,
      floorTint: "custom" as const,
      floorColor: "#334455",
      grid: false,
      skeleton: true,
      skeletonXray: false,
      skeletonLabels: "name" as const,
      skeletonGhost: true,
      grounded: true,
    }
    saveSettings(custom, storage)
    expect(loadSettings(storage)).toEqual(custom)
  })

  test("falls back to defaults for malformed or out-of-range values", () => {
    const parsed = parseSettings({
      projection: "invalid",
      shading: 123,
      exposure: 99,
      outlineScale: -5,
      outlineColor: "red",
      lightDirection: [0, 0, 0],
      grid: "no",
    })
    expect(parsed.projection).toBe(DEFAULT_SETTINGS.projection)
    expect(parsed.shading).toBe(DEFAULT_SETTINGS.shading)
    expect(parsed.exposure).toBe(2.5)
    expect(parsed.outlineScale).toBe(0)
    expect(parsed.outlineColor).toBe(DEFAULT_SETTINGS.outlineColor)
    expect(parsed.lightDirection).toBeNull()
    expect(parsed.grid).toBe(DEFAULT_SETTINGS.grid)
  })

  test("normalizes saved light direction vectors", () => {
    const parsed = parseSettings({ lightDirection: [3, 4, 0] })
    expect(parsed.lightDirection).toEqual([0.6, 0.8, 0])
  })

  test("tolerates broken JSON and throwing storage", () => {
    const broken = memoryStorage({ [STORAGE_KEY]: "{broken" })
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS)

    const throwing = {
      getItem: () => {
        throw new Error("denied")
      },
      setItem: () => {
        throw new Error("quota")
      },
    }
    expect(loadSettings(throwing)).toEqual(DEFAULT_SETTINGS)
    expect(() => saveSettings(DEFAULT_SETTINGS, throwing)).not.toThrow()
  })
})
