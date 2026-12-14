import type { MotionField } from "../data/loader";

/**
 * How far the scene point (x, y, z), in millimetres, has moved at a moment since the reference
 * moment: the CT shown at that moment has, at this point, what the reference CT has at the point
 * minus this. Trilinear inside the tracked region; zero outside it, where nothing moves.
 */
export function displacement(field: MotionField, phase: number, x: number, y: number, z: number, out: number[]): number[] {
  const [nx, ny, nz] = field.size;
  const fx = (x - field.origin_mm[0]) / field.spacing_mm;
  const fy = (y - field.origin_mm[1]) / field.spacing_mm;
  const fz = (z - field.origin_mm[2]) / field.spacing_mm;
  out[0] = out[1] = out[2] = 0;
  if (!(fx >= 0 && fy >= 0 && fz >= 0 && fx <= nx - 1 && fy <= ny - 1 && fz <= nz - 1)) return out;
  const i = Math.min(nx - 2, Math.floor(fx));
  const j = Math.min(ny - 2, Math.floor(fy));
  const k = Math.min(nz - 2, Math.floor(fz));
  const tx = fx - i;
  const ty = fy - j;
  const tz = fz - k;
  const frame = field.frames[phase];
  for (let corner = 0; corner < 8; corner += 1) {
    const dx = corner & 1;
    const dy = (corner >> 1) & 1;
    const dz = corner >> 2;
    const weight = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
    if (!weight) continue;
    const at = (((k + dz) * ny + (j + dy)) * nx + (i + dx)) * 3;
    out[0] += weight * frame[at];
    out[1] += weight * frame[at + 1];
    out[2] += weight * frame[at + 2];
  }
  out[0] *= field.step_mm;
  out[1] *= field.step_mm;
  out[2] *= field.step_mm;
  return out;
}
