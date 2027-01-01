import {
  Color,
  Euler,
  MathUtils,
  Matrix3,
  Matrix4,
  Quaternion,
  Vector3,
} from "three"
import { facePng } from "./face-texture.ts"
import { GlbBuilder } from "./glb-builder.ts"
import { lathe, type PolyMesh, softBox, sphere } from "./mesh-primitives.ts"

type Vec3 = [number, number, number]

const METRES_PER_CM = 0.01
const KEYS_PER_SECOND = 12
const UNIT_SCALE = new Vector3(1, 1, 1)

const toMetres = (at: Vec3) => at.map((value) => value * METRES_PER_CM)
const toQuaternion = (degrees: Vec3) => {
  const [x, y, z] = degrees.map((value) => MathUtils.degToRad(value)) as Vec3
  return new Quaternion().setFromEuler(new Euler(x, y, z))
}
const toMatrix = (at?: Vec3, rotate?: Vec3) =>
  new Matrix4().compose(
    at ? new Vector3(...toMetres(at)) : new Vector3(),
    rotate ? toQuaternion(rotate) : new Quaternion(),
    UNIT_SCALE,
  )

function transformPolyMesh(source: PolyMesh, matrix: Matrix4): PolyMesh {
  const normalMatrix = new Matrix3().getNormalMatrix(matrix)
  const v = new Vector3()
  return {
    positions: source.positions.map(([x, y, z]) => {
      v.set(
        x * METRES_PER_CM,
        y * METRES_PER_CM,
        z * METRES_PER_CM,
      ).applyMatrix4(matrix)
      return [v.x, v.y, v.z]
    }),
    normals: source.normals.map((face) =>
      face.map(([x, y, z]) => {
        v.set(x, y, z).applyMatrix3(normalMatrix).normalize()
        return [v.x, v.y, v.z]
      }),
    ),
    faces: source.faces,
  }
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

  const addNode = (
    name: string,
    parent: number | null,
    options: { at?: Vec3; rotate?: Vec3; mesh?: number; skin?: number } = {},
  ) => {
    const { at, rotate, mesh, skin } = options
    glb.nodes.push({
      name,
      ...(mesh !== undefined && { mesh }),
      ...(skin !== undefined && { skin }),
      translation: at && toMetres(at),
      rotation: rotate && toQuaternion(rotate).toArray(),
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

  type BoneRef = { node: number; joint: number; world: Matrix4 }
  const jointNodes: number[] = []
  const inverseBindMatrices: number[][] = []

  const addBone = (
    name: string,
    parent: BoneRef | number,
    options: { at?: Vec3; rotate?: Vec3 } = {},
  ): BoneRef => {
    const parentNode = typeof parent === "number" ? parent : parent.node
    const parentWorld =
      typeof parent === "number" ? new Matrix4() : parent.world
    const node = addNode(name, parentNode, options)
    const world = parentWorld
      .clone()
      .multiply(toMatrix(options.at, options.rotate))
    const joint = jointNodes.length
    jointNodes.push(node)
    inverseBindMatrices.push(world.clone().invert().elements)
    return { node, joint, world }
  }

  const addSkinnedPart = (
    name: string,
    bone: BoneRef,
    source: PolyMesh,
    material: number,
    offset: { at?: Vec3; rotate?: Vec3 } = {},
  ) => {
    const world = bone.world
      .clone()
      .multiply(toMatrix(offset.at, offset.rotate))
    const mesh = glb.addMesh(
      name,
      transformPolyMesh(source, world),
      1,
      material,
      bone.joint,
    )
    addNode(name, root, { mesh, skin: 0 })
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
              ? toQuaternion(value(phase)).toArray()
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

  const wheelShape = lathe(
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
  )
  const hubShape = lathe(
    [
      [5.8, -3.8],
      [6.4, -3.2],
      [6.4, 3.2],
      [5.8, 3.8],
    ],
    24,
  )
  const armShape = lathe(
    [
      [2, -15],
      [2.6, -14],
      [2.2, -8],
      [2.2, -4],
      [2.8, 0],
      [0, 1.6],
    ],
    16,
  )
  const handShape = softBox([3.6, 4.2, 3.2], 6, 3)
  const shoulderShape = sphere(4)
  const earShape = lathe(
    [
      [4.6, -1.4],
      [4.6, 0.8],
      [3.6, 1.6],
    ],
    20,
  )

  const root = addNode("Robot", null)

  // Skeleton hierarchy: Root -> Body -> Neck -> Head -> Antenna -> AntennaTip, arms & wheels.
  const rootBone = addBone("Bone_Root", root)
  const bodyBone = addBone("Bone_Body", rootBone, { at: [0, 23, 0] })
  const neckBone = addBone("Bone_Neck", bodyBone, { at: [0, 12.5, 0] })
  const headBone = addBone("Bone_Head", neckBone, { at: [0, 11, 0] })
  const antennaBone = addBone("Bone_Antenna", headBone, { at: [0, 9.6, 0] })
  const antennaTipBone = addBone("Bone_AntennaTip", antennaBone, {
    at: [0, 10.4, 0],
  })

  const addArm = (side: string, x: number, tilt: number) => {
    const shoulderBone = addBone(`Bone_Shoulder_${side}`, bodyBone, {
      at: [x, 4, 0],
      rotate: [0, 0, tilt],
    })
    const armBone = addBone(`Bone_Arm_${side}`, shoulderBone, {
      at: [0, -2, 0],
    })
    const handBone = addBone(`Bone_Hand_${side}`, armBone, {
      at: [0, -17.5, 0],
    })
    return { shoulderBone, armBone, handBone }
  }
  const leftArm = addArm("L", 15, 14)
  const rightArm = addArm("R", -15, -14)
  const wheelLeftBone = addBone("Bone_Wheel_L", rootBone, {
    at: [13.5, 10.4, 0],
    rotate: [0, 0, 90],
  })
  const wheelRightBone = addBone("Bone_Wheel_R", rootBone, {
    at: [-13.5, 10.4, 0],
    rotate: [0, 0, 90],
  })

  glb.skins.push({
    name: "RobotRig",
    joints: jointNodes,
    skeleton: rootBone.node,
    inverseBindMatrices: glb.addMat4s(inverseBindMatrices),
  })

  addSkinnedPart("Body", bodyBone, softBox([12.5, 11.5, 10]), shell)
  addSkinnedPart("Belt", bodyBone, softBox([12.9, 1.5, 10.4], 8, 4), accent, {
    at: [0, -3.5, 0],
  })
  for (const [side, bone] of [
    ["L", wheelLeftBone],
    ["R", wheelRightBone],
  ] as const) {
    addSkinnedPart(`Wheel_${side}`, bone, wheelShape, rubber)
    addSkinnedPart(`Hub_${side}`, bone, hubShape, accent)
  }
  addSkinnedPart(
    "Neck",
    neckBone,
    lathe([
      [4.2, -2],
      [3.4, 0],
      [4.2, 2],
    ]),
    metal,
  )
  addSkinnedPart("Head", headBone, softBox([14.5, 10, 10.5]), shell)
  addSkinnedPart(
    "FaceScreen",
    headBone,
    softBox([11.5, 7.2, 2.6], 8, 5),
    face,
    { at: [0, 0, 8.4] },
  )
  for (const [side, x, tilt] of [
    ["L", 15, -90],
    ["R", -15, 90],
  ] as const) {
    addSkinnedPart(`Ear_${side}`, headBone, earShape, accent, {
      at: [x, 0, 0],
      rotate: [0, 0, tilt],
    })
  }
  addSkinnedPart(
    "Antenna",
    antennaBone,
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
  )
  addSkinnedPart("AntennaTip", antennaTipBone, sphere(2.1), accent)

  for (const [side, arm] of [
    ["L", leftArm],
    ["R", rightArm],
  ] as const) {
    addSkinnedPart(`Shoulder_${side}`, arm.shoulderBone, shoulderShape, accent)
    addSkinnedPart(`Arm_${side}`, arm.armBone, armShape, metal)
    addSkinnedPart(`Hand_${side}`, arm.handBone, handShape, accent)
  }

  addClip("Wave", 4, [
    {
      node: leftArm.shoulderBone.node,
      path: "rotation",
      value: (phase) => {
        const raised = ease(phase, 0, 0.2) - ease(phase, 0.8, 1)
        return [0, 0, 14 + raised * (128 + 16 * wave(phase, 6))]
      },
    },
    {
      node: rightArm.shoulderBone.node,
      path: "rotation",
      value: (phase) => [8 * wave(phase, 1), 0, -14],
    },
    {
      node: headBone.node,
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
      node: headBone.node,
      path: "rotation",
      value: (phase) => [5 * wave(phase, 2), 42 * wave(phase, 1), 0],
    },
    {
      node: bodyBone.node,
      path: "translation",
      value: (phase) => [0, 23 + 0.5 * wave(phase, 3), 0],
    },
    {
      node: antennaBone.node,
      path: "rotation",
      value: (phase) => [0, 0, 9 * wave(phase, 5)],
    },
  ])

  return glb.build("web-tools sample generator")
}
