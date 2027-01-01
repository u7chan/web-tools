import {
  type Camera,
  type Color,
  DataTexture,
  type Material,
  type Mesh,
  MeshToonMaterial,
  NearestFilter,
  type Object3D,
  RedFormat,
  type Texture,
  type WebGLRenderer,
} from "three"
import { OutlineEffect } from "three/addons/effects/OutlineEffect.js"

const OUTLINE_THICKNESS = 0.004
const OUTLINE_COLOR = [0.02, 0.03, 0.04]

/** The properties that the materials of every supported format may share. */
type Source = Material & {
  color?: Color
  map?: Texture | null
  alphaMap?: Texture | null
  emissive?: Color
  emissiveMap?: Texture | null
  emissiveIntensity?: number
  flatShading?: boolean
}

function shadeSteps() {
  const steps = new DataTexture(
    new Uint8Array([70, 70, 160, 255]),
    4,
    1,
    RedFormat,
  )
  steps.minFilter = steps.magFilter = NearestFilter
  steps.needsUpdate = true
  return steps
}

/**
 * Runs `draw` with only the meshes that can have an outline. OutlineEffect would
 * draw everything else as is, blending translucent surfaces twice.
 */
export function withOutlinedMeshesOnly(model: Object3D, draw: () => void) {
  const masks = new Map<Object3D, number>()
  model.traverse((object) => {
    const { isMesh, geometry } = object as Mesh
    if (isMesh && geometry.hasAttribute("normal")) return
    masks.set(object, object.layers.mask)
    object.layers.disableAll()
  })
  try {
    draw()
  } finally {
    for (const [object, mask] of masks) object.layers.mask = mask
  }
}

/** Draws a model with stepped shading and an ink outline. */
export class ToonStyle {
  private readonly steps = shadeSteps()
  private readonly materials = new Map<
    string,
    { source: Source; toon: MeshToonMaterial }
  >()
  private readonly outline: OutlineEffect

  constructor(renderer: WebGLRenderer) {
    this.outline = new OutlineEffect(renderer, {
      defaultThickness: OUTLINE_THICKNESS,
      defaultColor: OUTLINE_COLOR,
    })
  }

  materialFor(source: Source, hasNormals: boolean): MeshToonMaterial {
    // three.js derives missing normals for its other lit materials, but not for toon.
    const flatShading = !hasNormals || (source.flatShading ?? false)
    const key = `${source.uuid} ${flatShading}`
    const existing = this.materials.get(key)
    if (existing) return existing.toon
    const toon = new MeshToonMaterial({
      name: source.name,
      gradientMap: this.steps,
      map: source.map ?? null,
      alphaMap: source.alphaMap ?? null,
      emissiveMap: source.emissiveMap ?? null,
      emissiveIntensity: source.emissiveIntensity ?? 1,
      vertexColors: source.vertexColors,
      alphaTest: source.alphaTest,
      depthWrite: source.depthWrite,
      visible: source.visible,
    })
    // Sharing the colour keeps edits made in the material panel in step.
    if (source.color) toon.color = source.color
    if (source.emissive) toon.emissive = source.emissive
    // The renderer honours this although the typings omit it for toon materials.
    Object.assign(toon, { flatShading })
    this.materials.set(key, { source, toon })
    this.sync()
    return toon
  }

  /** Follows opacity edits, which are made on the original materials. */
  sync() {
    for (const { source, toon } of this.materials.values()) {
      toon.opacity = source.opacity
      // An outline hull would show through glass and ignore cut-out shapes.
      toon.userData.outlineParameters = {
        visible: !source.transparent && source.alphaTest === 0,
      }
      if (toon.transparent === source.transparent) continue
      toon.transparent = source.transparent
      toon.needsUpdate = true
    }
  }

  /** Has to run before the model is drawn, which then covers the hull's inside. */
  renderOutline(model: Object3D, camera: Camera) {
    withOutlinedMeshesOnly(model, () =>
      this.outline.renderOutline(model as never, camera),
    )
  }

  clear() {
    for (const { toon } of this.materials.values()) toon.dispose()
    this.materials.clear()
  }
}
