import {
  type Box3,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  type GeometryGroup,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  ShaderMaterial,
  ShadowMaterial,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from "three"

export const AXIS_COLORS = { X: 0xe5484d, Y: 0x3fa35b, Z: 0x3b7ddd } as const

const AXIS_DIRECTIONS = {
  X: new Vector3(1, 0, 0),
  Y: new Vector3(0, 1, 0),
  Z: new Vector3(0, 0, 1),
} as const

/** Rounds to 1, 2 or 5 times a power of ten so that a grid cell stays readable. */
export function niceStep(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value))
  const ratio = value / power
  return (ratio < 1.5 ? 1 : ratio < 3.5 ? 2 : ratio < 7.5 ? 5 : 10) * power
}

export class FloorGrid extends Mesh<PlaneGeometry, ShaderMaterial> {
  cell = 1

  constructor() {
    super(
      new PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        uniforms: {
          cell: { value: 1 },
          reach: { value: 1 },
          ink: { value: new Color() },
          axisX: { value: new Color(AXIS_COLORS.X) },
          axisZ: { value: new Color(AXIS_COLORS.Z) },
          showAxes: { value: 1 },
        },
        vertexShader: /* glsl */ `
          uniform float reach;
          varying vec2 floorPoint;
          void main() {
            floorPoint = position.xz * reach;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position * reach, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float cell;
          uniform float reach;
          uniform float showAxes;
          uniform vec3 ink;
          uniform vec3 axisX;
          uniform vec3 axisZ;
          varying vec2 floorPoint;

          float lines(float spacing) {
            vec2 at = floorPoint / spacing;
            vec2 width = fwidth(at);
            vec2 gap = abs(fract(at - 0.5) - 0.5) / width;
            float line = 1.0 - min(min(gap.x, gap.y), 1.0);
            return line * (1.0 - smoothstep(0.15, 0.6, max(width.x, width.y)));
          }

          void main() {
            float fade = 1.0 - smoothstep(0.35, 1.0, length(floorPoint) / reach);
            float alpha = max(lines(cell) * 0.28, lines(cell * 10.0) * 0.6);
            vec3 color = ink;
            vec2 axis = 1.0 - min(abs(floorPoint) / (fwidth(floorPoint) * 1.4), 1.0);
            if (showAxes > 0.5 && axis.y > alpha) { color = axisX; alpha = axis.y; }
            if (showAxes > 0.5 && axis.x > alpha) { color = axisZ; alpha = axis.x; }
            gl_FragColor = vec4(color, alpha * fade);
            #include <colorspace_fragment>
          }
        `,
      }),
    )
    this.frustumCulled = false
    this.renderOrder = -1
  }

  private set(name: string, value: number) {
    const uniform = this.material.uniforms[name]
    if (uniform) uniform.value = value
  }

  fit(modelSize: number, reach: number) {
    this.cell = niceStep(modelSize / 10)
    this.set("cell", this.cell)
    this.set("reach", reach)
  }

  setInk(color: Color) {
    this.material.uniforms.ink?.value.copy(color)
  }

  showAxisLines(visible: boolean) {
    this.set("showAxes", visible ? 1 : 0)
  }
}

/** Lets a mesh cast a shadow, except from surfaces faded out completely. */
export function castVisibleShadow(mesh: Mesh) {
  mesh.castShadow = true
  // three.js ignores opacity here. It calls this once for each material group,
  // which its typings mistake for a scene group.
  mesh.onBeforeShadow = (_r, _o, _c, _s, _g, depthMaterial, group) => {
    const { material } = mesh
    const shown = Array.isArray(material)
      ? material[(group as unknown as GeometryGroup | null)?.materialIndex ?? 0]
      : material
    depthMaterial.depthWrite = !(shown?.transparent && shown.opacity === 0)
  }
  // The depth material is shared between meshes.
  mesh.onAfterShadow = (_r, _o, _c, _s, _g, depthMaterial) => {
    depthMaterial.depthWrite = true
  }
}

/** Brightness of the shaded floor disc at its centre and at its rim. */
const DISC_LIGHT = [1, 0.5] as const
/** Steep, so that the shadow of a tall model still lands on the disc. */
const STEEP_LIGHT = new Vector3(-0.2, 1, 0.16).normalize()

function discGeometry() {
  const geometry = new RingGeometry(0, 1, 128, 12).rotateX(-Math.PI / 2)
  const { position } = geometry.attributes
  const colors: number[] = []
  for (let i = 0; i < (position?.count ?? 0); i++) {
    const radius = Math.hypot(position?.getX(i) ?? 0, position?.getZ(i) ?? 0)
    const light = MathUtils.lerp(...DISC_LIGHT, radius * radius)
    colors.push(light, light, light)
  }
  return geometry.setAttribute("color", new Float32BufferAttribute(colors, 3))
}

