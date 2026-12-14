// Breathing, as an illustration: the scan was taken holding a breath, so the motion is not this
// patient's. At rest a person breathes about 14 times a minute, breathing in for about two-fifths
// of each breath and out for the rest.

export const BREATHS_PER_MINUTE = 14;
const BREATHING_IN = 0.4;

/** How far in a breath is (0 out, 1 in), `seconds` into breathing. */
export function breathAt(seconds: number, perMinute = BREATHS_PER_MINUTE): number {
  const t = ((seconds * perMinute) / 60) % 1;
  return t < BREATHING_IN ? 0.5 - 0.5 * Math.cos((Math.PI * t) / BREATHING_IN) : 0.5 + 0.5 * Math.cos((Math.PI * (t - BREATHING_IN)) / (1 - BREATHING_IN));
}

