import { describe, expect, it } from "vitest";

import type { CtVolume, MotionField } from "../data/loader";
import { displacement } from "./motion";
import { sourceVoxel } from "./slices";

// A 3x3x3 grid, 2 mm apart from the scene origin; at moment 1 everything in it has moved by
// (+2, 0, -1) mm (stored as steps of 0.5 mm).
const still = new Int8Array(27 * 3);
const moved = new Int8Array(27 * 3).map((_, i) => [4, 0, -2][i % 3]);
const motion: MotionField = { file: "", size: [3, 3, 3], spacing_mm: 2, origin_mm: [0, 0, 0], step_mm: 0.5, phases: 2, frames: [still, moved] };

const rounded = (values: number[]) => values.map((v) => Math.round(v * 1e6) / 1e6 + 0);

describe("the scan's tracked motion", () => {
  it("is read between grid points, and is nothing outside the tracked region", () => {
    expect(rounded(displacement(motion, 1, 1.3, 2.7, 3.1, [0, 0, 0]))).toEqual([2, 0, -1]);
    expect(rounded(displacement(motion, 1, 9, 2, 2, [0, 0, 0]))).toEqual([0, 0, 0]);
    expect(rounded(displacement(motion, 0, 2, 2, 2, [0, 0, 0]))).toEqual([0, 0, 0]);
  });

  it("finds the stored voxel that shows at a voxel at each moment", () => {
    const ct = { size: [10, 10, 10], spacing_mm: 1, origin_mm: [0, 0, 0], motion } as unknown as CtVolume;
    expect(sourceVoxel(ct, 1, [3, 3, 3])).toEqual([1, 3, 4]); // it came from 2 mm back in x, 1 mm up in z
    expect(sourceVoxel(ct, 0, [3, 3, 3])).toEqual([3, 3, 3]);
    expect(sourceVoxel(ct, null, [3, 3, 3])).toEqual([3, 3, 3]);
  });
});
