import * as THREE from "three";

import type { CtVolume } from "../data/loader";
import type { SliceView } from "../state/store";
import { displacement } from "./motion";

type Vec3 = [number, number, number];

// Image columns (left to right) and rows (top to bottom) as RAS directions, in radiological
// convention (the patient's right on the image left), and the patient directions at the
// image's left, right, top and bottom edges.
export const SLICE_VIEWS: Record<SliceView, { columns: Vec3; rows: Vec3; axis: number; edges: string; label: string; medical: string }> = {
  axial: { columns: [-1, 0, 0], rows: [0, -1, 0], axis: 2, edges: "RLAP", label: "Across", medical: "Axial" },
  coronal: { columns: [-1, 0, 0], rows: [0, 0, -1], axis: 1, edges: "RLSI", label: "Front", medical: "Coronal" },
  sagittal: { columns: [0, -1, 0], rows: [0, 0, -1], axis: 0, edges: "APSI", label: "Side", medical: "Sagittal" },
};

let canvas: HTMLCanvasElement | null = null;

/** One canvas, shown in the CT card and used as the texture of the slice in the 3D view. */
export function sliceCanvas(): HTMLCanvasElement {
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "CT slice with the AI's outlines");
  }
  return canvas;
}

/** Width and height in pixels of a slice through a volume of the given size. */
export function sliceSize(view: SliceView, [nx, ny, nz]: Vec3): [number, number] {
  return [view === "sagittal" ? ny : nx, view === "axial" ? ny : nz];
}

/**
 * The array index of the voxel under image pixel (column, row) of a slice. The CT is stored
 * with x varying fastest and its index axes running towards the patient's right, anterior
 * and superior; images follow radiological convention (see SLICE_VIEWS).
 */
export function voxelIndex(view: SliceView, [nx, ny, nz]: Vec3, index: number): (column: number, row: number) => number {
  return {
    axial: (c: number, r: number) => nx - 1 - c + nx * (ny - 1 - r + ny * index),
    coronal: (c: number, r: number) => nx - 1 - c + nx * (index + ny * (nz - 1 - r)),
    sagittal: (c: number, r: number) => index + nx * (ny - 1 - c + ny * (nz - 1 - r)),
  }[view];
}

/** The voxel (i, j, k) under image pixel (column, row) of a slice. */
export function voxelOf(view: SliceView, [nx, ny, nz]: Vec3, index: number, column: number, row: number): Vec3 {
  if (view === "axial") return [nx - 1 - column, ny - 1 - row, index];
  if (view === "coronal") return [nx - 1 - column, index, nz - 1 - row];
  return [index, ny - 1 - column, nz - 1 - row];
}

/** Where voxel (i, j, k) shows in a view: its image column and row, and the slice it lies on. */
export function pixelOf(view: SliceView, [nx, ny, nz]: Vec3, [i, j, k]: Vec3): { column: number; row: number; slice: number } {
  if (view === "axial") return { column: nx - 1 - i, row: ny - 1 - j, slice: k };
  if (view === "coronal") return { column: nx - 1 - i, row: nz - 1 - k, slice: j };
  return { column: ny - 1 - j, row: nz - 1 - k, slice: i };
}

/**
 * The voxel of the stored CT that shows at voxel (i, j, k) at a moment of the beat. A 4D scan's
 * CT is its reference moment, moved through the beat by the tracked motion; otherwise, the voxel.
 */
export function sourceVoxel(ct: CtVolume, phase: number | null, [i, j, k]: Vec3, scratch: number[] = [0, 0, 0]): Vec3 {
  if (phase === null || !ct.motion) return [i, j, k];
  const s = ct.spacing_mm;
  const [ox, oy, oz] = ct.origin_mm;
  displacement(ct.motion, phase, ox + i * s, oy + j * s, oz + k * s, scratch);
  const near = (value: number, count: number) => Math.max(0, Math.min(count - 1, Math.round(value)));
  return [near(i - scratch[0] / s, ct.size[0]), near(j - scratch[1] / s, ct.size[1]), near(k - scratch[2] / s, ct.size[2])];
}

/** Draw a slice with the AI's outlines, at a moment of a 4D scan's beat; returns whether the canvas changed size. */
export function drawSlice(ct: CtVolume, view: SliceView, index: number, phase: number | null = null): boolean {
  const [width, height] = sliceSize(view, ct.size);
  const at = voxelIndex(view, ct.size, index);
  const moving = ct.motion ? phase : null;
  const [nx, ny] = ct.size;
  const scratch = [0, 0, 0];
  const regions = new Uint8Array(width * height);
  const values = new Uint8Array(width * height);
  for (let r = 0; r < height; r += 1) {
    for (let c = 0; c < width; c += 1) {
      let voxel = at(c, r);
      if (moving !== null) {
        const [i, j, k] = sourceVoxel(ct, moving, voxelOf(view, ct.size, index, c, r), scratch);
        voxel = i + nx * (j + ny * k);
      }
      regions[r * width + c] = ct.labelData[voxel];
      values[r * width + c] = ct.data[voxel];
    }
  }
  const target = sliceCanvas();
  const resized = target.width !== width || target.height !== height;
  if (resized) {
    target.width = width;
    target.height = height;
  }
  const context = target.getContext("2d");
  if (!context) return resized;
  const image = context.createImageData(width, height);
  for (let p = 0; p < regions.length; p += 1) {
    const grey = ct.gray[values[p]];
    const region = regions[p];
    let alpha = 0;
    if (region) {
      const c = p % width;
      const edge =
        (c > 0 && regions[p - 1] !== region) ||
        (c < width - 1 && regions[p + 1] !== region) ||
        (p >= width && regions[p - width] !== region) ||
        (p + width < regions.length && regions[p + width] !== region);
      alpha = edge ? 0.95 : ct.fills[region];
    }
    const color = ct.palette[region];
    image.data[4 * p] = grey + (color[0] - grey) * alpha;
    image.data[4 * p + 1] = grey + (color[1] - grey) * alpha;
    image.data[4 * p + 2] = grey + (color[2] - grey) * alpha;
    image.data[4 * p + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return resized;
}

/** Placement of a slice in scene space: a unit plane's +x along the image columns, +y up the image. */
export function slicePlaneMatrix(ct: CtVolume, view: SliceView, index: number): THREE.Matrix4 {
  const { columns, rows, axis } = SLICE_VIEWS[view];
  const extent = ct.size.map((n) => n * ct.spacing_mm);
  const low = ct.origin_mm.map((o) => o - ct.spacing_mm / 2);
  const middle = low.map((value, i) => value + extent[i] / 2);
  middle[axis] = ct.origin_mm[axis] + index * ct.spacing_mm;
  const along = (direction: Vec3) => extent[direction.findIndex(Boolean)];
  const across = new THREE.Vector3(...columns).multiplyScalar(along(columns));
  const up = new THREE.Vector3(...rows).negate().multiplyScalar(along(rows));
  const normal = new THREE.Vector3().crossVectors(across, up).normalize();
  return new THREE.Matrix4().makeBasis(across, up, normal).setPosition(middle[0], middle[1], middle[2]);
}