/** A round stage under the model. It is not drawn from below, to keep the model in view. */
export class FloorDisc extends Group {
  private readonly surface = new MeshBasicMaterial({
    toneMapped: false,
    // Stays behind the floor grid and flat undersides resting on it.
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  })
  private readonly disc = new Mesh(discGeometry(), this.surface)
  private readonly shadow = new Mesh(
    this.disc.geometry,
    new ShadowMaterial({
      opacity: 0.4,
      toneMapped: false,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
  )
  /** Only casts the shadow: it adds no light, and does not turn with the camera. */
  private readonly light = new DirectionalLight(0xffffff, 0)
  private modelRadius = 1

  constructor() {
    super()
    this.shadow.receiveShadow = true
    this.shadow.renderOrder = -2
    this.light.castShadow = true
    this.light.shadow.mapSize.set(1024, 1024)
    this.light.shadow.radius = 2
    this.add(this.disc, this.shadow, this.light, this.light.target)
  }

  /** At a `scale` of 1 the disc is a little wider than the model. */
  fit(bounds: Box3, modelRadius: number, scale: number) {
    const size = bounds.getSize(new Vector3())
    const centre = bounds.getCenter(new Vector3())
    const footprint = Math.hypot(size.x, size.z) / 2
    this.disc.scale.setScalar(
      Math.max(footprint * 1.25, modelRadius * 0.5) * scale,
    )
    this.disc.position.copy(centre).setY(bounds.min.y - modelRadius * 0.002)
    this.shadow.scale.copy(this.disc.scale)
    this.shadow.position.copy(this.disc.position)

    this.light.target.position.copy(centre)
    this.modelRadius = modelRadius
    // Leaves room for animations that reach beyond the rest pose.
    const { camera } = this.light.shadow
    camera.right = camera.top = modelRadius * 1.8
    camera.left = camera.bottom = -camera.right
    camera.near = modelRadius * 0.1
    camera.far = modelRadius * 8
    camera.updateProjectionMatrix()
  }

  /** Casts the shadow away from `towardsLight`, or nearly straight down. */
  aimShadow(towardsLight: Vector3 | null) {
    this.light.position
      .copy(towardsLight ?? STEEP_LIGHT)
      .multiplyScalar(this.modelRadius * 4)
      .add(this.light.target.position)
  }

  setShaded(isShaded: boolean) {
    this.shadow.visible = isShaded
    this.light.visible = isShaded
    if (this.surface.vertexColors === isShaded) return
    this.surface.vertexColors = isShaded
    this.surface.needsUpdate = true
  }

  setColor(color: Color) {
    this.surface.color.copy(color)
  }
}

function labelSprite(text: string, color: number) {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 128
  const context = canvas.getContext("2d")
  if (context) {
    context.font = "700 92px system-ui, sans-serif"
    context.textAlign = "center"
    context.textBaseline = "middle"
    context.fillStyle = `#${new Color(color).getHexString()}`
    context.fillText(text, 64, 70)
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  const sprite = new Sprite(new SpriteMaterial({ map, depthWrite: false }))
  sprite.renderOrder = 12
  return sprite
}

type AxisName = keyof typeof AXIS_DIRECTIONS

/** XYZ arrows, hidden behind the model or drawn over it. */
export class Axes extends Group {
  private readonly arrows: {
    name: AxisName
    shaft: Mesh
    tip: Mesh
    material: MeshBasicMaterial
    label: Sprite
  }[] = []

  constructor() {
    super()
    const shaftShape = new CylinderGeometry(0.5, 0.5, 1, 10).translate(
      0,
      0.5,
      0,
    )
    const tipShape = new ConeGeometry(2, 8, 18).translate(0, -4, 0)

    for (const name of ["X", "Y", "Z"] as const) {
      const color = AXIS_COLORS[name]
      const material = new MeshBasicMaterial({ color, toneMapped: false })
      const shaft = new Mesh(shaftShape, material)
      const tip = new Mesh(tipShape, material)
      shaft.renderOrder = tip.renderOrder = 10
      const label = labelSprite(name, color)
      const arrow = new Group()
      arrow.quaternion.setFromUnitVectors(
        AXIS_DIRECTIONS.Y,
        AXIS_DIRECTIONS[name],
      )
      arrow.add(shaft, tip, label)
      this.add(arrow)
      this.arrows.push({ name, shaft, tip, material, label })
    }
  }

  setDepthTest(isTested: boolean) {
    for (const { material, label } of this.arrows) {
      label.material.depthTest = isTested
      material.depthTest = isTested
      material.depthWrite = isTested
      // Only the transparent pass runs after every surface of the model.
      if (material.transparent === !isTested) continue
      material.transparent = !isTested
      material.needsUpdate = true
    }
  }

  layout(lengths: Record<AxisName, number>, thickness: number) {
    for (const { name, shaft, tip, label } of this.arrows) {
      const length = lengths[name]
      shaft.scale.set(thickness, length - thickness * 7, thickness)
      tip.position.y = length
      tip.scale.setScalar(thickness)
      label.position.y = length + thickness * 7
      label.scale.setScalar(thickness * 13)
    }
    return this
  }

  /** Drops the label of an axis seen end-on, where it would cover the model. */
  facing(viewDirection: Vector3) {
    for (const { name, label } of this.arrows) {
      const alignment = Math.abs(viewDirection.dot(AXIS_DIRECTIONS[name]))
      label.visible = alignment < 0.97
    }
  }
}
