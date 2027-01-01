import type { Mesh, Object3D, Texture, WebGLRenderer } from "three"
import { loadFbx } from "./load-fbx.ts"
import { loadGltf } from "./load-gltf.ts"
import { measureMesh } from "./mesh-stats.ts"
import { type LoadedModel, ModelLoadError } from "./model.ts"
import { SuppliedFiles } from "./supplied-files.ts"

export const isModelFile = (file: File) => /\.(glb|gltf|fbx)$/i.test(file.name)

/** Anything a model may reference: textures and glTF buffers. */
export const isCompanionFile = (file: File) =>
  /\.(bin|png|jpe?g|webp|avif|ktx2|tga|bmp|gif|tiff?|psd|dds)$/i.test(file.name)

const isMesh = (object: Object3D): object is Mesh =>
  (object as Mesh).isMesh === true

export async function loadModel(
  file: File,
  companions: File[],
  renderer: WebGLRenderer,
): Promise<LoadedModel> {
  const buffer = await file.arrayBuffer()
  if (buffer.byteLength === 0) {
    throw new ModelLoadError("ファイルの中身が空です。")
  }
  const files = new SuppliedFiles(companions)

  try {
    const parsed = /\.fbx$/i.test(file.name)
      ? await loadFbx(buffer, files)
      : await loadGltf(buffer, files, renderer)
    const { root } = parsed

    const lights: Object3D[] = []
    const meshes: Mesh[] = []
    const stats: LoadedModel["stats"] = new Map()
    const materials: LoadedModel["materials"] = new Map()
    let boneCount = 0
    root.traverse((object) => {
      if ("isLight" in object) lights.push(object)
      if ("isBone" in object) boneCount++
      if (!isMesh(object)) return
      meshes.push(object)
      stats.set(object, parsed.statsOf(object) ?? measureMesh(object))
      for (const material of [object.material].flat()) {
        if (materials.has(material)) continue
        materials.set(material, parsed.textureUses(object, material))
      }
    })
    if (meshes.length === 0) {
      throw new ModelLoadError("表示できるメッシュが含まれていません。")
    }
    // The viewer lights every model the same way so that models stay comparable.
    for (const light of lights) light.removeFromParent()

    return {
      file,
      root,
      meshes,
      stats,
      materials,
      boneCount,
      clips: parsed.clips.filter(
        (clip) => clip.duration > 0.01 && clip.tracks.length > 0,
      ),
      about: parsed.about,
      dispose: () => {
        for (const mesh of meshes) mesh.geometry.dispose()
        for (const material of materials.keys()) {
          for (const value of Object.values(material)) {
            if ((value as Texture | null)?.isTexture) value.dispose()
          }
          material.dispose()
        }
        files.dispose()
      },
    }
  } catch (cause) {
    files.dispose()
    if (cause instanceof ModelLoadError) throw cause
    const detail = cause instanceof Error ? cause.message : String(cause)
    throw new ModelLoadError(`モデルを読み込めませんでした（${detail}）`, {
      cause,
    })
  }
}
