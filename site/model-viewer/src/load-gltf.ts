import {
  LoadingManager,
  type Material,
  type Mesh,
  type Texture,
  type WebGLRenderer,
} from "three"
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js"
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js"
import { ModelLoadError, type ParsedModel, type TextureUse } from "./model.ts"
import { baseName, type SuppliedFiles } from "./supplied-files.ts"

type TextureRef = { index: number }
type GltfMaterial = {
  pbrMetallicRoughness?: {
    baseColorTexture?: TextureRef
    metallicRoughnessTexture?: TextureRef
  }
  normalTexture?: TextureRef
  occlusionTexture?: TextureRef
  emissiveTexture?: TextureRef
  extensions?: Record<string, unknown>
}
export type GltfJson = {
  asset: { version: string; generator?: string; copyright?: string }
  extensionsUsed?: string[]
  buffers?: { uri?: string }[]
  images?: { uri?: string; name?: string; mimeType?: string }[]
  textures?: {
    source?: number
    extensions?: Record<string, { source?: number }>
  }[]
  materials?: GltfMaterial[]
}

const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a

export function readGltfJson(buffer: ArrayBuffer): GltfJson {
  const view = new DataView(buffer)
  const isBinary =
    buffer.byteLength >= 20 && view.getUint32(0, true) === GLB_MAGIC
  let text: ArrayBuffer | Uint8Array<ArrayBuffer> = buffer
  if (isBinary) {
    if (view.getUint32(4, true) < 2) {
      throw new ModelLoadError(
        "glTF 1.0 には対応していません。glTF 2.0 で書き出し直してください。",
      )
    }
    if (view.getUint32(16, true) !== JSON_CHUNK) {
      throw new ModelLoadError("GLB の構造が壊れているため読み取れません。")
    }
    const length = view.getUint32(12, true)
    if (20 + length > buffer.byteLength) {
      throw new ModelLoadError(
        "GLB が途中で切れているため読み取れません。ファイルを取得し直してください。",
      )
    }
    text = new Uint8Array(buffer, 20, length)
  }
  try {
    const json = JSON.parse(new TextDecoder().decode(text)) as GltfJson
    if (json.asset?.version) return json
  } catch {}
  throw new ModelLoadError(
    "glTF として読み取れませんでした。ファイルが壊れていないか確認してください。",
  )
}

const isInline = (uri: string) => /^(blob|data):/.test(uri)

const decodeUri = (uri: string) => {
  try {
    return decodeURIComponent(uri)
  } catch {
    return uri
  }
}

function assertBuffersSupplied(json: GltfJson, files: SuppliedFiles) {
  const missing = (json.buffers ?? [])
    .map(({ uri }) => uri)
    .filter((uri) => uri !== undefined)
    .filter((uri) => !isInline(uri) && !files.find(decodeUri(uri)))
    .map((uri) => baseName(decodeUri(uri)))
  if (missing.length === 0) return
  throw new ModelLoadError(
    `${missing.join("、")} が必要です。.gltf と同じフォルダのファイルをまとめて選択するか、フォルダごとドロップしてください。`,
  )
}

function textureUses(
  json: GltfJson,
  definition: GltfMaterial,
  material: Material,
  files: SuppliedFiles,
): TextureUse[] {
  const loaded = material as unknown as Record<string, Texture | null>
  const pbr = definition.pbrMetallicRoughness
  const isUnlit = "KHR_materials_unlit" in (definition.extensions ?? {})
  const slots: [string, string, TextureRef | undefined][] = [
    ["カラー", "map", pbr?.baseColorTexture],
    ["金属/粗さ", "roughnessMap", pbr?.metallicRoughnessTexture],
    ["法線", "normalMap", definition.normalTexture],
    ["AO", "aoMap", definition.occlusionTexture],
    ["発光", "emissiveMap", definition.emissiveTexture],
  ]
  return slots.flatMap(([slot, property, ref]) => {
    const source = ref && json.textures?.[ref.index]
    if (!source) return []
    const alternative = Object.values(source.extensions ?? {}).find(
      (extension) => extension.source !== undefined,
    )
    const image = json.images?.[alternative?.source ?? source.source ?? -1]
    const uri = image?.uri
    const isEmbedded = uri === undefined || isInline(uri)
    const isSupplied = isEmbedded || files.findImage(decodeUri(uri)) !== null
    const texture = loaded[property] ?? null
    return {
      slot,
      file: isEmbedded ? image?.name || "" : baseName(decodeUri(uri)),
      status: !isSupplied
        ? "missing"
        : // Unlit materials legitimately drop every slot except the base colour.
          !texture && (property === "map" || !isUnlit)
          ? "unsupported"
          : isEmbedded
            ? "embedded"
            : "external",
      texture,
    }
  })
}

const draco = new DRACOLoader()

export async function loadGltf(
  buffer: ArrayBuffer,
  files: SuppliedFiles,
  renderer: WebGLRenderer,
): Promise<ParsedModel> {
  const json = readGltfJson(buffer)
  assertBuffersSupplied(json, files)

  const manager = new LoadingManager()
  manager.setURLModifier((url) => {
    // The slash stops hosts that merely begin with this origin from matching.
    // Same-origin URLs are the bundled decoders; anything else a model names must
    // come from the user's files, so opening a model never contacts another server.
    if (isInline(url) || url.startsWith(`${location.origin}/`)) return url
    const path = decodeUri(url)
    const file = files.find(path) ?? files.findImage(path)
    return file ? files.url(file) : "data:,"
  })
  const ktx2 = new KTX2Loader(manager).detectSupport(renderer)
  const loader = new GLTFLoader(manager)
    .setDRACOLoader(draco)
    .setKTX2Loader(ktx2)
    .setMeshoptDecoder(MeshoptDecoder)

  try {
    const gltf = await loader.parseAsync(buffer, "")
    const describe = (_mesh: Mesh, material: Material) => {
      const reference = gltf.parser.associations.get(material)
      const definition = json.materials?.[reference?.materials ?? -1]
      return definition ? textureUses(json, definition, material, files) : []
    }
    return {
      root: gltf.scene,
      clips: gltf.animations,
      textureUses: describe,
      statsOf: () => null,
      about: {
        format:
          new DataView(buffer).getUint32(0, true) === GLB_MAGIC
            ? "GLB"
            : "glTF",
        version: json.asset.version,
        creator: json.asset.generator ?? null,
        copyright: json.asset.copyright ?? null,
        upAxis: "Y",
        centimetresPerUnit: 100,
        extensions: json.extensionsUsed ?? [],
      },
    }
  } finally {
    ktx2.dispose()
  }
}
