// CPR: a chest compression squashes the heart between breastbone and spine, front to back.

export const PRESS_DEPTH = 0.11; // of the heart's depth, at the bottom of a compression (as scene.py's)
const PRESS_S = 0.32; // one compression, down and back up

/** How far down a compression is (0 to 1), `t` seconds after it started: quickly down, back up a little slower. */
export function pressAt(t: number): number {
  if (t < 0 || t >= PRESS_S) return 0;
  const down = PRESS_S * 0.35;
  return t < down ? Math.sin(((t / down) * Math.PI) / 2) : 0.5 + 0.5 * Math.cos(((t - down) / (PRESS_S - down)) * Math.PI);
}

/** Where a chest compression has the heart now, for the RTX view as for the page. */
export const pressed = { value: 0 };

/** How far in a breath is now (see lib/breath.ts), for the RTX view as for the page. */
export const breathed = { value: 0 };

// A heart attack's starved patch grows from this much of its full size to all of it over a minute
// without blood: "time is muscle".
export const INFARCT_START = 0.6;
export const INFARCT_GROWS_S = 60;

/** How much of its full size a heart attack's starved patch has reached, `seconds` after the artery blocked. */
export const infarctSize = (seconds: number): number => INFARCT_START + (1 - INFARCT_START) * Math.min(1, Math.max(0, seconds) / INFARCT_GROWS_S);

/** The starved patch now (0 to 1 of the way, and its half-angle in radians), for the RTX view as for the page. */
export const infarcted = { amount: 0, angle: 0 };
