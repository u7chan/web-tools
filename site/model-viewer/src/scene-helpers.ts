import {
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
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
