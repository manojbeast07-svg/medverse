import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { AnatomyModel } from "./anatomy";
import { bloodRoute, oxygenAt, redCell, stretchAt, surge } from "./blood";

const WAYPOINTS: Record<string, [number, number, number]> = {
  inferior_vena_cava: [20, 0, -60],
  right_atrium: [30, 0, 0],
  right_ventricle: [10, 30, -10],
  pulmonary_artery: [-5, 20, 40],
  left_atrium: [-10, -30, 10],
  left_ventricle: [-30, 0, -20],
  aorta: [0, -10, 50],
};

function fakeModel(): AnatomyModel {
  const parts = new Map(
    Object.entries(WAYPOINTS).map(([key, position]) => [
      key,
      { anchor: { position: new THREE.Vector3(...position) }, size: new THREE.Vector3(40, 40, 40) },
    ]),
  );
  return { parts, radius: 100 } as unknown as AnatomyModel;
}

describe("the blood route", () => {
  it("runs from the body through the right heart to the lungs, then out through the left heart", () => {
    const route = bloodRoute(fakeModel())!;
    // Waypoint k of 10 sits at t = k / 10 on the closed curve.
    const order = ["inferior_vena_cava", "right_atrium", "right_ventricle", "pulmonary_artery"];
    order.forEach((key, i) => expect(route.getPoint((i + 1) / 10).toArray()).toEqual(WAYPOINTS[key]));
    expect(route.getPoint(0.6).toArray()).toEqual(WAYPOINTS.left_atrium);
    expect(route.getPoint(0.7).toArray()).toEqual(WAYPOINTS.left_ventricle);
  });

  it("is oxygen-poor on the way to the lungs and oxygen-rich after them", () => {
    expect(oxygenAt(0.2)).toBe(0);
    expect(oxygenAt(0.45)).toBe(0);
    expect(oxygenAt(0.55)).toBe(1);
    expect(oxygenAt(0.9)).toBe(1);
  });

  it("needs the four chambers and the great arteries", () => {
    const model = fakeModel();
    model.parts.delete("left_ventricle");
    expect(bloodRoute(model)).toBeNull();
  });
});

describe("the blood's surge", () => {
  it("rushes while the heart squeezes and drifts while it fills, at its average over a beat", () => {
    const systole = 9 / 21;
    expect(surge(systole / 2, systole)).toBeGreaterThan(2.5);
    expect(surge(0.8, systole)).toBeCloseTo(0.3);
    const steps = 10000;
    let sum = 0;
    for (let i = 0; i < steps; i += 1) sum += surge(i / steps, systole);
    expect(sum / steps).toBeCloseTo(1, 2);
  });
});

describe("a red blood cell", () => {
  it("is a disc of radius 1, dimpled in the middle and thickest near its rim", () => {
    const geometry = redCell();
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    expect(box.max.x).toBeCloseTo(1, 2);
    const positions = geometry.getAttribute("position");
    const thickness = (r: number) => {
      let top = 0;
      for (let i = 0; i < positions.count; i += 1) {
        const radial = Math.hypot(positions.getX(i), positions.getZ(i));
        if (Math.abs(radial - r) < 0.08) top = Math.max(top, positions.getY(i));
      }
      return 2 * top;
    };
    expect(thickness(0)).toBeLessThan(0.3);
    expect(thickness(0.8)).toBeGreaterThan(2 * thickness(0));
  });
});

describe("the route's stretches", () => {
  it("count from the start of the loop, wrapping round", () => {
    expect(stretchAt(0, 10)).toBe(0);
    expect(stretchAt(0.65, 10)).toBe(6);
    expect(stretchAt(0.999, 10)).toBe(9);
    expect(stretchAt(1.02, 10)).toBe(0);
  });
});
