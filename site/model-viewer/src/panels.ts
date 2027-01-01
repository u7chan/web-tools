import type { Color, Material, Mesh, Texture } from "three"
import { Box3, Vector3 } from "three"
import { create, find } from "./dom.ts"
import { formatBytes, formatCount, formatLength } from "./format.ts"
import { sumStats } from "./mesh-stats.ts"
import type { LoadedModel, TextureStatus, TextureUse } from "./model.ts"
import type { Viewer } from "./viewer.ts"

const STATUS_NOTES: Record<TextureStatus, string> = {
  embedded: "埋め込み",
  external: "読み込み済み",
  missing: "ファイルなし",
  unsupported: "未対応の形式",
}

const facts = (list: HTMLElement, rows: [string, string | null][]) =>
  list.replaceChildren(
    ...rows
      .filter((row): row is [string, string] => row[1] !== null)
      .map(([label, value]) =>
        create(
          "div",
          {},
          create("dt", { textContent: label }),
          create("dd", { textContent: value }),
        ),
      ),
  )

const nameOf = (model: LoadedModel, mesh: Mesh) =>
  (mesh.userData.originalName as string | undefined) ||
  (mesh.userData.name as string | undefined) ||
  mesh.name ||
  `メッシュ ${model.meshes.indexOf(mesh) + 1}`

export function renderHud(
  model: LoadedModel,
  gridCell: number | null,
  selected: Mesh | null,
) {
  const total = sumStats(model.stats.values())
  const unit = model.about.centimetresPerUnit
  find("#hud").hidden = false
  facts(find("#hud-facts"), [
    ["頂点", formatCount(total.vertices)],
    ["ポリゴン", formatCount(total.polygons)],
    [
      "三角形",
      total.triangles === total.polygons ? null : formatCount(total.triangles),
    ],
    ["1マス", gridCell === null ? null : formatLength(gridCell * unit)],
    ["選択", selected && nameOf(model, selected)],
  ])
}

export function renderFacts(model: LoadedModel) {
  const { about } = model
  const total = sumStats(model.stats.values())
  const size = new Box3().setFromObject(model.root).getSize(new Vector3())
  const length = (value: number) =>
    formatLength(value * about.centimetresPerUnit)
  const textures = new Set(
    [...model.materials.values()]
      .flat()
      .map(({ file, texture }) => (texture ? texture.source : file)),
  )
  const keepsPolygons = total.triangles !== total.polygons
  const count = (value: number) => (value > 0 ? formatCount(value) : null)

  facts(find("#facts"), [
    ["ファイル", model.file.name],
    ["ファイルサイズ", formatBytes(model.file.size)],
    ["形式", `${about.format} ${about.version}`.trim()],
    ["作成ソフト", about.creator],
    ["著作権表記", about.copyright],
    ["大きさ（幅 × 高さ × 奥行）", size.toArray().map(length).join(" × ")],
    ["単位", `1 = ${formatLength(about.centimetresPerUnit)}`],
    ["上方向", about.upAxis],
    ["頂点数", formatCount(total.vertices)],
    ["ポリゴン数", formatCount(total.polygons)],
    ["四角形", keepsPolygons ? count(total.quads) : null],
    ["五角形以上", keepsPolygons ? count(total.ngons) : null],
    ["三角形に分割した数", keepsPolygons ? count(total.triangles) : null],
    ["メッシュ", formatCount(model.meshes.length)],
    ["マテリアル", formatCount(model.materials.size)],
    ["テクスチャ", formatCount(textures.size)],
    ["ボーン", count(model.boneCount)],
    ["アニメーション", count(model.clips.length)],
    ["拡張機能", about.extensions.join("、") || null],
  ])
}

function thumbnail(texture: Texture): HTMLElement | null {
  const size = 72
  const canvas = create("canvas", { width: size, height: size })
  try {
    canvas
      .getContext("2d")
      ?.drawImage(texture.image as CanvasImageSource, 0, 0, size, size)
    return canvas
  } catch {
    // GPU-compressed and raw-pixel textures have no drawable image.
    return null
  }
}

