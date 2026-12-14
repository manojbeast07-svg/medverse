import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { measureAhead, objectBox } from "./bounds";

/** A lumpy sphere with `phases` relative morph targets that swell and shift it, like a beating part. */
function beatingMesh(phases: number) {
  const geometry = new THREE.SphereGeometry(20, 24, 16);
  const base = geometry.getAttribute("position");
  geometry.morphAttributes.position = Array.from({ length: phases }, (_, k) => {
    const delta = new Float32Array(base.count * 3);
    for (let i = 0; i < base.count; i += 1) {
      const swell = 0.15 * Math.sin((k / phases) * Math.PI * 2 + i * 0.01);
      delta[3 * i] = base.getX(i) * swell + k * 0.3;
      delta[3 * i + 1] = base.getY(i) * swell * 0.5;
      delta[3 * i + 2] = base.getZ(i) * swell * 1.3 - k * 0.2;
    }
    return new THREE.BufferAttribute(delta, 3);
  });
  geometry.morphTargetsRelative = true;
  const mesh = new THREE.Mesh(geometry);
  mesh.updateMorphTargets();
  return mesh;
}

const gap = (a: THREE.Box3, b: THREE.Box3) =>
  Math.max(...a.min.toArray().map((v, i) => Math.abs(v - b.min.getComponent(i))), ...a.max.toArray().map((v, i) => Math.abs(v - b.max.getComponent(i))));

describe("the box of a beating part", () => {
  it("is the precise box at a scanned moment, and within a fraction of a millimetre between two", () => {
    const mesh = beatingMesh(21);
    const holder = new THREE.Group();
    holder.position.set(5, -3, 40);
    holder.rotation.x = -Math.PI / 2; // as a scene turned to stand Z up
    holder.scale.setScalar(1.5);
    holder.add(mesh);
    const weights = mesh.morphTargetInfluences!;
    for (const moment of [0, 3, 7.5, 12.25, 20.9]) {
      weights.fill(0);
      const index = Math.floor(moment);
      weights[index] = 1 - (moment - index);
      weights[(index + 1) % 21] += moment - index;
      const precise = new THREE.Box3().setFromObject(holder, true);
      const quick = objectBox(holder);
      expect(gap(quick, precise)).toBeLessThan(moment === index ? 1e-3 : 0.5);
    }
  });

  it("of a part that does not move is its geometry's box", () => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(10, 3, 12, 24));
    mesh.position.set(1, 2, 3);
    expect(gap(objectBox(mesh), new THREE.Box3().setFromObject(mesh, true))).toBeLessThan(1e-4);
  });

  it("can be measured ahead, a moment at a time", () => {
    const mesh = beatingMesh(4);
    let steps = 0;
    while (measureAhead(mesh)) steps += 1;
    expect(steps).toBe(4);
  });
});
