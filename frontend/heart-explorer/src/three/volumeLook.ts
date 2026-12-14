import * as THREE from "three";

import { LAYER_OF_GROUP, type Layer } from "../data/content";

// How the scan looks by density, in Hounsfield units: [HU, color, opacity per sample].
// Air and lung vanish, soft tissue is a faint haze, contrast-filled blood and bone are solid.
const DENSITY_LOOK: [number, string, number][] = [
  [-1000, "#000000", 0],
  [-250, "#000000", 0],
  [-120, "#d8b48a", 0.0012],
  [20, "#a85a4c", 0.002],
  [150, "#b8453a", 0.01],
  [280, "#d0302a", 0.05],
  [600, "#e8a090", 0.11],
  [900, "#efe4d2", 0.32],
  [1550, "#fffaf0", 0.55],
];
// Labelled air passages and lungs stay clear, as in the density look.
const CLEAR = new Set(["lungs", "trachea"]);
// Bones the AI did not label, such as the breastbone, are hidden by density when Bones is off.
const BONE_HU = 700;

/** Linear RGB and opacity per sample for a density. */
export function densityAt(hu: number): [number, number, number, number] {
  const found = DENSITY_LOOK.findIndex(([stop]) => stop >= hu);
  const upper = found === -1 ? DENSITY_LOOK.length - 1 : Math.max(1, found);
  const [lowHu, lowColor, lowAlpha] = DENSITY_LOOK[upper - 1];
  const [highHu, highColor, highAlpha] = DENSITY_LOOK[upper];
  const k = Math.min(1, Math.max(0, (hu - lowHu) / (highHu - lowHu)));
  const color = new THREE.Color(lowColor).lerp(new THREE.Color(highColor), k);
  return [color.r, color.g, color.b, lowAlpha + (highAlpha - lowAlpha) * k];
}

/** Whether a labelled structure shows in the 3D scan: its layer is on and it is not air-filled. */
export function labelShown(key: string, group: string | undefined, layers: Layer[]): boolean {
  return !CLEAR.has(key) && layers.includes(LAYER_OF_GROUP[group ?? ""] ?? "Heart");
}

/** The stored density (0..1) above which unlabelled voxels are hidden: bone, when Bones is off. */
export function denseLimit(huMin: number, huStep: number, layers: Layer[]): number {
  return layers.includes("Bones") ? 2 : (BONE_HU - huMin) / huStep / 255;
}