function textureRow({ slot, file, status, texture }: TextureUse) {
  const isBroken = status === "missing" || status === "unsupported"
  const picture = texture && thumbnail(texture)
  return create(
    "li",
    { className: isBroken ? "broken" : "" },
    picture ?? create("span", { className: "blank" }),
    create(
      "div",
      {},
      create("span", { textContent: slot }),
      create("small", {
        textContent: [file, STATUS_NOTES[status]].filter(Boolean).join(" · "),
      }),
    ),
  )
}

type Tintable = Material & { color?: Color }

export function renderMaterials(model: LoadedModel, viewer: Viewer) {
  const uses = new Map<Material, number>()
  for (const mesh of model.meshes) {
    for (const material of [mesh.material].flat()) {
      uses.set(material, (uses.get(material) ?? 0) + 1)
    }
  }

  const rows = [...model.materials].map(([material, textures], index) => {
    const { color } = material as Tintable
    const name = material.name || `マテリアル ${index + 1}`

    const swatch = create("input", {
      type: "color",
      value: color ? `#${color.getHexString()}` : "#ffffff",
      disabled: !color,
      title: "色を変更（ファイルは書き換わりません）",
      oninput: () => {
        color?.set(swatch.value)
        viewer.invalidate()
      },
    })
    swatch.setAttribute("aria-label", `${name} の色`)

    const opacity = create("input", {
      type: "range",
      min: "0",
      max: "1",
      step: "0.01",
      value: String(material.opacity),
      oninput: () => {
        material.opacity = Number(opacity.value)
        const isTransparent = wasTransparent || material.opacity < 1
        if (material.transparent !== isTransparent) {
          material.transparent = isTransparent
          material.needsUpdate = true
        }
        viewer.invalidate()
      },
    })
    const wasTransparent = material.transparent
    opacity.setAttribute("aria-label", `${name} の不透明度`)

    const kind = material.type.replace(/^Mesh|Material$/g, "")
    return create(
      "li",
      {},
      create(
        "div",
        { className: "material" },
        swatch,
        create(
          "div",
          {},
          create("strong", { textContent: name }),
          create("small", {
            textContent: `${kind} · ${uses.get(material) ?? 0} メッシュで使用`,
          }),
        ),
      ),
      create("label", { className: "range" }, "不透明度", opacity),
      ...(textures.length > 0
        ? [create("ul", { className: "textures" }, ...textures.map(textureRow))]
        : []),
    )
  })
  find("#materials").replaceChildren(...rows)
}

export function renderParts(model: LoadedModel, viewer: Viewer) {
  const rows = model.meshes.map((mesh) => {
    const name = nameOf(model, mesh)
    const stats = model.stats.get(mesh)
    const visible = create("input", {
      type: "checkbox",
      checked: true,
      onchange: () => viewer.setHidden(mesh, !visible.checked),
    })
    visible.setAttribute("aria-label", `${name} を表示`)
    return create(
      "li",
      {},
      visible,
      create(
        "button",
        {
          type: "button",
          title: "選択して拡大表示",
          onclick: () => viewer.focus(mesh),
        },
        create("span", { textContent: name }),
        create("small", {
          textContent: `頂点 ${formatCount(stats?.vertices ?? 0)} · ポリゴン ${formatCount(stats?.polygons ?? 0)}`,
        }),
      ),
    )
  })
  find("#parts").replaceChildren(...rows)
}

export function markSelectedPart(model: LoadedModel, selected: Mesh | null) {
  const rows = find("#parts").children
  model.meshes.forEach((mesh, index) => {
    const row = rows[index]
    if (!row) return
    row.ariaCurrent = mesh === selected ? "true" : null
    if (mesh === selected) row.scrollIntoView({ block: "nearest" })
  })
}
