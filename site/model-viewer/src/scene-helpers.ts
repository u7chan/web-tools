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
  const sprite = new Sprite(
    new SpriteMaterial({ map, depthTest: false, depthWrite: false }),
  )
  sprite.renderOrder = 12
  return sprite
}

type AxisName = keyof typeof AXIS_DIRECTIONS

/** XYZ arrows that stay faintly visible through the model. */
export class Axes extends Group {
  private readonly arrows: {
    name: AxisName
    shafts: Mesh[]
    tips: Mesh[]
    label: Sprite
  }[] = []

  constructor() {
    super()
    const shaft = new CylinderGeometry(0.5, 0.5, 1, 10).translate(0, 0.5, 0)
    const tip = new ConeGeometry(2, 8, 18).translate(0, -4, 0)

    for (const name of ["X", "Y", "Z"] as const) {
      const color = AXIS_COLORS[name]
      const solid = new MeshBasicMaterial({ color, toneMapped: false })
      const ghost = solid.clone()
      ghost.transparent = true
      ghost.opacity = 0.28
      ghost.depthTest = false
      ghost.depthWrite = false

      const shafts = [new Mesh(shaft, solid), new Mesh(shaft, ghost)]
      const tips = [new Mesh(tip, solid), new Mesh(tip, ghost)]
      for (const part of [shafts[1], tips[1]]) if (part) part.renderOrder = 10
      const label = labelSprite(name, color)
      const arrow = new Group()
      arrow.quaternion.setFromUnitVectors(
        AXIS_DIRECTIONS.Y,
        AXIS_DIRECTIONS[name],
      )
      arrow.add(...shafts, ...tips, label)
      this.add(arrow)
      this.arrows.push({ name, shafts, tips, label })
    }
  }

  layout(lengths: Record<AxisName, number>, thickness: number) {
    for (const { name, shafts, tips, label } of this.arrows) {
      const length = lengths[name]
      for (const part of shafts) {
        part.scale.set(thickness, length - thickness * 7, thickness)
      }
      for (const part of tips) {
        part.position.y = length
        part.scale.setScalar(thickness)
      }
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
