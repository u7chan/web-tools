import {
  Loader,
  LoadingManager,
  type Material,
  Texture,
  TextureLoader,
} from "three"
import { FBXLoader } from "three/addons/loaders/FBXLoader.js"
import { TGALoader } from "three/addons/loaders/TGALoader.js"
import { type FbxInspection, inspectFbx } from "./fbx-inspect.ts"
import {
  ModelLoadError,
  type ParsedModel,
  type TextureStatus,
  type TextureUse,
} from "./model.ts"
import { baseName, type SuppliedFiles } from "./supplied-files.ts"

const TEXTURE_SLOTS = {
  map: "カラー",
  normalMap: "法線",
  bumpMap: "バンプ",
  specularMap: "スペキュラ",
  emissiveMap: "発光",
  alphaMap: "透過",
  aoMap: "AO",
  displacementMap: "変位",
  envMap: "反射",
} as const

type Resolution = { file: string; status: TextureStatus }

/** Answers FBXLoader's texture requests from the files the user supplied. */
class SuppliedTextureLoader extends Loader<Texture> {
  readonly resolutions = new Map<Texture, Resolution>()
  private readonly pending: Promise<void>[] = []
  private readonly embeddedUrls: string[] = []
  private readonly images = new TextureLoader()
  private readonly tga = new TGALoader()
  private readonly files: SuppliedFiles

  constructor(files: SuppliedFiles) {
    super()
    this.files = files
  }

  override load(path: string): Texture {
    return this.request(path, false)
  }

  /** Embedded images arrive as nameless blob URLs, so the format must come from the caller. */
  request(path: string, isEmbeddedTga: boolean): Texture {
    if (/^(blob|data):/.test(path)) {
      if (path.startsWith("blob:")) this.embeddedUrls.push(path)
      return this.start(path, { file: "", status: "embedded" }, isEmbeddedTga)
    }
    const file = this.files.findImage(path)
    if (!file) {
      const texture = new Texture()
      this.resolutions.set(texture, {
        file: baseName(path),
        status: "missing",
      })
      return texture
    }
    return this.start(
      this.files.url(file),
      { file: file.name, status: "external" },
      /\.tga$/i.test(file.name),
    )
  }

  private start(url: string, resolution: Resolution, isTga: boolean): Texture {
    const { promise, resolve } = Promise.withResolvers<void>()
    const loader = isTga ? this.tga : this.images
    const texture = loader.load(
      url,
      () => resolve(),
      undefined,
      () => {
        resolution.status = "unsupported"
        resolve()
      },
    )
    this.resolutions.set(texture, resolution)
    this.pending.push(promise)
    return texture
  }

  async settled() {
    await Promise.all(this.pending)
    for (const url of this.embeddedUrls) URL.revokeObjectURL(url)
  }
}

/** FBXLoader picks a handler by the original file name, which it then discards. */
class SuppliedTgaLoader extends Loader<Texture> {
  private readonly textures: SuppliedTextureLoader

  constructor(textures: SuppliedTextureLoader) {
    super()
    this.textures = textures
  }

  override load(path: string): Texture {
    return this.textures.request(path, true)
  }
}

/** The counts are a refinement, so a file they cannot be read from still opens. */
function tryInspect(buffer: ArrayBuffer): FbxInspection | null {
  try {
    return inspectFbx(buffer)
  } catch (cause) {
    console.warn("FBX の統計を読み取れませんでした", cause)
    return null
  }
}

function describeFailure(cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause)
  if (message.includes("Unknown format")) {
    return "FBX として読み取れませんでした。ファイルが壊れていないか確認してください。"
  }
  if (message.includes("version not supported")) {
    return "古い FBX 形式のため開けません。FBX 2011 以降か GLB で書き出し直してください。"
  }
  return `FBX の解析に失敗しました（${message}）`
}

function collectTextureUses(
  material: Material,
  resolutions: Map<Texture, Resolution>,
): TextureUse[] {
  const slots = material as unknown as Record<string, Texture | null>
  const uses: TextureUse[] = []
  for (const [property, slot] of Object.entries(TEXTURE_SLOTS)) {
    const texture = slots[property]
    if (!texture) continue
    const resolution = resolutions.get(texture)
    const status = resolution?.status ?? "missing"
    const isUsable = status === "external" || status === "embedded"
    uses.push({
      slot,
      file: resolution?.file || texture.name,
      status,
      texture: isUsable ? texture : null,
    })
    // A texture without pixels samples as black and would hide the base colour.
    if (!isUsable) slots[property] = null
  }
  return uses
}

export async function loadFbx(
  buffer: ArrayBuffer,
  files: SuppliedFiles,
): Promise<ParsedModel> {
  const textures = new SuppliedTextureLoader(files)
  const manager = new LoadingManager()
  manager.addHandler(/\.tga$/i, new SuppliedTgaLoader(textures))
  manager.addHandler(/.*/, textures)

  try {
    const root = new FBXLoader(manager).parse(buffer, "")
    const inspection = tryInspect(buffer)
    await textures.settled()
    return {
      root,
      clips: root.animations,
      textureUses: (_mesh, material) =>
        collectTextureUses(material, textures.resolutions),
      statsOf: (mesh) => {
        const { ID } = mesh as typeof mesh & { ID?: number }
        return inspection?.models.get(ID ?? -1) ?? null
      },
      about: {
        format: inspection?.format === "ascii" ? "FBX (ASCII)" : "FBX",
        version: inspection ? (inspection.version / 1000).toFixed(1) : "",
        creator: inspection?.creator ?? null,
        copyright: null,
        upAxis: inspection?.upAxis ?? null,
        centimetresPerUnit:
          inspection?.unitScale ?? root.userData.unitScaleFactor ?? 1,
        extensions: [],
      },
    }
  } catch (cause) {
    throw new ModelLoadError(describeFailure(cause), { cause })
  }
}
