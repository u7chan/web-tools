import {
  type Camera,
  DoubleSide,
  type Material,
  type Mesh,
  MeshBasicMaterial,
  Raycaster,
  type Side,
  SkinnedMesh,
  type Vector2,
} from "three"

const raycaster = new Raycaster()

function isVisible(mesh: Mesh) {
  let visible = mesh.visible
  mesh.traverseAncestors((ancestor) => {
    visible &&= ancestor.visible
  })
  return visible
}

/** The nearest mesh under a point given in normalised device coordinates. */
export function pickMesh(
  meshes: Iterable<Mesh>,
  point: Vector2,
  camera: Camera,
): Mesh | null {
  raycaster.setFromCamera(point, camera)
  const hits: ReturnType<Raycaster["intersectObject"]> = []
  for (const mesh of meshes) {
    if (!isVisible(mesh)) continue
    if (mesh instanceof SkinnedMesh) {
      // Cached bounds are those of an earlier pose.
      mesh.computeBoundingSphere()
      mesh.computeBoundingBox()
    }
    // Called directly because layers, which wireframe mode turns off, would skip it.
    mesh.raycast(raycaster, hits)
  }
  hits.sort((a, b) => a.distance - b.distance)
  return (hits[0]?.object as Mesh | undefined) ?? null
}

export function createHighlightMaterial(): Material {
  const material = new MeshBasicMaterial({
    color: 0x2f8cff,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    toneMapped: false,
  })
  material.userData.outlineParameters = { visible: false }
  return material
}

/** The side to highlight so that every face that can be clicked is tinted. */
export function highlightSide(shown: Material | Material[]): Side {
  const [side, ...others] = new Set([shown].flat().map(({ side }) => side))
  return side === undefined || others.length > 0 ? DoubleSide : side
}

/** A tinted copy that shares the mesh's geometry and follows its animation. */
export function createHighlight(mesh: Mesh, material: Material): Mesh {
  const highlight = mesh.clone(false)
  highlight.material = material
  highlight.position.set(0, 0, 0)
  highlight.quaternion.identity()
  highlight.scale.set(1, 1, 1)
  highlight.matrix.identity()
  highlight.matrixAutoUpdate = true
  highlight.morphTargetInfluences = mesh.morphTargetInfluences
  highlight.renderOrder = 5
  highlight.raycast = () => {}
  return highlight
}
