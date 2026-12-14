import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { AnatomyModel } from "./anatomy";

// Shaders made ready ahead of their first use. A material's first frame on screen waits for its
// shader program to compile and link: a frozen picture of up to a few hundred milliseconds when a
// tour fades parts (a see-through part is drawn with other programs, back faces then front), the
// puzzle or quiz colors them, or an operation's instruments come on.
//
// three's renderer.compile cannot do this here: it takes the clipping planes from whatever was
// drawn last, not from the material, so its programs for the clipped anatomy do not match. Instead,
// one job a frame draws the real scene into a single pixel with one part shown in one look (solid
// or see-through) or the hidden effects and instrument stand-ins shown, and puts everything back
// before the frame's real drawing paints over it.

const START_MS = 1500; // after the model first appears
const GAP_MS = 90; // between jobs, so each costs one short frame

type Job = () => () => void; // shows something to compile; returns the undo

const box = new THREE.BoxGeometry(1, 1, 1);

/** The kinds of material the operations' instruments, marked spots and sparks are drawn with. */
function instrumentStandIns(): THREE.Group {
  // Kept for the page's life, not disposed: disposing a material releases the program it compiled.
  const group = new THREE.Group();
  group.add(
    new THREE.Mesh(box, new THREE.MeshStandardMaterial({ transparent: true })),
    new THREE.Mesh(box, new THREE.MeshStandardMaterial()),
    new THREE.Mesh(box, new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false })),
    new THREE.Mesh(box, new THREE.MeshBasicMaterial({ transparent: true })),
    new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false }), 1),
  );
  group.traverse((node) => (node.frustumCulled = false));
  return group;
}

/** Show every hidden node under `root` (and keep it from being culled); returns the undo. */
function showAll(root: THREE.Object3D): () => void {
  const changed: [THREE.Object3D, boolean, boolean][] = [];
  root.traverse((node) => {
    if (!node.visible || node.frustumCulled) {
      changed.push([node, node.visible, node.frustumCulled]);
      node.visible = true;
      node.frustumCulled = false;
    }
  });
  return () => changed.forEach(([node, visible, culled]) => Object.assign(node, { visible, frustumCulled: culled }));
}

function jobsFor(model: AnatomyModel, scene: THREE.Scene): Job[] {
  const jobs: Job[] = [];
  for (const part of model.parts.values()) {
    for (const material of Object.values(part.materials)) {
      for (const flip of [false, true]) {
        jobs.push(() => {
          const meshes = part.meshes.map((mesh) => [mesh, mesh.material] as const);
          const undoShow = part.objects.map((object) => showAll(object));
          for (const mesh of part.meshes) mesh.material = material;
          if (flip) {
            material.transparent = !material.transparent;
            material.needsUpdate = true;
          }
          return () => {
            if (flip) {
              material.transparent = !material.transparent;
              material.needsUpdate = true;
            }
            for (const [mesh, was] of meshes) mesh.material = was;
            undoShow.forEach((undo) => undo());
          };
        });
      }
    }
  }
  // The effects mounted but hidden until a mode wants them: blood cells, air, the clot and stent...
  jobs.push(() => showAll(scene));
  jobs.push(() => {
    const standIns = instrumentStandIns();
    scene.add(standIns);
    return () => scene.remove(standIns);
  });
  return jobs;
}

export function Warmup({ model }: { model: AnatomyModel }) {
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  const queue = useRef<Job[]>([]);
  const last = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      queue.current = jobsFor(model, scene);
      invalidate();
    }, START_MS);
    return () => {
      clearTimeout(timer);
      queue.current = [];
    };
  }, [model, scene, invalidate]);

  useFrame(({ gl, camera }) => {
    if (!queue.current.length) return;
    invalidate(); // come back for the next job
    const now = performance.now();
    if (now - last.current < GAP_MS || document.hidden) return;
    last.current = now;
    const undo = queue.current.shift()!();
    const scissor = gl.getScissorTest();
    try {
      gl.setScissorTest(true);
      gl.setScissor(0, 0, 1, 1);
      gl.render(scene, camera);
    } finally {
      gl.setScissorTest(scissor);
      undo();
    }
  });

  return null;
}
