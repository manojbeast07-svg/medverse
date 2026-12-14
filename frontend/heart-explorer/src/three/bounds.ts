import * as THREE from "three";

// The boxes of a beating model's meshes, without visiting every vertex each time one is asked for.
// Three's precise Box3.setFromObject walks every vertex with its morph targets applied: tens of
// milliseconds for a part, on the click or camera move that asks. Here each scanned moment's box is
// measured once per geometry, and the box now is those boxes blended by the mesh's current weights:
// the same blend the shader makes of the vertices, so it matches to well under a millimetre.

type Boxes = { base: THREE.Box3; targets: (THREE.Box3 | undefined)[] };

const known = new WeakMap<THREE.BufferGeometry, Boxes>();
const point = new THREE.Vector3();
const moved = new THREE.Vector3();

function boxesOf(geometry: THREE.BufferGeometry): Boxes {
  let boxes = known.get(geometry);
  if (!boxes) {
    boxes = { base: new THREE.Box3().setFromBufferAttribute(geometry.getAttribute("position") as THREE.BufferAttribute), targets: [] };
    known.set(geometry, boxes);
  }
  return boxes;
}

/** The box of one morph target's shape (the base moved by it, or the target itself if absolute). */
function targetBox(geometry: THREE.BufferGeometry, index: number): THREE.Box3 {
  const boxes = boxesOf(geometry);
  const cached = boxes.targets[index];
  if (cached) return cached;
  const base = geometry.getAttribute("position");
  const target = geometry.morphAttributes.position![index];
  const relative = geometry.morphTargetsRelative;
  const box = new THREE.Box3();
  for (let i = 0; i < base.count; i += 1) {
    point.fromBufferAttribute(target, i);
    if (relative) point.add(moved.fromBufferAttribute(base, i));
    box.expandByPoint(point);
  }
  boxes.targets[index] = box;
  return box;
}

/** A mesh's box now, in its own space: its scanned moments' boxes blended by its morph weights. */
export function meshBox(mesh: THREE.Mesh, out: THREE.Box3): THREE.Box3 {
  const geometry = mesh.geometry;
  const targets = geometry.morphAttributes.position;
  const weights = mesh.morphTargetInfluences;
  const { base } = boxesOf(geometry);
  if (!targets?.length || !weights?.length) return out.copy(base);
  let left = 1; // of the base shape, for relative targets whose weights do not add up to one
  out.min.set(0, 0, 0);
  out.max.set(0, 0, 0);
  weights.forEach((weight, index) => {
    if (!weight || !targets[index]) return;
    const box = targetBox(geometry, index);
    out.min.addScaledVector(box.min, weight);
    out.max.addScaledVector(box.max, weight);
    left -= weight;
  });
  if (geometry.morphTargetsRelative && Math.abs(left) > 1e-6) {
    out.min.addScaledVector(base.min, left);
    out.max.addScaledVector(base.max, left);
  }
  return out;
}

/** Measure one more of a mesh's moments ahead of time; false once all are known. */
export function measureAhead(mesh: THREE.Mesh): boolean {
  const geometry = mesh.geometry;
  const targets = geometry.morphAttributes.position ?? [];
  const boxes = boxesOf(geometry);
  const next = targets.findIndex((_, index) => !boxes.targets[index]);
  if (next < 0) return false;
  targetBox(geometry, next);
  return true;
}

const scratch = new THREE.Box3();

/** The box of everything under `object` now, in the scene: as Box3.setFromObject(object, true). */
export function objectBox(object: THREE.Object3D, out = new THREE.Box3()): THREE.Box3 {
  object.updateWorldMatrix(true, true);
  object.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) out.union(meshBox(node as THREE.Mesh, scratch).applyMatrix4(node.matrixWorld));
  });
  return out;
}
