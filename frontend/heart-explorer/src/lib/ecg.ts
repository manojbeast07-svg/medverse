// A typical ECG trace, for the heart monitor: not this patient's, but timed to the scan's beat.
// Each wave is a bell curve at a fraction of the beat, the R spike at 0 (the fullest moment,
// when the ventricles start to squeeze).
const WAVES = [
  { at: -0.16, height: 0.13, width: 0.022 }, // P: the atria squeeze
  { at: -0.025, height: -0.12, width: 0.008 }, // Q
  { at: 0, height: 1, width: 0.011 }, // R: the signal that makes the ventricles squeeze
  { at: 0.028, height: -0.22, width: 0.01 }, // S
  { at: 0.3, height: 0.28, width: 0.045 }, // T: the ventricles recharge
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * The trace's height at a fraction of the beat (any number; it wraps), about -0.25 to 1; without
 * the P wave when the upper chambers do not squeeze (atrial fibrillation); with the stretch after
 * the spike raised by `raised` (0 to 1) when heart muscle is starved of blood (ST elevation, the
 * sign of a heart attack), running into the T wave.
 */
export function ecgAt(fraction: number, atria = true, raised = 0): number {
  let value = 0;
  if (raised > 0) {
    // Up just after the spike, level into the T wave, then down with it.
    const f = fraction - Math.floor(fraction);
    value += raised * 0.3 * smoothstep(0.03, 0.06, f) * (1 - smoothstep(0.26, 0.38, f));
  }
  for (const wave of WAVES) {
    if (!atria && wave === WAVES[0]) continue;
    const offset = fraction - wave.at - Math.round(fraction - wave.at);
    value += wave.height * Math.exp(-0.5 * (offset / wave.width) ** 2);
  }
  return value;
}

/** Where a moment of the scan falls in the beat, 0 at the fullest moment (the R spike). */
export function beatFraction(moment: number, phases: number, fullest: number): number {
  const fraction = (moment - fullest) / phases;
  return fraction - Math.floor(fraction);
}

/** Ventricular fibrillation: a coarse, chaotic wave with no beats in it, `seconds` into the trace. */
export function fibrillating(seconds: number): number {
  const swell = 0.65 + 0.35 * Math.sin(2 * Math.PI * 0.31 * seconds);
  return swell * (0.32 * Math.sin(2 * Math.PI * 4.6 * seconds) + 0.18 * Math.sin(2 * Math.PI * 6.7 * seconds + 1.1) + 0.12 * Math.sin(2 * Math.PI * 3.1 * seconds + 2.3));
}

/** The fine, uneven ripple of quivering upper chambers (atrial fibrillation), `seconds` into the trace. */
export function fibrillation(seconds: number): number {
  return 0.035 * (Math.sin(2 * Math.PI * 5.3 * seconds) + 0.7 * Math.sin(2 * Math.PI * 7.9 * seconds + 1.3) + 0.5 * Math.sin(2 * Math.PI * 11.2 * seconds + 2.1));
}

/**
 * The arterial blood pressure wave at a fraction of the beat (any number; 0 at the spike), from 0 at
 * its lowest (diastolic) to 1 at its highest (systolic): a sharp rise once the ventricles have built
 * up pressure, a slower fall, the notch where the outflow valves snap shut at `notch` (the fraction
 * where the squeeze ends: "dub"), then a long fall while the heart fills.
 */
export function pressureAt(fraction: number, notch = 0.35): number {
  const f = fraction - Math.floor(fraction);
  const start = 0.05; // pressure builds in the ventricles before the valves open
  const peak = start + 0.08;
  const shut = notch + 0.05;
  if (f >= start && f < peak) return Math.sin(((f - start) / (peak - start)) * (Math.PI / 2));
  // A rounded top, then down to the notch.
  if (f >= peak && f < notch) return 0.6 + 0.4 * (0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (f - peak) / Math.max(notch - peak, 0.01)))) ** 0.7;
  if (f >= notch && f < shut) {
    const t = (f - notch) / (shut - notch);
    return 0.6 - 0.1 * Math.sin(Math.PI * Math.min(1, t * 1.6)) * (t < 0.625 ? 1 : 0) + 0.04 * Math.sin(Math.PI * t) * (t >= 0.625 ? 1 : 0) - 0.02 * t;
  }
  // Falling while the heart fills, on into the next beat until the pressure builds again.
  const filling = (f >= shut ? f - shut : f + 1 - shut) / (1 + start - shut);
  return 0.58 * (1 - filling) ** 1.4;
}

/** The pulse oximeter's wave: the pressure wave arriving at a fingertip, a little later and smoothed on the way. */
export function plethAt(fraction: number, notch = 0.35): number {
  let sum = 0;
  for (let k = 0; k < 9; k += 1) sum += pressureAt(fraction - 0.1 - k * 0.012, notch);
  return 0.15 + 0.85 * (sum / 9);
}
