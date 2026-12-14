import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { useExplorer } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { breathed } from "./press";

const PUFFS = 240;
const LEVELS = 14; // slices down the windpipe, for the line down its middle
const RADIUS_MM = 2.2;
const INLET_MM = 80; // above the windpipe's top in the scan: the air comes in from the nose and mouth
const FRESH = new THREE.Color("#8fdcff"); // air breathed in
const STALE = new THREE.Color("#b9aed0"); // air breathed out, carrying carbon dioxide
// Of each puff's way at its deepest: in from above the scan, down the windpipe, then along a branch
// towards its lung, then into it.
const INLET_END = 0.2;
const WINDPIPE_END = 0.5;
const BRANCH_END = 0.62;
const BRANCH = 0.4; // how far the branches reach from the windpipe's foot towards each lung's middle

interface Airway {
  windpipe: THREE.Mesh;
  lungs: THREE.Mesh;
  ways: THREE.Vector3[][]; // each puff's way down the windpipe, in the windpipe's own coordinates
  middles: THREE.Vector3[]; // the middle of each lung, in the lungs' own coordinates
  ends: THREE.Vector3[]; // where each puff ends up in its lung, in the lungs' own coordinates
  depth: number[]; // how far along its way each puff gets in a full breath
}

/** Every vertex of a mesh where it is now, in the scene. */
function inScene(mesh: THREE.Mesh): Float32Array {
  const position = mesh.geometry.getAttribute("position");
  const out = new Float32Array(position.count * 3);
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray(out, 3 * i);
  return out;
}

/**
 * The puffs' ways: down the middle of the windpipe (found slice by slice, top to bottom), each a
 * little off it; then each to a point inside one lung or the other, half to each.
 */
function findAirway(model: AnatomyModel): Airway | null {
  const windpipe = model.parts.get("trachea")?.meshes[0];
  const lungs = model.parts.get("lungs")?.meshes[0];
  if (!windpipe || !lungs) return null;
  windpipe.updateWorldMatrix(true, false);
  lungs.updateWorldMatrix(true, false);
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  const pipe = inScene(windpipe);
  let top = -Infinity;
  let bottom = Infinity;
  for (let i = 2; i < pipe.length; i += 3) {
    top = Math.max(top, pipe[i]);
    bottom = Math.min(bottom, pipe[i]);
  }
  const sums = Array.from({ length: LEVELS }, () => ({ x: 0, y: 0, n: 0, reach: 0 }));
  const levelOf = (z: number) => Math.min(LEVELS - 1, Math.floor(((top - z) / (top - bottom || 1)) * LEVELS));
  for (let i = 0; i < pipe.length; i += 3) {
    const sum = sums[levelOf(pipe[i + 2])];
    sum.x += pipe[i];
    sum.y += pipe[i + 1];
    sum.n += 1;
  }
  const middles = sums.map((sum, level) => (sum.n ? new THREE.Vector3(sum.x / sum.n, sum.y / sum.n, top - ((level + 0.5) / LEVELS) * (top - bottom)) : null));
  for (let i = 0; i < pipe.length; i += 3) {
    const level = levelOf(pipe[i + 2]);
    const middle = middles[level];
    if (middle) sums[level].reach += Math.hypot(pipe[i] - middle.x, pipe[i + 1] - middle.y) / sums[level].n;
  }
  const line = middles.flatMap((middle, level) => (middle ? [{ middle, reach: sums[level].reach }] : []));
  if (line.length < 2) return null;
  const foot = line[line.length - 1].middle;

  // Each lung's points, and its middle.
  const lung = inScene(lungs);
  const sides: number[][] = [[], []];
  const centres = [new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < lung.length; i += 3) {
    const side = lung[i] < foot.x ? 0 : 1;
    sides[side].push(i / 3);
    centres[side].add(new THREE.Vector3(lung[i], lung[i + 1], lung[i + 2]));
  }
  if (!sides[0].length || !sides[1].length) return null;
  const toPipe = windpipe.matrixWorld.clone().invert();
  const toLungs = lungs.matrixWorld.clone().invert();
  centres.forEach((centre, side) => centre.divideScalar(sides[side].length));
  const position = lungs.geometry.getAttribute("position");
  const lungMiddles = centres.map((centre) => centre.clone().applyMatrix4(toLungs));

  const ways: THREE.Vector3[][] = [];
  const ends: THREE.Vector3[] = [];
  const depth: number[] = [];
  for (let i = 0; i < PUFFS; i += 1) {
    const angle = random() * Math.PI * 2;
    const off = Math.sqrt(random()) * 0.55;
    ways.push(line.map(({ middle, reach }) => middle.clone().add(new THREE.Vector3(Math.cos(angle) * off * reach, Math.sin(angle) * off * reach, 0)).applyMatrix4(toPipe)));
    const side = i % 2;
    const vertex = new THREE.Vector3().fromBufferAttribute(position, sides[side][Math.floor(random() * sides[side].length)]);
    ends.push(lungMiddles[side].clone().lerp(vertex, 0.3 + 0.45 * random()));
    // Most of the air reaches the lungs; the rest is still in the windpipe at the top of a breath.
    depth.push(random() < 0.8 ? 0.66 + 0.34 * Math.sqrt(random()) : 0.25 + 0.4 * random());
  }
  return { windpipe, lungs, ways, middles: lungMiddles, ends, depth };
}

