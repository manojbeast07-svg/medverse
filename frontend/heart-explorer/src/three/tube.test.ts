import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { tubeGeometry, tubeTurns, writeTube } from "./tube";

const curveThrough = (shift: number) =>
  new THREE.CatmullRomCurve3(
    Array.from({ length: 12 }, (_, i) => new THREE.Vector3(10 * Math.sin(i * 0.7 + shift), 6 * i, 4 * Math.cos(i * 0.4) + shift)),
    false,
    "centripetal",
  );

const close = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  let worst = 0;
  for (let i = 0; i < a.length; i += 1) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
};

describe("a tube rewritten in place", () => {
  it("is the tube TubeGeometry makes, frame after frame, in the same geometry", () => {
    const geometry = tubeGeometry(48, 8, 1.7);
    const turns = tubeTurns(8);
    for (const shift of [0, 0.3, 1.1]) {
      const curve = curveThrough(shift);
      writeTube(curve, geometry, 48, 1.7, turns);
      const fresh = new THREE.TubeGeometry(curve, 48, 1.7, 8, false);
      expect(close(geometry.getAttribute("position").array, fresh.getAttribute("position").array)).toBeLessThan(1e-4);
      expect(close(geometry.getAttribute("normal").array, fresh.getAttribute("normal").array)).toBeLessThan(1e-5);
      expect(Array.from(geometry.getIndex()!.array)).toEqual(Array.from(fresh.getIndex()!.array));
      expect(geometry.boundingSphere!.radius).toBeCloseTo(fresh.boundingSphere?.radius ?? (fresh.computeBoundingSphere(), fresh.boundingSphere!.radius), 3);
    }
  });

  it("follows a curve moved in place once its arc lengths are updated", () => {
    const curve = curveThrough(0);
    const geometry = tubeGeometry(48, 8, 1.7);
    const turns = tubeTurns(8);
    writeTube(curve, geometry, 48, 1.7, turns);
    curveThrough(0.8).points.forEach((point, i) => curve.points[i].copy(point));
    curve.updateArcLengths();
    writeTube(curve, geometry, 48, 1.7, turns);
    const fresh = new THREE.TubeGeometry(curveThrough(0.8), 48, 1.7, 8, false);
    expect(close(geometry.getAttribute("position").array, fresh.getAttribute("position").array)).toBeLessThan(1e-4);
  });
});
