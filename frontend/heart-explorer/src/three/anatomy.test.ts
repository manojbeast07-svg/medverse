import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { Manifest } from "../data/types";
import { AnatomyModel } from "./anatomy";

const PHASES = 21;

/** A one-triangle left ventricle with a morph target per moment, as the presentation stores it. */
function model(): AnatomyModel {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 10, 0, 0, 0, 10, 0], 3));
  geometry.morphAttributes.position = Array.from({ length: PHASES }, (_, phase) => new THREE.Float32BufferAttribute(Array(9).fill(phase), 3));
  geometry.morphTargetsRelative = true;
  const mesh = new THREE.Mesh(geometry);
  mesh.updateMorphTargets();
  const node = new THREE.Group();
  node.name = "left_ventricle";
  node.add(mesh);
  const scene = new THREE.Group();
  scene.add(node);
  const manifest = {
    phases: PHASES,
    structures: [{ key: "left_ventricle", name: "Left ventricle", group: "Heart", color: [1, 0, 0], opacity: 1, volume_ml: 1 }],
  } as unknown as Manifest;
  return new AnatomyModel(scene, manifest);
}

describe("a morphing model", () => {
  it("blends the two scanned moments either side of where the beat is", () => {
    const anatomy = model();
    expect(anatomy.smooth).toBe(true);
    anatomy.setMoment(2.25);
    const weights = anatomy.parts.get("left_ventricle")!.morphs[0].morphTargetInfluences!;
    expect(weights[2]).toBeCloseTo(0.75);
    expect(weights[3]).toBeCloseTo(0.25);
    expect(weights.reduce((sum, w) => sum + w, 0)).toBeCloseTo(1);
  });

  it("wraps from the last moment back to the first", () => {
    const anatomy = model();
    anatomy.setMoment(20.5);
    const weights = anatomy.parts.get("left_ventricle")!.morphs[0].morphTargetInfluences!;
    expect(weights[20]).toBeCloseTo(0.5);
    expect(weights[0]).toBeCloseTo(0.5);
    anatomy.setMoment(-0.5);
    expect(weights[20]).toBeCloseTo(0.5);
    expect(weights[0]).toBeCloseTo(0.5);
  });
});

describe("a heart condition's squeeze", () => {
  const weights = (anatomy: AnatomyModel) => anatomy.parts.get("left_ventricle")!.morphs[0].morphTargetInfluences!;

  it("draws each moment part of the way from the resting one", () => {
    const anatomy = model();
    anatomy.setSqueeze({ left_ventricle: 0.4 }, 19, true);
    anatomy.setMoment(2.25);
    expect(weights(anatomy)[2]).toBeCloseTo(0.4 * 0.75);
    expect(weights(anatomy)[3]).toBeCloseTo(0.4 * 0.25);
    expect(weights(anatomy)[19]).toBeCloseTo(0.6);
    expect(weights(anatomy).reduce((sum, w) => sum + w, 0)).toBeCloseTo(1);
  });

  it("comes on gradually, and goes back to the scan's own beat", () => {
    const anatomy = model();
    anatomy.setSqueeze({ left_ventricle: 0.4 }, 19);
    expect(anatomy.stepSqueeze(0.25)).toBe(true);
    expect(anatomy.squeezeNow.squeeze.get("left_ventricle")).toBeCloseTo(0.8);
    while (anatomy.stepSqueeze(0.25));
    expect(anatomy.squeezeNow.squeeze.get("left_ventricle")).toBeCloseTo(0.4);
    anatomy.setSqueeze({}, 19);
    while (anatomy.stepSqueeze(0.25));
    expect(anatomy.squeezeNow.squeeze.size).toBe(0);
    anatomy.setMoment(2.25);
    expect(weights(anatomy)[2]).toBeCloseTo(0.75);
    expect(weights(anatomy)[19]).toBe(0);
  });
});

describe("breathing", () => {
  it("carries the heart down with the diaphragm, with Take apart as it was", () => {
    const anatomy = model();
    const node = anatomy.parts.get("left_ventricle")!.objects[0];
    const rest = node.position.clone();
    anatomy.setBreath(1);
    expect(node.position.z).toBeCloseTo(rest.z - 6);
    expect(node.scale.x).toBe(1);
    anatomy.setBreath(0);
    expect(node.position.toArray()).toEqual(rest.toArray());
  });
});
