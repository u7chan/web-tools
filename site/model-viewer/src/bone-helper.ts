import {
  type Bone,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshBasicMaterial,
  type Object3D,
  Quaternion,
  Vector3,
} from "three"

export type BoneEntry = {
  index: number
  bone: Bone
  parentIndex: number | null
  depth: number
  name: string
}

type BoneLink = {
  parentIndex: number
  childIndex: number
}

// Unit bone octahedron from y=0 (parent) to y=1 (child), collar at y=0.16, radius 1 on XZ.
const COLLAR_Y = 0.16
const BONE_VERTS: readonly [number, number, number][] = [
  [0, 0, 0], // 0: base
  [1, COLLAR_Y, 0], // 1: +X
  [0, COLLAR_Y, 1], // 2: +Z
  [-1, COLLAR_Y, 0], // 3: -X
  [0, COLLAR_Y, -1], // 4: -Z
  [0, 1, 0], // 5: tip
]

const BONE_TRIANGLES: readonly [number, number, number][] = [
  [0, 2, 1],
  [0, 3, 2],
  [0, 4, 3],
  [0, 1, 4],
  [5, 1, 2],
  [5, 2, 3],
  [5, 3, 4],
  [5, 4, 1],
]

const BONE_EDGES: readonly [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 3],
  [0, 4],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 1],
  [1, 5],
  [2, 5],
  [3, 5],
  [4, 5],
]

// Unit joint diamond (regular octahedron, radius 1).
const JOINT_VERTS: readonly [number, number, number][] = [
  [0, -1, 0], // 0: bottom
  [1, 0, 0], // 1: +X
  [0, 0, 1], // 2: +Z
  [-1, 0, 0], // 3: -X
  [0, 0, -1], // 4: -Z
  [0, 1, 0], // 5: top
]

