import type { AnimationClip, Group, Material, Mesh, Texture } from "three"
import type { MeshStats } from "./mesh-stats.ts"

export type TextureStatus = "external" | "embedded" | "missing" | "unsupported"

export type TextureUse = {
  slot: string
  file: string
  status: TextureStatus
  texture: Texture | null
}

export type ModelFacts = {
  format: string
  version: string
  creator: string | null
  copyright: string | null
  upAxis: "X" | "Y" | "Z" | null
  centimetresPerUnit: number
  extensions: string[]
}

/** What a format-specific loader has to provide. */
export type ParsedModel = {
  root: Group
  clips: AnimationClip[]
  about: ModelFacts
  textureUses: (mesh: Mesh, material: Material) => TextureUse[]
  /** Counts taken from the file itself, or null to count the loaded geometry. */
  statsOf: (mesh: Mesh) => MeshStats | null
}

export type LoadedModel = {
  file: File
  root: Group
  meshes: Mesh[]
  stats: Map<Mesh, MeshStats>
  materials: Map<Material, TextureUse[]>
  boneCount: number
  clips: AnimationClip[]
  about: ModelFacts
  dispose: () => void
}

/** Its message is written for the user and shown as is. */
export class ModelLoadError extends Error {}
