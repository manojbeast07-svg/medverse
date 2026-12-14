import { describe, expect, it } from "vitest";

import { crossed } from "./beat";
import type { Rhythm as Kind } from "../data/content";
import { MEAN_PAUSE, Rhythm } from "./rhythm";

const FULLEST = 19 / 21;

let squeezes: number[] = []; // when each squeeze started, in the last run

/** Seconds between squeezes, over `seconds` of 60 fps frames, tapped at the frames `taps`. */
function intervals(rhythm: Rhythm, bpm: number, kind: Kind, seconds: number, taps: number[] = []): number[] {
  const times: number[] = [];
  let before = rhythm.beat;
  for (let frame = 1; frame <= seconds * 60; frame += 1) {
    if (taps.includes(frame)) rhythm.tap();
    const after = rhythm.advance(1 / 60, bpm, kind, FULLEST);
    if (crossed(before, after, FULLEST)) times.push(frame / 60);
    before = after;
  }
  squeezes = times;
  return times.slice(1).map((time, i) => time - times[i]);
}

describe("the heartbeat's clock", () => {
  it("beats evenly at the heart rate", () => {
    const gaps = intervals(new Rhythm(), 90, "steady", 10);
    for (const gap of gaps) expect(gap).toBeCloseTo(60 / 90, 1);
  });

  it("beats unevenly in an irregular rhythm, but at the heart rate on average", () => {
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const rhythm = new Rhythm(random);
    const gaps = intervals(rhythm, 100, "irregular", 120);
    const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
    expect(mean).toBeCloseTo(0.6, 1);
    const beat = 60 / 100 / (1 + MEAN_PAUSE);
    expect(Math.min(...gaps)).toBeLessThan(beat * 1.1);
    expect(Math.max(...gaps)).toBeGreaterThan(beat * 1.5);
    expect(rhythm.rate).toBeGreaterThan(70);
    expect(rhythm.rate).toBeLessThan(150);
  });

  it("waits just before a squeeze, with the heart nearly full", () => {
    const rhythm = new Rhythm(() => 1);
    rhythm.beat = 0.7;
    for (let frame = 0; frame < 15; frame += 1) rhythm.advance(1 / 60, 100, "irregular", FULLEST); // it waits about 0.3 s
    expect(rhythm.beat).toBeCloseTo(FULLEST - 0.1);
  });
});

describe("a heart paced by taps", () => {
  it("waits for a tap, then squeezes straight away", () => {
    const rhythm = new Rhythm();
    intervals(rhythm, 70, "paced", 3);
    expect(squeezes.length).toBeLessThanOrEqual(1); // the beat under way finishes, then it waits
    const waiting = rhythm.beat;
    intervals(rhythm, 70, "paced", 2);
    expect(rhythm.beat).toBe(waiting);
    intervals(rhythm, 70, "paced", 1, [10]);
    expect(squeezes).toHaveLength(1);
    expect(squeezes[0]).toBeLessThan((10 + 6) / 60); // within a tenth of a second of the tap
  });

  it("beats at the rate of the taps, and follows a tap that came mid-beat", () => {
    const rhythm = new Rhythm();
    intervals(rhythm, 70, "paced", 2);
    const gaps = intervals(rhythm, 70, "paced", 6, [60, 120, 180, 240, 300]);
    for (const gap of gaps) expect(gap).toBeCloseTo(1, 1);
    expect(rhythm.rate).toBe(60);
    intervals(rhythm, 70, "paced", 2, [10, 20]); // the second tap lands while the first beat runs
    expect(squeezes).toHaveLength(2);
  });
});

describe("a quivering heart", () => {
  it("runs through the beat fast and unevenly, with no squeezes counted", () => {
    const rhythm = new Rhythm();
    const steps: number[] = [];
    let before = rhythm.beat;
    for (let frame = 0; frame < 120; frame += 1) {
      const after = rhythm.advance(1 / 60, 60, "quivering", FULLEST);
      steps.push((after - before + 1) % 1);
      before = after;
    }
    const total = steps.reduce((sum, step) => sum + step, 0);
    expect(total).toBeGreaterThan(5); // several twitches a second
    expect(Math.max(...steps) / Math.min(...steps)).toBeGreaterThan(1.5);
    expect(rhythm.rate).toBeNull();
  });
});

describe("crossed", () => {
  it("finds a point passed, also across the end of the beat", () => {
    expect(crossed(0.1, 0.3, 0.2)).toBe(true);
    expect(crossed(0.9, 0.1, 0.95)).toBe(true);
    expect(crossed(0.9, 0.1, 0.5)).toBe(false);
    expect(crossed(0.2, 0.2, 0.2)).toBe(false);
  });
});
