import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { apart, buildFrame, freeFrame, scatterOffsets, SNAP, type BuildFrame, type Piece } from "./build";

const RADIUS = 110;
const VIEW: [number, number, number] = [0, 5.6, 0.9];
// Where the pieces belong, in scene millimetres; the patient's right is +x and the front +y.
const HOMES = new Map(
  Object.entries({
    right_atrium: [35, 10, 5],
    right_ventricle: [20, 40, -10],
    left_atrium: [-25, -30, 15],
    left_ventricle: [-35, 10, -15],
    myocardium: [-30, 10, -12],
    aorta: [5, 0, 45],
    pulmonary_artery: [-10, 30, 35],
    inferior_vena_cava: [30, -5, -50],
  }).map(([key, xyz]) => [key, new THREE.Vector3(...xyz)]),
);

const PIECES = new Map<string, Piece>([...HOMES].map(([key, home]) => [key, { home }]));

function seeded(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

describe("the puzzle's scattered pieces", () => {
  const back = new THREE.Vector3(...VIEW).normalize();
  const CLEAR = 0.8 * RADIUS;

  function spots(frame: BuildFrame, seed: number) {
    const offsets = scatterOffsets(PIECES, frame, CLEAR, seeded(seed));
    return new Map([...HOMES].map(([key, home]) => [key, home.clone().add(offsets.get(key)!)]));
  }

  it("wait in view, clear of the heart, across from where they belong", () => {
    const frame = freeFrame(buildFrame(VIEW, RADIUS, 30, 1.6), 900, 200);
    for (const [key, spot] of spots(frame, 7)) {
      const x = spot.dot(frame.right);
      const home = HOMES.get(key)!.dot(frame.right);
      expect(Math.abs(x)).toBeGreaterThan(CLEAR);
      expect(Math.abs(x)).toBeLessThan(frame.halfWidth);
      expect(Math.abs(spot.dot(frame.up))).toBeLessThan(frame.halfHeight);
      // The patient's right shows on the screen's left; those pieces wait on the right.
      if (Math.abs(home) > 20) expect(Math.sign(x)).toBe(-Math.sign(home));
    }
  });

  it("do not pile up on each other", () => {
    for (const aspect of [1.6, 1.33, 0.46]) {
      const frame = freeFrame(buildFrame(VIEW, RADIUS, 30, aspect), 900, 200);
      const placed = [...spots(frame, 5).values()];
      const gaps = placed.flatMap((a, i) => placed.slice(i + 1).map((b) => apart(a.clone().sub(b), back)));
      expect(Math.min(...gaps)).toBeGreaterThan(0.45 * RADIUS);
    }
  });

  it("keep their depth and start too far away to snap in", () => {
    const offsets = scatterOffsets(PIECES, buildFrame(VIEW, RADIUS, 30, 1.6), CLEAR, seeded(3));
    for (const offset of offsets.values()) {
      expect(Math.abs(offset.dot(back))).toBeLessThan(1e-9);
      expect(apart(offset, back)).toBeGreaterThan(SNAP * RADIUS);
    }
  });

  it("wait above and below the heart on a tall phone screen", () => {
    const frame = freeFrame(buildFrame(VIEW, RADIUS, 30, 0.46), 844, 220);
    for (const spot of spots(frame, 11).values()) {
      expect(Math.abs(spot.dot(frame.up))).toBeGreaterThan(CLEAR);
      expect(Math.abs(spot.dot(frame.up))).toBeLessThan(frame.halfHeight);
      expect(Math.abs(spot.dot(frame.right))).toBeLessThan(frame.halfWidth);
    }
  });

  it("give a piece too tall for the grid a column of its own, at its height in the heart", () => {
    const frame = freeFrame(buildFrame(VIEW, RADIUS, 30, 1.6), 900, 200);
    const long = new Map(PIECES);
    long.set("aorta", { home: new THREE.Vector3(5, 0, -60), size: new THREE.Vector3(40, 40, 260) });
    const offsets = scatterOffsets(long, frame, CLEAR, seeded(9));
    const spot = (key: string) => long.get(key)!.home.clone().add(offsets.get(key)!);
    const aorta = spot("aorta");
    expect(aorta.dot(frame.up)).toBeCloseTo(long.get("aorta")!.home.dot(frame.up));
    // Alone in its column: no other piece on its side lies as far out.
    const side = Math.sign(aorta.dot(frame.right));
    for (const key of long.keys()) {
      if (key !== "aorta" && Math.sign(spot(key).dot(frame.right)) === side) {
        expect(Math.abs(spot(key).dot(frame.right))).toBeLessThan(Math.abs(aorta.dot(frame.right)) - 0.3 * RADIUS);
      }
    }
  });

  it("look at the camera's screen directions, in the band between the top bar and the card", () => {
    const frame = buildFrame(VIEW, RADIUS, 30, 1.6);
    expect(frame.right.x).toBeCloseTo(-1); // the patient's right on the left, as when facing them
    expect(frame.up.z).toBeGreaterThan(0.9);
    expect(frame.halfWidth / frame.halfHeight).toBeCloseTo(1.6);
    expect(freeFrame(frame, 900, 200).halfHeight).toBeCloseTo((frame.halfHeight * (900 - 76 - 200)) / 900);
  });
});

describe("apart", () => {
  it("measures across the view and ignores depth", () => {
    const view = new THREE.Vector3(0, 1, 0);
    expect(apart(new THREE.Vector3(0, 40, 0), view)).toBeCloseTo(0);
    expect(apart(new THREE.Vector3(3, 40, 4), view)).toBeCloseTo(5);
  });
});
