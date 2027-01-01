import {
  AmbientLight,
  type AnimationAction,
  AnimationMixer,
  Box3,
  Box3Helper,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  type LineSegments,
  type Material,
  MathUtils,
  type Mesh,
  MeshNormalMaterial,
  MeshStandardMaterial,
  MOUSE,
  NeutralToneMapping,
  OrthographicCamera,
  PerspectiveCamera,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  type Side,
  Spherical,
  SRGBColorSpace,
  Timer,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js"
import { BoneOverlay } from "./bone-helper.ts"
import {
  BoneLabelLayer,
  type ProjectedBone,
  pickHoveredBone,
  placeBoneLabels,
  projectBones,
  type SkeletonLabelMode,
} from "./bone-labels.ts"
import type { LoadedModel } from "./model.ts"
import {
  Axes,
  castVisibleShadow,
  FloorDisc,
  FloorGrid,
} from "./scene-helpers.ts"
import {
  createHighlight,
  createHighlightMaterial,
  highlightSide,
  pickMesh,
} from "./selection.ts"
import { ToonStyle } from "./toon.ts"
import { createWireframe } from "./wireframe.ts"

export type ViewName = "oblique" | "front" | "side" | "top"
export type Settings = {
  projection: "perspective" | "orthographic"
  wireframe: "off" | "overlay" | "only"
  shading: "original" | "toon" | "clay" | "normal" | "uv"
  toonShade: boolean
  /** Relative to the default thickness. */
  outlineScale: number
  outlineColor: string
  background: "auto" | "white" | "gray" | "black" | "custom"
  backgroundColor: string
  exposure: number
  /** "auto" keeps the light over the viewer's shoulder. */
  light: "auto" | "custom"
  /** Towards the chosen light in scene space. Null until one is chosen. */
  lightDirection: [number, number, number] | null
  rotateSpeed: number
  autoRotate: boolean
  axes: boolean
  axesDepth: boolean
  grid: boolean
  floor: boolean
  floorShade: boolean
  /** Relative to the size that suits the model. */
  floorScale: number
  floorTint: "auto" | "custom"
  floorColor: string
  doubleSided: boolean
  skeleton: boolean
  skeletonXray: boolean
  skeletonLabels: SkeletonLabelMode
  skeletonGhost: boolean
  grounded: boolean
}

type Pose = { target: Vector3; theta: number; phi: number; distance: number }

const VIEWS: Record<ViewName, { theta: number; phi: number }> = {
  oblique: { theta: Math.PI / 5, phi: Math.PI / 2.6 },
  front: { theta: 0, phi: Math.PI / 2 },
  side: { theta: Math.PI / 2, phi: Math.PI / 2 },
  top: { theta: 0, phi: 0.0001 },
}
const BACKGROUNDS = { white: "#ffffff", gray: "#7d8489", black: "#0b0d0e" }
/** Towards the light, as seen by the camera. */
const AUTO_LIGHT = new Vector3(-0.5, 0.8, 1).normalize()
const HALF_FOV_TANGENT = Math.tan(MathUtils.degToRad(35 / 2))
/** Stands in for a model that is not loaded yet or has no extent. */
const EMPTY_BOUNDS = new Box3(
  new Vector3(-0.5, 0, -0.5),
  new Vector3(0.5, 1, 0.5),
)
const FRAME_MARGIN = 1.28
const TRANSITION_SECONDS = 0.45
const GIZMO_PIXELS = 84
/** Model opacity while "モデルを半透明" is active with bones shown. */
const GHOST_OPACITY = 0.32
/** A press that moves farther than this is a drag, not a click. */
const CLICK_PIXELS = 5
const FPS_INTERVAL = 500

function uvChecker() {
  const size = 512
  const cells = 8
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = size
  const context = canvas.getContext("2d")
  if (context) {
    const cell = size / cells
    context.font = `600 ${cell * 0.36}px system-ui, sans-serif`
    context.textAlign = "center"
    context.textBaseline = "middle"
    for (let x = 0; x < cells; x++) {
      for (let y = 0; y < cells; y++) {
        const isLight = (x + y) % 2 === 0
        const hue = (x / cells) * 300
        context.fillStyle = `hsl(${hue} 45% ${isLight ? 82 : 52}%)`
        context.fillRect(x * cell, y * cell, cell, cell)
        context.fillStyle = isLight ? "#333" : "#fff"
        context.fillText(
          `${"ABCDEFGH"[y]}${x + 1}`,
          (x + 0.5) * cell,
          (y + 0.5) * cell,
        )
      }
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = texture.wrapT = RepeatWrapping
  return texture
}

export class Viewer {
  readonly renderer = new WebGLRenderer({ antialias: true })
  onAnimationTick: ((time: number, duration: number) => void) | null = null
  onViewChange: ((view: ViewName | null) => void) | null = null
  onSelect: ((mesh: Mesh | null) => void) | null = null
  onFps: ((fps: number) => void) | null = null
  /** Reports the direction towards the light as seen by the camera. */
  onLightChange: ((direction: Vector3) => void) | null = null
  /** Reports the chosen light direction in scene space when it changes. */
  onLightDirectionChange:
    | ((direction: [number, number, number]) => void)
    | null = null
  onGridChange: ((cell: number | null) => void) | null = null

  private readonly stage: HTMLElement
  private readonly settings: Settings
  private readonly scene = new Scene()
  private readonly perspective = new PerspectiveCamera(35)
  private readonly orthographic = new OrthographicCamera()
  private readonly controls: OrbitControls
  private readonly timer = new Timer()

  private readonly holder = new Group()
  private readonly grid = new FloorGrid()
  private readonly floor = new FloorDisc()
  private readonly axes = new Axes()
  private readonly key = new DirectionalLight(0xffffff, 1.6)
  private readonly fill = new HemisphereLight(0xffffff, 0x8d949a, 0)
  /** Flat, unlike `fill`, so that it adds no gradient to the toon steps. */
  private readonly toonFill = new AmbientLight(0xffffff, 1.5)
  private readonly toon = new ToonStyle(this.renderer)
  private readonly gizmoScene = new Scene()
  private readonly gizmoCamera = new OrthographicCamera(
    -1.35,
    1.35,
    1.35,
    -1.35,
    0,
    10,
  )

  private readonly overrides = {
    clay: new MeshStandardMaterial({ color: 0xb4bbc1, roughness: 0.75 }),
    normal: new MeshNormalMaterial(),
    uv: new MeshStandardMaterial({ map: uvChecker(), roughness: 0.9 }),
  }
  private readonly wireMaterial = new LineBasicMaterial({ transparent: true })

  private model: LoadedModel | null = null
  private readonly restBounds = new Box3()
  private readonly bounds = new Box3()
  private radius = 1
  private reach = 10
  private originals = new Map<Mesh, Material | Material[]>()
  private originalSides = new Map<Material, Side>()
  private materialBase = new Map<
    Material,
    {
      opacity: number
      alphaTest: number
      wasTransparent: boolean
      transparent: boolean
      depthWrite: boolean
    }
  >()
  private wires = new Map<Mesh, LineSegments>()
  private hidden = new Set<Mesh>()
  private readonly selectionMaterial = createHighlightMaterial()
  private selection: { mesh: Mesh; highlight: Mesh } | null = null
  private skeleton: BoneOverlay | null = null
  private readonly boneLabels: BoneLabelLayer
  private readonly labelScratch = new Vector3()
  private projectedBones: ProjectedBone[] = []
  private hoveredBone: number | null = null
  private isLightBackground = false
  private highlight: { box: Box3Helper; until: number } | null = null

  private mixer: AnimationMixer | null = null
  private action: AnimationAction | null = null
  private isPlaying = false

  private transition: { from: Pose; to: Pose; progress: number } | null = null
  private isFramed = true
  private needsRender = true
  /** Towards the chosen light, fixed to the scene. Null until one is chosen. */
  private customLight: Vector3 | null = null
  private readonly reportedLight = new Vector3()
  private fpsWindow = { start: 0, frames: 0 }

  constructor(stage: HTMLElement, settings: Settings) {
    this.stage = stage
    this.settings = settings
    if (settings.lightDirection) {
      const direction = new Vector3(...settings.lightDirection)
      if (direction.lengthSq() > 1e-8) this.customLight = direction.normalize()
    }
    const { renderer, scene } = this
    renderer.toneMapping = NeutralToneMapping
    renderer.autoClear = false
    renderer.shadowMap.enabled = true
    renderer.domElement.setAttribute("role", "img")
    renderer.domElement.setAttribute("aria-label", "3Dモデル")
    stage.prepend(renderer.domElement)
    this.boneLabels = new BoneLabelLayer(renderer.domElement)

    const environment = new PMREMGenerator(renderer)
    scene.environment = environment.fromScene(
      new RoomEnvironment(),
      0.04,
    ).texture
    environment.dispose()

    scene.add(this.holder, this.grid, this.axes, this.key, this.key.target)
    scene.add(this.fill, this.toonFill, this.floor)
    this.gizmoScene.add(new Axes().layout({ X: 0.9, Y: 0.9, Z: 0.9 }, 0.04))
    this.overrides.normal.toneMapped = false
    this.wireMaterial.toneMapped = false

    this.controls = new OrbitControls(this.perspective, renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.zoomToCursor = true
    // The left button selects; touch keeps one finger to rotate and two to pan.
    this.controls.mouseButtons = {
      LEFT: null,
      MIDDLE: MOUSE.PAN,
      RIGHT: MOUSE.ROTATE,
    }
    this.setUpSelection(renderer.domElement)
    this.setUpBoneHover(renderer.domElement)
    renderer.domElement.addEventListener("mousedown", (event) => {
      // Keeps Windows browsers from starting autoscroll.
      if (event.button === 1) event.preventDefault()
    })
    this.controls.addEventListener("change", () => this.invalidate())
    this.controls.addEventListener("start", () => {
      this.transition = null
      this.isFramed = false
      this.onViewChange?.(null)
    })
    this.controls.addEventListener("end", () => this.invalidate())

    new ResizeObserver(() => this.resize()).observe(stage)
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () =>
      this.applyBackground(),
    )
    this.applySettings()
    this.setView("oblique", false)
    renderer.setAnimationLoop((now) => this.tick(now))
  }

  private setUpSelection(canvas: HTMLCanvasElement) {
    let pressed = { x: 0, y: 0 }
    canvas.addEventListener("pointerdown", ({ clientX, clientY }) => {
      pressed = { x: clientX, y: clientY }
    })
    canvas.addEventListener("click", ({ clientX, clientY }) => {
      const moved = Math.hypot(clientX - pressed.x, clientY - pressed.y)
      if (moved > CLICK_PIXELS) return
      const { left, top, width, height } = canvas.getBoundingClientRect()
      const point = new Vector2(
        ((clientX - left) / width) * 2 - 1,
        1 - ((clientY - top) / height) * 2,
      )
      const shown = [...this.originals.keys()].filter(
        (mesh) => !this.hidden.has(mesh),
      )
      this.select(pickMesh(shown, point, this.camera))
    })
  }

  private setUpBoneHover(canvas: HTMLCanvasElement) {
    const clear = () => this.setHoveredBone(null)
    canvas.addEventListener("pointermove", (event) => {
      if (event.buttons !== 0 || !this.skeleton?.visible) {
        clear()
        return
      }
      const { left, top } = canvas.getBoundingClientRect()
      const hit = pickHoveredBone(
        this.projectedBones,
        event.clientX - left,
        event.clientY - top,
      )
      this.setHoveredBone(hit)
    })
    canvas.addEventListener("pointerdown", clear)
    canvas.addEventListener("pointerleave", clear)
  }

  private setHoveredBone(index: number | null) {
    if (this.hoveredBone === index) return
    this.hoveredBone = index
    this.skeleton?.setHighlight(index)
    this.invalidate()
  }

  select(mesh: Mesh | null) {
    if (mesh === (this.selection?.mesh ?? null)) return
    this.selection?.highlight.removeFromParent()
    this.selection = null
    if (mesh) {
      const highlight = createHighlight(mesh, this.selectionMaterial)
      mesh.add(highlight)
      this.selection = { mesh, highlight }
      this.syncHighlightSide()
    }
    this.applyVisibility()
    this.onSelect?.(mesh)
  }

  private syncHighlightSide() {
    if (!this.selection) return
    const side = highlightSide(this.selection.mesh.material)
    if (this.selectionMaterial.side === side) return
    this.selectionMaterial.side = side
    this.selectionMaterial.needsUpdate = true
  }

  invalidate() {
    this.needsRender = true
  }

  setModel(model: LoadedModel) {
    this.clearModel()
    this.model = model
    this.holder.position.set(0, 0, 0)
    this.holder.add(model.root)
    this.holder.updateWorldMatrix(true, true)

    for (const mesh of model.meshes) {
      // Skinned parts leave their rest-pose bounds while animating.
      mesh.frustumCulled = false
      // Only the floor disc receives shadows.
      castVisibleShadow(mesh)
      this.originals.set(mesh, mesh.material)
    }
    for (const material of model.materials.keys()) {
      this.originalSides.set(material, material.side)
      this.materialBase.set(material, {
        opacity: material.opacity,
        alphaTest: material.alphaTest,
        wasTransparent: material.transparent,
        transparent: material.transparent,
        depthWrite: material.depthWrite,
      })
    }
    this.restBounds.setFromObject(model.root)

    if (model.boneCount > 0) {
      this.skeleton = new BoneOverlay(model.root)
      this.scene.add(this.skeleton)
    }
    this.mixer = new AnimationMixer(model.root)
    this.applySettings()
    this.setView("oblique", false)
  }

  private clearModel() {
    this.mixer?.stopAllAction()
    this.mixer = null
    this.action = null
    this.isPlaying = false
    this.select(null)
    this.clearHighlight()
    for (const wire of this.wires.values()) {
      wire.removeFromParent()
      wire.geometry.dispose()
    }
    this.skeleton?.removeFromParent()
    this.skeleton?.dispose()
    this.skeleton = null
    this.projectedBones = []
    this.hoveredBone = null
    this.boneLabels.clear()
    if (this.model) {
      for (const [mesh, material] of this.originals) mesh.material = material
      this.holder.remove(this.model.root)
      this.model.dispose()
    }
    this.model = null
    this.toon.clear()
    this.originals.clear()
    this.originalSides.clear()
    this.materialBase.clear()
    this.wires.clear()
    this.hidden.clear()
  }

  update(changes: Partial<Settings>) {
    const pose = this.pose()
    Object.assign(this.settings, changes)
    if (changes.lightDirection !== undefined) {
      if (changes.lightDirection) {
        const direction = new Vector3(...changes.lightDirection)
        this.customLight =
          direction.lengthSq() > 1e-8 ? direction.normalize() : null
      } else {
        this.customLight = null
      }
    }
    this.applySettings()
    if (changes.projection) this.applyPose(pose)
    if (changes.grounded !== undefined) this.fit()
    if (changes.autoRotate) this.onViewChange?.(null)
  }

  setLightFromView(direction: Vector3) {
    this.customLight = direction
      .clone()
      .applyQuaternion(this.camera.quaternion)
      .normalize()
    const tuple: [number, number, number] = [
      this.customLight.x,
      this.customLight.y,
      this.customLight.z,
    ]
    this.settings.lightDirection = tuple
    this.onLightDirectionChange?.(tuple)
    this.invalidate()
  }

  private aimLight() {
    const { quaternion } = this.camera
    const isCustom = this.settings.light === "custom"
    const auto = AUTO_LIGHT.clone().applyQuaternion(quaternion)
    if (isCustom && !this.customLight) {
      this.customLight = auto
      const tuple: [number, number, number] = [auto.x, auto.y, auto.z]
      this.settings.lightDirection = tuple
      this.onLightDirectionChange?.(tuple)
    }
    const light = (isCustom && this.customLight) || auto
    this.key.target.position.copy(this.controls.target)
    this.key.position.copy(this.controls.target).add(light)
    // A shadow that turned with the camera would be distracting.
    this.floor.aimShadow(isCustom ? light : null)

    const seen = light.clone().applyQuaternion(quaternion.clone().invert())
    if (seen.distanceToSquared(this.reportedLight) < 1e-8) return
    this.reportedLight.copy(seen)
    this.onLightChange?.(seen)
  }

  private applySettings() {
    const { settings } = this
    this.controls.object = this.camera
    this.controls.autoRotate = settings.autoRotate
    this.controls.autoRotateSpeed = settings.rotateSpeed
    this.renderer.toneMappingExposure = settings.exposure
    this.toon.setShaded(settings.toonShade)
    this.toon.outlineScale = settings.outlineScale
    this.toon.outlineColor.set(settings.outlineColor)
    this.applyPlacement()
    this.applyMaterials()
    this.applyVisibility()
    this.applyBackground()
  }

  private get camera() {
    return this.settings.projection === "perspective"
      ? this.perspective
      : this.orthographic
  }

  private applyPlacement() {
    this.holder.position.set(0, 0, 0)
    if (this.settings.grounded && !this.restBounds.isEmpty()) {
      const centre = this.restBounds.getCenter(new Vector3())
      this.holder.position.set(-centre.x, -this.restBounds.min.y, -centre.z)
    }
    this.holder.updateWorldMatrix(false, true)
    this.bounds.copy(this.restBounds).translate(this.holder.position)
    if (this.bounds.isEmpty()) this.bounds.copy(EMPTY_BOUNDS)
    const size = this.bounds.getSize(new Vector3())
    if (size.length() === 0) {
      this.bounds.expandByScalar(0.5)
      this.bounds.getSize(size)
    }
    this.radius = size.length() / 2
    const farthest = Math.max(
      ...this.bounds.min.toArray().map(Math.abs),
      ...this.bounds.max.toArray().map(Math.abs),
    )
    this.reach = Math.max(this.radius * 7, farthest * 1.5)
    this.grid.fit(Math.max(size.x, size.y, size.z), this.reach)
    // Keeps the grid from flickering through a flat underside resting on it.
    this.grid.position.y = -this.radius * 0.001
    this.floor.fit(this.bounds, this.radius, this.settings.floorScale)
    const across = Math.max(size.x / 2, size.z / 2, this.radius * 0.45) * 1.45
    this.axes.layout(
      { X: across, Y: Math.max(across, size.y * 1.04), Z: across },
      this.radius * 0.011,
    )
    this.onGridChange?.(this.settings.grid ? this.grid.cell : null)

    this.controls.minDistance = this.radius * 0.02
    this.controls.maxDistance = this.radius * 30
    this.controls.minZoom = 1 / (this.controls.maxDistance * HALF_FOV_TANGENT)
    this.controls.maxZoom = 1 / (this.controls.minDistance * HALF_FOV_TANGENT)
  }

  setMaterialOpacity(material: Material, opacity: number) {
    const base = this.materialBase.get(material)
    if (base) {
      base.opacity = opacity
      base.transparent = base.wasTransparent || opacity < 1
    } else {
      material.opacity = opacity
      material.transparent = opacity < 1
      material.needsUpdate = true
    }
    this.applyMaterials()
  }

  private applyMaterials() {
    const { shading, doubleSided, skeleton, skeletonGhost } = this.settings
    const isGhost = skeleton && skeletonGhost && this.skeleton !== null
    for (const [material, side] of this.originalSides) {
      this.prepareSurface(material, doubleSided ? DoubleSide : side)
      const base = this.materialBase.get(material)
      if (!base) continue
      const opacity = isGhost ? base.opacity * GHOST_OPACITY : base.opacity
      const alphaTest = isGhost
        ? base.alphaTest * GHOST_OPACITY
        : base.alphaTest
      const transparent = isGhost || base.transparent
      const depthWrite = isGhost ? false : base.depthWrite
      const alphaTestChanged = material.alphaTest > 0 !== alphaTest > 0
      const transparentChanged = material.transparent !== transparent
      material.opacity = opacity
      material.alphaTest = alphaTest
      material.depthWrite = depthWrite
      material.transparent = transparent
      if (alphaTestChanged || transparentChanged) {
        material.needsUpdate = true
      }
    }
    const isToon = shading === "toon"
    // Image-based lighting does not reach the Phong/Lambert materials FBX uses.
    const isFbx = this.model?.about.format.startsWith("FBX") ?? false
    // Light from all around would hide where a chosen light comes from.
    const isDirected = this.settings.light === "custom" && !isToon
    this.key.intensity = isDirected ? 3 : 1.6
    this.scene.environmentIntensity = isDirected ? 0.4 : 1
    this.fill.intensity = isFbx && !isToon ? (isDirected ? 0.9 : 2.2) : 0
    this.toonFill.visible = isToon
    for (const material of Object.values(this.overrides)) {
      this.prepareSurface(material, doubleSided ? DoubleSide : 0)
      material.opacity = isGhost ? GHOST_OPACITY : 1
      material.depthWrite = !isGhost
      if (material.transparent !== isGhost) {
        material.transparent = isGhost
        material.needsUpdate = true
      }
    }
    for (const [mesh, original] of this.originals) {
      if (shading === "original") mesh.material = original
      else if (shading === "toon")
        mesh.material = this.toonMaterials(mesh, original)
      else mesh.material = this.overrides[shading]
    }
    this.syncHighlightSide()
    this.invalidate()
  }

  private toonMaterials(mesh: Mesh, original: Material | Material[]) {
    const hasNormals = mesh.geometry.hasAttribute("normal")
    const convert = (source: Material) => {
      const toon = this.toon.materialFor(source, hasNormals)
      this.prepareSurface(toon, source.side)
      return toon
    }
    return Array.isArray(original) ? original.map(convert) : convert(original)
  }

  private prepareSurface(material: Material, side: Side) {
    material.polygonOffset = true
    material.polygonOffsetFactor = 1
    material.polygonOffsetUnits = 1
    if (material.side === side) return
    material.side = side
    material.needsUpdate = true
  }

  private applyVisibility() {
    const {
      wireframe,
      axes,
      axesDepth,
      grid,
      floor,
      floorShade,
      skeleton,
      skeletonXray,
    } = this.settings
    if (wireframe !== "off") this.ensureWires()
    // Layers hide one mesh without also hiding the meshes parented to it.
    const show = (object: Mesh | LineSegments, visible: boolean) =>
      visible ? object.layers.enable(0) : object.layers.disable(0)
    for (const mesh of this.originals.keys()) {
      const isShown = !this.hidden.has(mesh)
      show(mesh, isShown && wireframe !== "only")
      const wire = this.wires.get(mesh)
      if (wire) show(wire, isShown && wireframe !== "off")
    }
    if (this.selection) {
      const { mesh, highlight } = this.selection
      show(highlight, !this.hidden.has(mesh))
    }
    this.axes.visible = axes
    this.axes.setDepthTest(axesDepth)
    this.grid.visible = grid
    this.floor.visible = floor
    this.floor.setShaded(floorShade)
    this.grid.showAxisLines(axes)
    if (this.skeleton) {
      this.skeleton.visible = skeleton
      this.skeleton.setXray(skeletonXray)
      if (!skeleton) {
        this.projectedBones = []
        this.setHoveredBone(null)
        this.boneLabels.clear()
      }
    }
    this.invalidate()
  }

  private ensureWires() {
    if (!this.model || this.wires.size > 0) return
    for (const mesh of this.model.meshes) {
      const sizes = this.model.stats.get(mesh)?.polygonSizes ?? null
      const wire = createWireframe(mesh, this.wireMaterial, sizes)
      this.wires.set(mesh, wire)
      mesh.add(wire)
    }
  }

  applyBackground() {
    const { background, backgroundColor, wireframe, floorTint, floorColor } =
      this.settings
    const color = new Color(
      background === "auto"
        ? getComputedStyle(this.stage).backgroundColor
        : background === "custom"
          ? backgroundColor
          : BACKGROUNDS[background],
    )
    this.renderer.setClearColor(color)
    const luminance = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722
    this.isLightBackground = luminance > 0.2
    const ink = new Color(this.isLightBackground ? 0x1a242b : 0xdce4e8)
    this.grid.setInk(ink)
    this.skeleton?.setPalette(this.isLightBackground)
    this.floor.setColor(
      floorTint === "custom"
        ? new Color(floorColor)
        : color.clone().lerp(ink, 0.16),
    )
    this.wireMaterial.color.set(wireframe === "only" ? ink : 0x10181f)
    this.wireMaterial.opacity = wireframe === "only" ? 0.8 : 0.5
    this.invalidate()
  }

  setHidden(mesh: Mesh, isHidden: boolean) {
    if (isHidden) this.hidden.add(mesh)
    else this.hidden.delete(mesh)
    this.applyVisibility()
  }

  focus(mesh: Mesh) {
    this.select(mesh)
    const box = new Box3().setFromObject(mesh)
    if (box.isEmpty()) return
    this.clearHighlight()
    const helper = new Box3Helper(box, 0xe9603a)
    helper.material = new LineBasicMaterial({
      color: 0xe9603a,
      depthTest: false,
      toneMapped: false,
    })
    helper.renderOrder = 11
    this.scene.add(helper)
    this.highlight = { box: helper, until: performance.now() + 1600 }
    this.isFramed = false
    // Looking from outside inwards keeps the rest of the model behind the part.
    const outward = box
      .getCenter(new Vector3())
      .sub(this.bounds.getCenter(new Vector3()))
    const isOffCentre = Math.hypot(outward.x, outward.z) > this.radius * 0.1
    const theta = isOffCentre
      ? Math.atan2(outward.x, outward.z)
      : this.pose().theta
    this.moveTo(this.framing(box, theta, VIEWS.oblique.phi, 2), true)
    this.onViewChange?.(null)
  }

  private clearHighlight() {
    if (!this.highlight) return
    this.highlight.box.removeFromParent()
    this.highlight.box.dispose()
    this.highlight = null
    this.invalidate()
  }

  setView(view: ViewName, animate = true) {
    const { theta, phi } = VIEWS[view]
    this.isFramed = true
    this.moveTo(this.framing(this.bounds, theta, phi), animate)
    this.onViewChange?.(this.settings.autoRotate ? null : view)
  }

  fit(animate = true) {
    const { theta, phi } = this.transition?.to ?? this.pose()
    this.isFramed = true
    this.moveTo(this.framing(this.bounds, theta, phi), animate)
  }

  /** The closest pose from which every corner of `box` is inside the viewport. */
  private framing(
    box: Box3,
    theta: number,
    phi: number,
    margin = FRAME_MARGIN,
  ): Pose {
    const target = box.getCenter(new Vector3())
    const backward = new Vector3().setFromSphericalCoords(1, phi, theta)
    const right = new Vector3(Math.cos(theta), 0, -Math.sin(theta))
    const up = new Vector3().crossVectors(backward, right)
    const aspect =
      Math.max(1, this.stage.clientWidth) / Math.max(1, this.stage.clientHeight)
    const isPerspective = this.settings.projection === "perspective"

    let distance = 0
    const corner = new Vector3()
    for (let i = 0; i < 8; i++) {
      corner
        .set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        )
        .sub(target)
      const extent = Math.max(
        Math.abs(corner.dot(right)) / aspect,
        Math.abs(corner.dot(up)),
      )
      const depth = isPerspective ? corner.dot(backward) : 0
      distance = Math.max(
        distance,
        (extent * margin) / HALF_FOV_TANGENT + depth,
      )
    }
    return {
      target,
      theta,
      phi,
      distance: Math.max(distance, this.radius * 0.03),
    }
  }

  private pose(): Pose {
    const { camera, controls } = this
    const offset = camera.position.clone().sub(controls.target)
    const { theta, phi, radius } = new Spherical().setFromVector3(offset)
    const distance =
      camera === this.orthographic
        ? 1 / (this.orthographic.zoom * HALF_FOV_TANGENT)
        : radius
    return { target: controls.target.clone(), theta, phi, distance }
  }

  private applyPose({ target, theta, phi, distance }: Pose) {
    const { perspective, orthographic } = this
    const place = (length: number) =>
      new Vector3().setFromSphericalCoords(length, phi, theta).add(target)
    perspective.position.copy(place(distance))
    orthographic.position.copy(place(this.reach * 2))
    orthographic.zoom = 1 / (distance * HALF_FOV_TANGENT)
    orthographic.updateProjectionMatrix()
    this.controls.target.copy(target)
    this.controls.update()
    this.invalidate()
  }

  private moveTo(to: Pose, animate: boolean) {
    const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches
    if (!animate || isCalm) {
      this.transition = null
      this.applyPose(to)
      return
    }
    const from = this.pose()
    const turn = Math.PI * 2
    const delta = MathUtils.euclideanModulo(to.theta - from.theta, turn)
    from.theta = to.theta - (delta > Math.PI ? delta - turn : delta)
    this.transition = { from, to, progress: 0 }
  }

  private advanceTransition(delta: number) {
    if (!this.transition) return
    const { from, to } = this.transition
    this.transition.progress += delta / TRANSITION_SECONDS
    const t = MathUtils.smootherstep(this.transition.progress, 0, 1)
    this.applyPose({
      target: from.target.clone().lerp(to.target, t),
      theta: MathUtils.lerp(from.theta, to.theta, t),
      phi: MathUtils.lerp(from.phi, to.phi, t),
      distance: from.distance * (to.distance / from.distance) ** t,
    })
    if (this.transition && this.transition.progress >= 1) this.transition = null
  }

  playClip(index: number) {
    const clip = this.model?.clips[index]
    if (!clip || !this.mixer) return
    this.mixer.stopAllAction()
    this.action = this.mixer.clipAction(clip).play()
    this.mixer.setTime(0)
    this.reportAnimation()
  }

  /** Puts the model back into the pose stored in the file. */
  stopClip() {
    this.mixer?.stopAllAction()
    this.action = null
    this.invalidate()
  }

  setPlaying(isPlaying: boolean) {
    this.isPlaying = isPlaying
    this.invalidate()
  }

  setPlaybackRate(rate: number) {
    if (this.mixer) this.mixer.timeScale = rate
  }

  seek(ratio: number) {
    if (!this.action || !this.mixer) return
    // Exactly at the end a looping action wraps to its first frame.
    const duration = this.action.getClip().duration
    this.action.time = Math.min(ratio * duration, duration - 1e-4)
    this.mixer.update(0)
    this.reportAnimation()
  }

  private reportAnimation() {
    if (!this.action) return
    this.onAnimationTick?.(this.action.time, this.action.getClip().duration)
    this.invalidate()
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.stage
    if (width === 0 || height === 0) return
    const dpr = Math.min(devicePixelRatio, 2)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(width, height)
    this.boneLabels.resize(width, height, dpr)
    const aspect = width / height
    this.perspective.aspect = aspect
    this.orthographic.left = -aspect
    this.orthographic.right = aspect
    this.perspective.updateProjectionMatrix()
    this.orthographic.updateProjectionMatrix()
    if (this.isFramed && this.model) this.fit(false)
    this.render()
  }

  /** Counts display frames, including those that had nothing new to draw. */
  private countFrame(now: number) {
    const { fpsWindow } = this
    const elapsed = now - fpsWindow.start
    fpsWindow.frames++
    if (elapsed < FPS_INTERVAL) return
    // A longer gap means that the page was in the background.
    if (elapsed < FPS_INTERVAL * 4) {
      this.onFps?.(Math.round((fpsWindow.frames * 1000) / elapsed))
    }
    this.fpsWindow = { start: now, frames: 0 }
  }

  private tick(now: number) {
    this.countFrame(now)
    this.timer.update(now)
    const delta = Math.min(this.timer.getDelta(), 0.1)
    if (this.transition) this.advanceTransition(delta)
    else this.controls.update(delta)
    if (this.isPlaying && this.mixer) {
      this.mixer.update(delta)
      this.reportAnimation()
    }
    if (this.highlight && now > this.highlight.until) this.clearHighlight()
    if (this.needsRender) this.render()
  }

  private render() {
    this.needsRender = false
    const { renderer, camera, perspective, orthographic } = this
    const distance = perspective.position.distanceTo(this.controls.target)
    perspective.near = Math.max(distance * 0.01, this.radius * 0.0005)
    perspective.far = distance + this.reach * 2
    orthographic.near = -this.reach * 2
    orthographic.far = this.reach * 6
    camera.updateProjectionMatrix()

    camera.updateMatrixWorld()
    this.aimLight()

    this.axes.facing(camera.getWorldDirection(new Vector3()))
    if (this.skeleton?.visible) {
      this.holder.updateMatrixWorld(true)
      this.skeleton.update()
    }

    renderer.clear()
    if (this.settings.shading === "toon") {
      this.toon.sync()
      // Hull faces would fill the gaps between wireframe lines.
      if (this.settings.wireframe === "off") {
        this.scene.updateMatrixWorld()
        this.toon.renderOutline(this.holder, camera)
      }
    }
    renderer.render(this.scene, camera)
    if (this.settings.axes) this.renderGizmo()
    this.renderBoneLabels()
  }

  private renderBoneLabels() {
    if (!this.skeleton?.visible) {
      this.projectedBones = []
      this.boneLabels.clear()
      return
    }
    const { clientWidth: width, clientHeight: height } = this.stage
    if (width === 0 || height === 0) return
    this.projectedBones = projectBones(
      this.skeleton.entries,
      this.skeleton.positions,
      this.camera,
      width,
      height,
      this.labelScratch,
    )
    const placed = placeBoneLabels(
      this.projectedBones,
      this.settings.skeletonLabels,
      this.hoveredBone,
      { width, height },
      (text) => this.boneLabels.measureText(text),
    )
    this.boneLabels.draw(placed, this.isLightBackground)
  }

  private renderGizmo() {
    const { renderer, gizmoCamera } = this
    const { clientWidth, clientHeight } = this.stage
    gizmoCamera.quaternion.copy(this.camera.quaternion)
    gizmoCamera.position.set(0, 0, 4).applyQuaternion(gizmoCamera.quaternion)
    renderer.clearDepth()
    renderer.setViewport(
      clientWidth - GIZMO_PIXELS - 8,
      clientHeight - GIZMO_PIXELS - 8,
      GIZMO_PIXELS,
      GIZMO_PIXELS,
    )
    renderer.render(this.gizmoScene, gizmoCamera)
    renderer.setViewport(0, 0, clientWidth, clientHeight)
  }

  screenshot(): Promise<Blob | null> {
    const highlight = this.selection?.highlight
    if (highlight) highlight.visible = false
    this.render()
    if (highlight) highlight.visible = true
    this.invalidate()
    if (this.boneLabels.hasVisibleContent) {
      const composite = document.createElement("canvas")
      composite.width = this.renderer.domElement.width
      composite.height = this.renderer.domElement.height
      const ctx = composite.getContext("2d")
      if (ctx) {
        ctx.drawImage(this.renderer.domElement, 0, 0)
        ctx.drawImage(this.boneLabels.canvas, 0, 0)
        return new Promise((resolve) => composite.toBlob(resolve, "image/png"))
      }
    }
    return new Promise((resolve) =>
      this.renderer.domElement.toBlob(resolve, "image/png"),
    )
  }
}