/**
 * Air, breathing: puffs of it stream down the windpipe and branch into the lungs as they fill, then
 * flow back out, greyer, carrying carbon dioxide away. Shown with Breathing on and the airway in view.
 */
export function AirFlow({ model }: { model: AnatomyModel }) {
  const airway = useMemo(() => findAirway(model), [model]);
  const puffs = useRef<THREE.InstancedMesh>(null);
  const tint = useRef({ last: 0, stale: 0 });
  const geometry = useMemo(() => new THREE.SphereGeometry(1, 10, 8), []);
  const material = useMemo(
    () => new THREE.MeshBasicMaterial({ color: FRESH.clone(), transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }),
    [],
  );
  const scratch = useMemo(
    () => ({ matrix: new THREE.Matrix4(), point: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), turn: new THREE.Quaternion(), scale: new THREE.Vector3() }),
    [],
  );
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useFrame((_, dt) => {
    const mesh = puffs.current;
    if (!mesh || !airway) return;
    const state = useExplorer.getState();
    const breath = breathed.value;
    const shown =
      breath > 0.001 && state.layers.includes("Airway") && state.layers.includes("Lungs") && !state.scan3d && state.mode !== "build";
    mesh.visible = shown;
    if (!shown) return;

    // Fresh going in, greyer coming out.
    const way = tint.current;
    const target = breath > way.last + 1e-5 ? 0 : breath < way.last - 1e-5 ? 1 : way.stale;
    way.stale += Math.sign(target - way.stale) * Math.min(Math.abs(target - way.stale), dt * 2.5);
    way.last = breath;
    material.color.copy(FRESH).lerp(STALE, way.stale);

    const { windpipe, lungs, ways, middles, ends, depth } = airway;
    windpipe.updateWorldMatrix(true, false);
    lungs.updateWorldMatrix(true, false);
    const { matrix, point, from, to, turn, scale } = scratch;
    for (let i = 0; i < PUFFS; i += 1) {
      const along = breath * depth[i];
      const path = ways[i];
      const foot = from.copy(path[path.length - 1]).applyMatrix4(windpipe.matrixWorld);
      if (along <= INLET_END) {
        point.copy(path[0]).applyMatrix4(windpipe.matrixWorld);
        point.z += INLET_MM * (1 - along / INLET_END);
      } else if (along <= WINDPIPE_END) {
        const at = ((along - INLET_END) / (WINDPIPE_END - INLET_END)) * (path.length - 1);
        const k = Math.min(path.length - 2, Math.floor(at));
        point.lerpVectors(path[k], path[k + 1], at - k).applyMatrix4(windpipe.matrixWorld);
      } else {
        const middle = to.copy(middles[i % 2]).applyMatrix4(lungs.matrixWorld);
        const branch = middle.sub(foot).multiplyScalar(BRANCH).add(foot);
        if (along <= BRANCH_END) point.lerpVectors(foot, branch, (along - WINDPIPE_END) / (BRANCH_END - WINDPIPE_END));
        else point.copy(ends[i]).applyMatrix4(lungs.matrixWorld).sub(branch).multiplyScalar((along - BRANCH_END) / (1 - BRANCH_END)).add(branch);
      }
      // Puffs grow in as they enter at the top, and shrink away as they leave.
      const size = RADIUS_MM * Math.min(1, Math.max(0, (along - 0.01) / 0.08));
      mesh.setMatrixAt(i, matrix.compose(point, turn, scale.setScalar(size)));
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  if (!airway) return null;
  return <instancedMesh ref={puffs} args={[geometry, material, PUFFS]} renderOrder={19} frustumCulled={false} visible={false} />;
}
