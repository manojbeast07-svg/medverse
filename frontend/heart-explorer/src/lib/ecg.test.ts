import { describe, expect, it } from "vitest";

import { beatFraction, ecgAt, fibrillating, fibrillation, plethAt, pressureAt } from "./ecg";

describe("the heart monitor's trace", () => {
  it("spikes at the start of each beat and rests flat between the waves", () => {
    expect(ecgAt(0)).toBeCloseTo(1, 1);
    expect(ecgAt(1)).toBeCloseTo(ecgAt(0));
    expect(ecgAt(0.3)).toBeGreaterThan(0.2); // the T wave
    expect(ecgAt(-0.16)).toBeGreaterThan(0.1); // the P wave before the spike
    expect(Math.abs(ecgAt(0.6))).toBeLessThan(0.01);
  });

  it("puts the spike at the scan's fullest moment", () => {
    expect(beatFraction(19, 21, 19)).toBe(0);
    expect(beatFraction(20.5, 21, 19)).toBeCloseTo(1.5 / 21);
    expect(beatFraction(0, 21, 19)).toBeCloseTo(2 / 21);
  });
});

describe("the trace of quivering upper chambers", () => {
  it("has no wave before the spike, only a fine ripple", () => {
    expect(ecgAt(-0.16, false)).toBeLessThan(0.01);
    expect(ecgAt(0, false)).toBeCloseTo(1, 1);
    const ripple = Array.from({ length: 200 }, (_, i) => fibrillation(i / 100));
    expect(Math.max(...ripple)).toBeLessThan(0.1);
    expect(Math.max(...ripple) - Math.min(...ripple)).toBeGreaterThan(0.05);
  });
});

describe("ventricular fibrillation on the trace", () => {
  it("is a coarse chaotic wave with no spike in it", () => {
    const trace = Array.from({ length: 400 }, (_, i) => fibrillating(i / 100));
    expect(Math.max(...trace)).toBeLessThan(0.7);
    expect(Math.max(...trace) - Math.min(...trace)).toBeGreaterThan(0.6);
  });
});

describe("a heart attack on the trace", () => {
  it("raises the line after the spike into the T wave, and leaves the rest of the beat alone", () => {
    expect(ecgAt(0.15, true, 1) - ecgAt(0.15)).toBeCloseTo(0.3, 2);
    expect(ecgAt(0.6, true, 1)).toBeCloseTo(ecgAt(0.6));
    expect(ecgAt(-0.16, true, 1)).toBeCloseTo(ecgAt(-0.16)); // the P wave
  });
});

describe("the blood pressure wave", () => {
  const notch = 9 / 21; // where this scan's squeeze ends

  it("rises sharply after the spike, falls more slowly, and dips where the outflow valves shut", () => {
    expect(pressureAt(0.02)).toBeLessThan(0.1); // the ventricles are still building pressure
    expect(pressureAt(0.14, notch)).toBeCloseTo(1, 1);
    expect(pressureAt(0.3, notch)).toBeLessThan(pressureAt(0.15, notch));
    const atNotch = pressureAt(notch + 0.02, notch);
    expect(atNotch).toBeLessThan(pressureAt(notch, notch));
    expect(pressureAt(notch + 0.045, notch)).toBeGreaterThan(atNotch); // the small rebound
    expect(pressureAt(0.99, notch)).toBeLessThan(0.1); // nearly back down as the next beat starts
  });

  it("flows on without a jump from one beat into the next", () => {
    expect(Math.abs(pressureAt(0.049, notch) - pressureAt(1.049, notch))).toBeLessThan(1e-9);
    for (let f = 0; f < 1; f += 0.002) expect(Math.abs(pressureAt(f + 0.002, notch) - pressureAt(f, notch))).toBeLessThan(0.15);
  });

  it("reaches a fingertip a little later and softer", () => {
    const wave = Array.from({ length: 500 }, (_, i) => plethAt(i / 500, notch));
    const top = Math.max(...wave);
    const when = wave.indexOf(top) / 500;
    expect(when).toBeGreaterThan(0.18); // after the pressure's peak at 0.13
    expect(when).toBeLessThan(0.35);
    expect(top).toBeGreaterThan(0.7);
    expect(top).toBeLessThan(1);
  });
});
