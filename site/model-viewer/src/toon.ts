import {
  type Camera,
  Color,
  DataTexture,
  type Material,
  type Mesh,
  MeshToonMaterial,
  NearestFilter,
  NoToneMapping,
  type Object3D,
  RedFormat,
  type Texture,
  type WebGLRenderer,
} from "three"
import { OutlineEffect } from "three/addons/effects/OutlineEffect.js"

const OUTLINE_THICKNESS = 0.004
/** Brightness from the side facing away from the light to the side facing it. */
const SHADED_STEPS = [70, 70, 160, 255]
const FLAT_STEPS = [255, 255, 255, 255]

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
    new Uint8Array(SHADED_STEPS),
    SHADED_STEPS.length,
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
  /** Relative to the default thickness; 0 draws no outline. */
  outlineScale = 1
  readonly outlineColor = new Color()

  constructor(private readonly renderer: WebGLRenderer) {
    this.outline = new OutlineEffect(renderer)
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

  /** Without shading every surface is as bright as one facing the light. */
  setShaded(isShaded: boolean) {
    this.steps.image.data?.set(isShaded ? SHADED_STEPS : FLAT_STEPS)
    this.steps.needsUpdate = true
  }

  /** Follows opacity edits, which are made on the original materials. */
  sync() {
    for (const { source, toon } of this.materials.values()) {
      const alphaTestChanged = toon.alphaTest > 0 !== source.alphaTest > 0
      const transparentChanged = toon.transparent !== source.transparent
      toon.opacity = source.opacity
      toon.alphaTest = source.alphaTest
      toon.depthWrite = source.depthWrite
      toon.transparent = source.transparent
      // An outline hull would show through glass and ignore cut-out shapes.
      toon.userData.outlineParameters = {
        visible: !source.transparent && source.alphaTest === 0,
        thickness: OUTLINE_THICKNESS * this.outlineScale,
        color: this.outlineColor.toArray(),
      }
      if (alphaTestChanged || transparentChanged) toon.needsUpdate = true
    }
  }

  /** Has to run before the model is drawn, which then covers the hull's inside. */
  renderOutline(model: Object3D, camera: Camera) {
    if (this.outlineScale === 0) return
    const { renderer } = this
    const { toneMapping } = renderer
    // Keeps the outline in exactly the chosen colour, whatever the exposure.
    renderer.toneMapping = NoToneMapping
    try {
      withOutlinedMeshesOnly(model, () =>
        this.outline.renderOutline(model as never, camera),
      )
    } finally {
      renderer.toneMapping = toneMapping
    }
  }

  clear() {
    for (const { toon } of this.materials.values()) toon.dispose()
    this.materials.clear()
  }
}
