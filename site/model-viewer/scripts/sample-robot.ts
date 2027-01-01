import { Color, Euler, MathUtils, Quaternion } from "three"
import { facePng } from "./face-texture.ts"
import { GlbBuilder } from "./glb-builder.ts"
import { lathe, type PolyMesh, softBox, sphere } from "./mesh-primitives.ts"

type Vec3 = [number, number, number]
type Part = { mesh: number }

const METRES_PER_CM = 0.01
const KEYS_PER_SECOND = 12

const toMetres = (at: Vec3) => at.map((value) => value * METRES_PER_CM)
const toQuaternion = (degrees: Vec3) => {
  const [x, y, z] = degrees.map((value) => MathUtils.degToRad(value)) as Vec3
  return new Quaternion().setFromEuler(new Euler(x, y, z)).toArray()
}

const wave = (phase: number, cycles: number) =>
  Math.sin(phase * cycles * Math.PI * 2)
const ease = (phase: number, from: number, to: number) =>
  MathUtils.smoothstep(phase, from, to)

export function buildSampleRobot(): Uint8Array<ArrayBuffer> {
  const glb = new GlbBuilder()

  const addMaterial = (
    name: string,
    hex: number,
    roughnessFactor: number,
    metallicFactor = 0,
  ) => {
    glb.materials.push({
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [...new Color(hex).toArray(), 1],
        roughnessFactor,
        metallicFactor,
      },
    })
    return glb.materials.length - 1
  }

  const part = (name: string, mesh: PolyMesh, material: number): Part => ({
    mesh: glb.addMesh(name, mesh, METRES_PER_CM, material),
  })

  const addNode = (
    name: string,
    parent: number | null,
    options: { at?: Vec3; rotate?: Vec3 } & Partial<Part> = {},
  ) => {
    const { at, rotate, mesh } = options
    glb.nodes.push({
      name,
      mesh,
      translation: at && toMetres(at),
      rotation: rotate && toQuaternion(rotate),
    })
    const id = glb.nodes.length - 1
    if (parent === null) {
      glb.sceneRoots.push(id)
    } else {
      const owner = glb.nodes[parent] as { children?: number[] }
      owner.children = [...(owner.children ?? []), id]
    }
    return id
  }

  const addClip = (
    name: string,
    seconds: number,
    tracks: {
      node: number
      path: "translation" | "rotation"
      value: (phase: number) => Vec3
    }[],
  ) => {
    const count = seconds * KEYS_PER_SECOND + 1
    const phases = Array.from({ length: count }, (_, i) => i / (count - 1))
    const input = glb.addFloats(
      phases.map((phase) => [phase * seconds]),
      { bounds: true },
    )
    glb.animations.push({
      name,
      samplers: tracks.map(({ path, value }) => ({
        input,
        output: glb.addFloats(
          phases.map((phase) =>
            path === "rotation"
              ? toQuaternion(value(phase))
              : toMetres(value(phase)),
          ),
          {},
        ),
      })),
      channels: tracks.map(({ node, path }, sampler) => ({
        sampler,
        target: { node, path },
      })),
    })
  }

  const shell = addMaterial("Shell", 0xece7db, 0.5)
  const accent = addMaterial("Accent", 0xe9603a, 0.42)
  const rubber = addMaterial("Rubber", 0x343a42, 0.85)
  const metal = addMaterial("Metal", 0xaab4bc, 0.35, 1)
  const faceTexture = { index: glb.addPng("face.png", facePng()) }
  glb.materials.push({
    name: "FaceScreen",
    pbrMetallicRoughness: {
      baseColorTexture: faceTexture,
      roughnessFactor: 0.2,
      metallicFactor: 0,
    },
    emissiveTexture: faceTexture,
    emissiveFactor: [0.7, 0.7, 0.7],
  })
  const face = glb.materials.length - 1

  const wheel = part(
    "Wheel",
    lathe(
      [
        [6.5, -3.2],
        [9, -3.2],
        [10, -2.2],
        [10.4, 0],
        [10, 2.2],
        [9, 3.2],
        [6.5, 3.2],
      ],
      32,
    ),
    rubber,
  )
  const hub = part(
    "Hub",
    lathe(
      [
        [5.8, -3.8],
        [6.4, -3.2],
        [6.4, 3.2],
        [5.8, 3.8],
      ],
      24,
    ),
    accent,
  )
  const arm = part(
    "Arm",
    lathe(
      [
        [2, -15],
        [2.6, -14],
        [2.2, -8],
        [2.2, -4],
        [2.8, 0],
        [0, 1.6],
      ],
      16,
    ),
    metal,
  )
  const hand = part("Hand", softBox([3.6, 4.2, 3.2], 6, 3), accent)
  const shoulder = part("Shoulder", sphere(4), accent)
  const ear = part(
    "Ear",
    lathe(
      [
        [4.6, -1.4],
        [4.6, 0.8],
        [3.6, 1.6],
      ],
      20,
    ),
    accent,
  )

  const root = addNode("Robot", null)
  const body = addNode("Body", root, {
    at: [0, 23, 0],
    ...part("Body", softBox([12.5, 11.5, 10]), shell),
  })
  addNode("Belt", body, {
    at: [0, -3.5, 0],
    ...part("Belt", softBox([12.9, 1.5, 10.4], 8, 4), accent),
  })
  for (const [side, x] of [
    ["L", 13.5],
    ["R", -13.5],
  ] as const) {
    const wheelNode = addNode(`Wheel_${side}`, root, {
      at: [x, 10.4, 0],
      rotate: [0, 0, 90],
      ...wheel,
    })
    addNode(`Hub_${side}`, wheelNode, hub)
  }
  addNode("Neck", body, {
    at: [0, 12.5, 0],
    ...part(
      "Neck",
      lathe([
        [4.2, -2],
        [3.4, 0],
        [4.2, 2],
      ]),
      metal,
    ),
  })
  const head = addNode("Head", body, {
    at: [0, 23.5, 0],
    ...part("Head", softBox([14.5, 10, 10.5]), shell),
  })
  addNode("FaceScreen", head, {
    at: [0, 0, 8.4],
    ...part("FaceScreen", softBox([11.5, 7.2, 2.6], 8, 5), face),
  })
  for (const [side, x, tilt] of [
    ["L", 15, -90],
    ["R", -15, 90],
  ] as const) {
    addNode(`Ear_${side}`, head, {
      at: [x, 0, 0],
      rotate: [0, 0, tilt],
      ...ear,
    })
  }
  const antenna = addNode("Antenna", head, {
    at: [0, 9.6, 0],
    ...part(
      "Antenna",
      lathe(
        [
          [2.2, -0.6],
          [2.2, 0.8],
          [0.6, 1.4],
          [0.5, 9],
        ],
        12,
      ),
      metal,
    ),
  })
  addNode("AntennaTip", antenna, {
    at: [0, 10.4, 0],
    ...part("AntennaTip", sphere(2.1), accent),
  })

  const addArm = (side: string, x: number, tilt: number) => {
    const pivot = addNode(`Shoulder_${side}`, body, {
      at: [x, 4, 0],
      rotate: [0, 0, tilt],
      ...shoulder,
    })
    addNode(`Arm_${side}`, pivot, { at: [0, -2, 0], ...arm })
    addNode(`Hand_${side}`, pivot, { at: [0, -19.5, 0], ...hand })
    return pivot
  }
  const left = addArm("L", 15, 14)
  const right = addArm("R", -15, -14)

  addClip("Wave", 4, [
    {
      node: left,
      path: "rotation",
      value: (phase) => {
        const raised = ease(phase, 0, 0.2) - ease(phase, 0.8, 1)
        return [0, 0, 14 + raised * (128 + 16 * wave(phase, 6))]
      },
    },
    {
      node: right,
      path: "rotation",
      value: (phase) => [8 * wave(phase, 1), 0, -14],
    },
    {
      node: head,
      path: "rotation",
      value: (phase) => [
        0,
        8 * wave(phase, 1),
        -7 * (ease(phase, 0, 0.25) - ease(phase, 0.75, 1)),
      ],
    },
  ])
  addClip("LookAround", 5, [
    {
      node: head,
      path: "rotation",
      value: (phase) => [5 * wave(phase, 2), 42 * wave(phase, 1), 0],
    },
    {
      node: body,
      path: "translation",
      value: (phase) => [0, 23 + 0.5 * wave(phase, 3), 0],
    },
    {
      node: antenna,
      path: "rotation",
      value: (phase) => [0, 0, 9 * wave(phase, 5)],
    },
  ])

  return glb.build("web-tools sample generator")
}
