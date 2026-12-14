import { describe, expect, it } from "vitest";

import { pixelOf, sliceSize, voxelIndex, voxelOf } from "./slices";

// A small volume stored like the exported CT: x varies fastest, and the index axes run towards
// the patient's right (i), anterior (j) and superior (k).
const SIZE: [number, number, number] = [6, 5, 4];
const at = (i: number, j: number, k: number) => i + 6 * (j + 5 * k);

describe("slices follow radiological convention", () => {
  it("axial: the patient's right on the image left, anterior on top", () => {
    const pixel = voxelIndex("axial", SIZE, 2);
    expect(pixel(0, 0)).toBe(at(5, 4, 2));
    expect(pixel(5, 4)).toBe(at(0, 0, 2));
  });

  it("coronal: the patient's right on the image left, superior on top", () => {
    const pixel = voxelIndex("coronal", SIZE, 1);
    expect(pixel(0, 0)).toBe(at(5, 1, 3));
    expect(pixel(5, 3)).toBe(at(0, 1, 0));
  });

  it("sagittal: anterior on the image left, superior on top", () => {
    const pixel = voxelIndex("sagittal", SIZE, 3);
    expect(pixel(0, 0)).toBe(at(3, 4, 3));
    expect(pixel(4, 3)).toBe(at(3, 0, 0));
  });

  it("sizes each image by the two axes it spans", () => {
    expect(sliceSize("axial", SIZE)).toEqual([6, 5]);
    expect(sliceSize("coronal", SIZE)).toEqual([6, 4]);
    expect(sliceSize("sagittal", SIZE)).toEqual([5, 4]);
  });
});

describe("a point picked on a slice", () => {
  const views = ["axial", "coronal", "sagittal"] as const;

  it("is the voxel the image shows at that pixel", () => {
    for (const view of views) {
      const [width, height] = sliceSize(view, SIZE);
      const pixel = voxelIndex(view, SIZE, 1);
      for (let row = 0; row < height; row += 1) {
        for (let column = 0; column < width; column += 1) {
          expect(at(...voxelOf(view, SIZE, 1, column, row))).toBe(pixel(column, row));
        }
      }
    }
  });

  it("can be found again in every view", () => {
    const point: [number, number, number] = [4, 1, 2];
    for (const view of views) {
      const { column, row, slice } = pixelOf(view, SIZE, point);
      expect(voxelOf(view, SIZE, slice, column, row)).toEqual(point);
    }
  });
});
