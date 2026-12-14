export type BeatStage = "full" | "squeezing" | "squeezed" | "filling";
export interface Extremes {
  full: number;
  squeezed: number;
}

/**
 * A chamber's fullest and emptiest moments in the beat: the scan's own measurement where there
 * is one (a ventricle's), so ties in the rounded volumes do not move them.
 */
export function extremes(volumes: number[], timing?: { ed_phase: number; es_phase: number }): Extremes {
  return {
    full: timing?.ed_phase ?? volumes.indexOf(Math.max(...volumes)),
    squeezed: timing?.es_phase ?? volumes.indexOf(Math.min(...volumes)),
  };
}

/** What the heart is doing at a phase of `count`: it squeezes from its fullest moment to its emptiest, then fills again. */
export function beatStage(phase: number, count: number, { full, squeezed }: Extremes): BeatStage {
  if (phase === full) return "full";
  if (phase === squeezed) return "squeezed";
  return (phase - full + count) % count < (squeezed - full + count) % count ? "squeezing" : "filling";
}

/**
 * Whether a point in the beat moving forwards from `before` to `after` (fractions of the beat,
 * wrapping at 1) passed `target`, or landed on it.
 */
export function crossed(before: number, after: number, target: number): boolean {
  const moved = (after - before + 1) % 1;
  const ahead = (target - before + 1) % 1;
  return moved > 0 && ahead > 0 && ahead <= moved;
}
