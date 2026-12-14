import { CONDITIONS, type Condition } from "../data/content";
import type { VentricleFunction } from "../data/types";

/** How far a part squeezes through the scan's own beat in a condition: 1 as scanned. */
export const squeezeOf = (condition: Condition, key: string): number => CONDITIONS[condition].squeeze[key] ?? 1;

/**
 * A part's volumes through the beat when it squeezes `squeeze` as far as scanned, from its
 * fullest moment `rest`: a weak pump stays nearly full. (The shape is blended so; its volume
 * nearly so.)
 */
export function squeezedVolumes(volumes: number[], rest: number, squeeze: number): number[] {
  if (squeeze === 1) return volumes;
  const full = volumes[rest] ?? Math.max(...volumes);
  return volumes.map((volume) => full + squeeze * (volume - full));
}

/** A ventricle's measurements when it squeezes `squeeze` as far as scanned. */
export function squeezedFunction(ventricle: VentricleFunction, squeeze: number): VentricleFunction {
  if (squeeze === 1) return ventricle;
  const stroke = ventricle.stroke_volume_ml * squeeze;
  return {
    ...ventricle,
    stroke_volume_ml: stroke,
    esv_ml: ventricle.edv_ml - stroke,
    ejection_fraction_percent: ventricle.ejection_fraction_percent * squeeze,
  };
}

/** Liters of blood a ventricle pumps in a minute. */
export const litersPerMinute = (strokeMl: number, bpm: number): number => (strokeMl * bpm) / 1000;
