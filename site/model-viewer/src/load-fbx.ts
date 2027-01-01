import {
  Loader,
  LoadingManager,
  type Material,
  Texture,
  TextureLoader,
} from "three"
import { FBXLoader } from "three/addons/loaders/FBXLoader.js"
import { TGALoader } from "three/addons/loaders/TGALoader.js"
import { inspectFbx } from "./fbx-inspect.ts"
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
  private readonly images = new TextureLoader()
  private readonly tga = new TGALoader()
  private readonly files: SuppliedFiles

  constructor(files: SuppliedFiles) {
    super()
    this.files = files
  }

  override load(path: string): Texture {
    if (/^(blob|data):/.test(path)) {
      return this.start(path, { file: "", status: "embedded" })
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
    return this.start(this.files.url(file), {
      file: file.name,
      status: "external",
    })
  }

  private start(url: string, resolution: Resolution): Texture {
    const isTga =
      /\.tga$/i.test(resolution.file) || url.startsWith("data:image/tga")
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
  manager.addHandler(/.*/, textures)

  try {
    const root = new FBXLoader(manager).parse(buffer, "")
    const inspection = inspectFbx(buffer)
    await textures.settled()
    return {
      root,
      clips: root.animations,
      textureUses: (_mesh, material) =>
        collectTextureUses(material, textures.resolutions),
      statsOf: (mesh) => {
        const { ID } = mesh as typeof mesh & { ID?: number }
        return inspection.models.get(ID ?? -1) ?? null
      },
      about: {
        format: inspection.format === "binary" ? "FBX" : "FBX (ASCII)",
        version: (inspection.version / 1000).toFixed(1),
        creator: inspection.creator,
        copyright: null,
        upAxis: inspection.upAxis,
        centimetresPerUnit: inspection.unitScale,
        extensions: [],
      },
    }
  } catch (cause) {
    throw new ModelLoadError(describeFailure(cause), { cause })
  }
}