function buildOctaGeometry(verts: readonly [number, number, number][]) {
  const positions = new Float32Array(BONE_TRIANGLES.length * 9)
  let offset = 0
  for (const [a, b, c] of BONE_TRIANGLES) {
    const va = verts[a]
    const vb = verts[b]
    const vc = verts[c]
    if (!va || !vb || !vc) continue
    positions.set(va, offset)
    positions.set(vb, offset + 3)
    positions.set(vc, offset + 6)
    offset += 9
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  return geometry
}

const isBone = (object: Object3D | null): object is Bone =>
  Boolean(object && "isBone" in object && (object as Bone).isBone)

/** Collects every Bone in deterministic DFS order with its parent bone index. */
export function collectBones(root: Object3D): BoneEntry[] {
  const entries: BoneEntry[] = []
  const indexByBone = new Map<Bone, number>()

  root.traverse((object) => {
    if (!isBone(object)) return
    let ancestor = object.parent
    while (ancestor && !isBone(ancestor)) ancestor = ancestor.parent
    const parentIndex = ancestor ? (indexByBone.get(ancestor) ?? null) : null
    const depth =
      parentIndex === null ? 0 : (entries[parentIndex]?.depth ?? 0) + 1
    const index = entries.length
    indexByBone.set(object, index)
    entries.push({
      index,
      bone: object,
      parentIndex,
      depth,
      name: object.name || `Bone ${index}`,
    })
  })

  return entries
}

const _pos = new Vector3()
const _parentPos = new Vector3()
const _childPos = new Vector3()
const _dir = new Vector3()
const _xAxis = new Vector3()
const _zAxis = new Vector3()
const _quat = new Quaternion()
const _scale = new Vector3()
const _basis = new Matrix4()
const _mat = new Matrix4()
const _vA = new Vector3()
const _vB = new Vector3()
const _worldX = new Vector3(1, 0, 0)
const _worldZ = new Vector3(0, 0, 1)

/**
 * Draws an octahedral skeleton with joint diamonds, matching Blender / DCC conventions.
 * Uses instanced fills + single-draw-call edge LineSegments for smooth animated updates.
 */
export class BoneOverlay extends Group {
  readonly entries: BoneEntry[]
  readonly positions: Vector3[]

  private readonly links: BoneLink[]
  private readonly jointRadii: number[]
  private readonly jointFill: InstancedMesh
  private readonly jointLines: LineSegments
  private readonly jointLinePositions: Float32Array
  private readonly jointLineColors: Float32Array
  private readonly boneFill: InstancedMesh | null
  private readonly boneLines: LineSegments | null
  private readonly boneLinePositions: Float32Array
  private readonly boneLineColors: Float32Array

  private readonly fillMaterial: MeshBasicMaterial
  private readonly lineMaterial: LineBasicMaterial
  private readonly jointFillMaterial: MeshBasicMaterial
  private readonly jointLineMaterial: LineBasicMaterial

  private readonly baseColor = new Color(0xdce8f0)
  private readonly highlightColor = new Color(0xffd166)
  private jointBaseRadius = 0.015
  private highlighted: number | null = null

  constructor(root: Object3D) {
    super()
    this.entries = collectBones(root)
    this.positions = this.entries.map(() => new Vector3())
    this.links = this.entries.flatMap((entry) =>
      entry.parentIndex === null
        ? []
        : [{ parentIndex: entry.parentIndex, childIndex: entry.index }],
    )
    this.jointRadii = this.entries.map(() => this.jointBaseRadius)

    this.fillMaterial = new MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    })
    this.jointFillMaterial = new MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    })
    this.lineMaterial = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      toneMapped: false,
    })
    this.jointLineMaterial = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      toneMapped: false,
    })

    const jointCount = Math.max(1, this.entries.length)
    this.jointFill = new InstancedMesh(
      buildOctaGeometry(JOINT_VERTS),
      this.jointFillMaterial,
      jointCount,
    )
    this.jointFill.count = this.entries.length
    this.jointFill.frustumCulled = false

    this.jointLinePositions = new Float32Array(
      this.entries.length * BONE_EDGES.length * 6,
    )
    this.jointLineColors = new Float32Array(
      this.entries.length * BONE_EDGES.length * 6,
    )
    const jointLineGeom = new BufferGeometry()
    jointLineGeom.setAttribute(
      "position",
      new BufferAttribute(this.jointLinePositions, 3),
    )
    jointLineGeom.setAttribute(
      "color",
      new BufferAttribute(this.jointLineColors, 3),
    )
    this.jointLines = new LineSegments(jointLineGeom, this.jointLineMaterial)
    this.jointLines.frustumCulled = false
    this.add(this.jointFill, this.jointLines)

    this.boneLinePositions = new Float32Array(
      this.links.length * BONE_EDGES.length * 6,
    )
    this.boneLineColors = new Float32Array(
      this.links.length * BONE_EDGES.length * 6,
    )
    if (this.links.length > 0) {
      this.boneFill = new InstancedMesh(
        buildOctaGeometry(BONE_VERTS),
        this.fillMaterial,
        this.links.length,
      )
      this.boneFill.frustumCulled = false

      const boneLineGeom = new BufferGeometry()
      boneLineGeom.setAttribute(
        "position",
        new BufferAttribute(this.boneLinePositions, 3),
      )
      boneLineGeom.setAttribute(
        "color",
        new BufferAttribute(this.boneLineColors, 3),
      )
      this.boneLines = new LineSegments(boneLineGeom, this.lineMaterial)
      this.boneLines.frustumCulled = false
      this.add(this.boneFill, this.boneLines)
    } else {
      this.boneFill = null
      this.boneLines = null
    }

    this.setXray(true)
    this.measureJointSizes()
    this.applyColors()
    this.update()
  }

  private measureJointSizes() {
    if (this.entries.length === 0) return
    const box = new Box3()
    for (const entry of this.entries) {
      entry.bone.updateWorldMatrix(true, false)
      _pos.setFromMatrixPosition(entry.bone.matrixWorld)
      box.expandByPoint(_pos)
    }
    const span = box.getSize(new Vector3()).length()
    this.jointBaseRadius = Math.max(span * 0.01, 1e-4)

    // Scale down diamonds on tiny bones (e.g. fingertips) so they stay crisp.
    const minConnected = new Float64Array(this.entries.length).fill(
      Number.POSITIVE_INFINITY,
    )
    for (const { parentIndex, childIndex } of this.links) {
      const parent = this.entries[parentIndex]?.bone
      const child = this.entries[childIndex]?.bone
      if (!parent || !child) continue
      _parentPos.setFromMatrixPosition(parent.matrixWorld)
      _childPos.setFromMatrixPosition(child.matrixWorld)
      const len = _parentPos.distanceTo(_childPos)
      if (len < 1e-5) continue
      if (len < (minConnected[parentIndex] ?? Number.POSITIVE_INFINITY)) {
        minConnected[parentIndex] = len
      }
      if (len < (minConnected[childIndex] ?? Number.POSITIVE_INFINITY)) {
        minConnected[childIndex] = len
      }
    }
    for (let i = 0; i < this.entries.length; i++) {
      const shortest = minConnected[i] ?? Number.POSITIVE_INFINITY
      const capped = Number.isFinite(shortest)
        ? Math.min(this.jointBaseRadius, shortest * 0.24)
        : this.jointBaseRadius
      this.jointRadii[i] = Math.max(capped, this.jointBaseRadius * 0.42)
    }
  }

  setXray(xray: boolean) {
    const depthTest = !xray
    const order = xray ? 10 : 0
    for (const material of [
      this.fillMaterial,
      this.jointFillMaterial,
      this.lineMaterial,
      this.jointLineMaterial,
    ]) {
      if (material.depthTest !== depthTest) {
        material.depthTest = depthTest
        material.needsUpdate = true
      }
    }
    this.jointFill.renderOrder = order
    this.jointLines.renderOrder = order + 1
    if (this.boneFill) this.boneFill.renderOrder = order
    if (this.boneLines) this.boneLines.renderOrder = order + 1
  }

  setPalette(isLightBackground: boolean) {
    if (isLightBackground) {
      this.baseColor.setHex(0x1f3644)
      this.highlightColor.setHex(0xd94816)
    } else {
      this.baseColor.setHex(0xdde8f0)
      this.highlightColor.setHex(0xffd166)
    }
    this.applyColors()
  }

  setHighlight(index: number | null) {
    if (this.highlighted === index) return
    this.highlighted = index
    this.applyColors()
  }

  private applyColors() {
    const { baseColor, highlightColor, highlighted } = this
    for (let i = 0; i < this.entries.length; i++) {
      const color = i === highlighted ? highlightColor : baseColor
      this.jointFill.setColorAt(i, color)
      fillEdgeColors(this.jointLineColors, i, color)
    }
    if (this.jointFill.instanceColor) {
      this.jointFill.instanceColor.needsUpdate = true
    }
    const jointColorAttr = this.jointLines.geometry.getAttribute("color")
    if (jointColorAttr) jointColorAttr.needsUpdate = true

    if (this.boneFill && this.boneLines) {
      for (let i = 0; i < this.links.length; i++) {
        const link = this.links[i]
        const active =
          highlighted !== null &&
          (link?.parentIndex === highlighted ||
            link?.childIndex === highlighted)
        const color = active ? highlightColor : baseColor
        this.boneFill.setColorAt(i, color)
        fillEdgeColors(this.boneLineColors, i, color)
      }
      if (this.boneFill.instanceColor) {
        this.boneFill.instanceColor.needsUpdate = true
      }
      const boneColorAttr = this.boneLines.geometry.getAttribute("color")
      if (boneColorAttr) boneColorAttr.needsUpdate = true
    }
  }

  /** Syncs all bone and joint transforms from current world matrices. */
  update() {
    if (this.entries.length === 0) return

    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i]
      if (!entry) continue
      const world = entry.bone.matrixWorld
      const pos = this.positions[i]
      if (!pos) continue
      pos.setFromMatrixPosition(world)
      _quat.setFromRotationMatrix(world)
      const r = this.jointRadii[i] ?? this.jointBaseRadius
      _scale.setScalar(r)
      _mat.compose(pos, _quat, _scale)
      this.jointFill.setMatrixAt(i, _mat)
      writeEdges(this.jointLinePositions, i, JOINT_VERTS, _mat)
    }
    this.jointFill.instanceMatrix.needsUpdate = true
    const jointPosAttr = this.jointLines.geometry.getAttribute("position")
    if (jointPosAttr) jointPosAttr.needsUpdate = true

    if (this.boneFill && this.boneLines) {
      for (let i = 0; i < this.links.length; i++) {
        const link = this.links[i]
        if (!link) continue
        const parentPos = this.positions[link.parentIndex]
        const childPos = this.positions[link.childIndex]
        const parentBone = this.entries[link.parentIndex]?.bone
        if (!parentPos || !childPos || !parentBone) continue

        _dir.subVectors(childPos, parentPos)
        const length = _dir.length()
        if (length < 1e-5) {
          _mat.makeScale(0, 0, 0)
          this.boneFill.setMatrixAt(i, _mat)
          writeEdges(this.boneLinePositions, i, BONE_VERTS, _mat)
          continue
        }
        _dir.divideScalar(length)

        // Align collar axes with the parent bone's roll so twist is visible.
        _quat.setFromRotationMatrix(parentBone.matrixWorld)
        _xAxis.copy(_worldX).applyQuaternion(_quat)
        if (Math.abs(_xAxis.dot(_dir)) > 0.98) {
          _xAxis.copy(_worldZ).applyQuaternion(_quat)
        }
        _zAxis.crossVectors(_xAxis, _dir).normalize()
        _xAxis.crossVectors(_dir, _zAxis).normalize()

        const collar = Math.min(this.jointBaseRadius * 1.05, length * 0.14)
        _xAxis.multiplyScalar(collar)
        _zAxis.multiplyScalar(collar)
        _dir.multiplyScalar(length)
        _basis.makeBasis(_xAxis, _dir, _zAxis).setPosition(parentPos)

        this.boneFill.setMatrixAt(i, _basis)
        writeEdges(this.boneLinePositions, i, BONE_VERTS, _basis)
      }
      this.boneFill.instanceMatrix.needsUpdate = true
      const bonePosAttr = this.boneLines.geometry.getAttribute("position")
      if (bonePosAttr) bonePosAttr.needsUpdate = true
    }
  }

  dispose() {
    this.jointFill.dispose()
    this.jointFill.geometry.dispose()
    this.jointLines.geometry.dispose()
    this.boneFill?.dispose()
    this.boneFill?.geometry.dispose()
    this.boneLines?.geometry.dispose()
    this.fillMaterial.dispose()
    this.jointFillMaterial.dispose()
    this.lineMaterial.dispose()
    this.jointLineMaterial.dispose()
  }
}

function writeEdges(
  out: Float32Array,
  instanceIndex: number,
  verts: readonly [number, number, number][],
  matrix: Matrix4,
) {
  let offset = instanceIndex * BONE_EDGES.length * 6
  for (const [a, b] of BONE_EDGES) {
    const va = verts[a]
    const vb = verts[b]
    if (!va || !vb) continue
    _vA.set(va[0], va[1], va[2]).applyMatrix4(matrix)
    _vB.set(vb[0], vb[1], vb[2]).applyMatrix4(matrix)
    out[offset++] = _vA.x
    out[offset++] = _vA.y
    out[offset++] = _vA.z
    out[offset++] = _vB.x
    out[offset++] = _vB.y
    out[offset++] = _vB.z
  }
}

function fillEdgeColors(
  out: Float32Array,
  instanceIndex: number,
  color: Color,
) {
  let offset = instanceIndex * BONE_EDGES.length * 6
  const end = offset + BONE_EDGES.length * 6
  while (offset < end) {
    out[offset++] = color.r
    out[offset++] = color.g
    out[offset++] = color.b
  }
}
