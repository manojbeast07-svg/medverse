import type { Rhythm as Kind } from "../data/content";
import { crossed } from "./beat";

// An irregular rhythm waits a random while before each squeeze, as the ventricles wait for the
// next of the quivering atria's impulses to get through, on average this much of the time the
// beat itself takes; the beat runs faster in between, to keep the heart rate as the average.
export const MEAN_PAUSE = 0.35;
const WAIT_BEFORE = 0.1; // of the beat before the squeeze starts, where the wait happens
// A paced beat runs at this many beats a second once set off, then waits for the next tap: about
// as fast as a heart squeezes and fills.
export const PACED_SPEED = 2.2;
// A quivering heart runs through the beat this fast on average, unevenly: a twitch, not a beat.
const QUIVER_SPEED = 5;

/**
 * The heartbeat's clock: where in the beat the heart is, as a fraction of the scan's recording,
 * moved on by each frame's time at the heart rate.
 */
export class Rhythm {
  beat = 0;
  rate: number | null = null; // beats a minute, from the last two squeezes, unless the beat is steady
  private pause = 0; // seconds still to wait
  private holding = false; // a paced heart waiting for a tap
  private tapped = false; // a tap not yet turned into a beat
  private clock = 0;
  private squeezedAt: number | null = null;
  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  /** A beat asked for (paced): it starts at once from the wait, or follows the one under way. */
  tap(): void {
    this.tapped = true;
  }

  /** Seconds since the last squeeze started; Infinity before the first. */
  get quiet(): number {
    return this.squeezedAt === null ? Infinity : this.clock - this.squeezedAt;
  }

  /** Move on `dt` seconds at `bpm`; `fullest` is where in the beat (0..1) each squeeze starts. */
  advance(dt: number, bpm: number, kind: Kind, fullest: number): number {
    this.clock += dt;
    if (kind === "quivering") {
      this.pause = 0;
      this.holding = this.tapped = false;
      this.rate = this.squeezedAt = null;
      const speed = QUIVER_SPEED * (1 + 0.5 * Math.sin(this.clock * 2.3) * Math.sin(this.clock * 0.7 + 1));
      this.beat = (this.beat + dt * speed) % 1;
      return this.beat;
    }
    if (kind === "steady") {
      this.pause = 0;
      this.holding = this.tapped = false;
      this.rate = this.squeezedAt = null;
      this.beat = (this.beat + (dt * bpm) / 60) % 1;
      return this.beat;
    }
    const waitAt = (fullest - WAIT_BEFORE + 1) % 1;
    let left = dt;
    let speed: number;
    if (kind === "paced") {
      this.pause = 0;
      if (this.holding && !this.tapped) return this.beat;
      if (this.holding) this.holding = this.tapped = false;
      speed = PACED_SPEED;
    } else {
      this.holding = this.tapped = false;
      const waited = Math.min(this.pause, dt);
      this.pause -= waited;
      left -= waited;
      if (left <= 0) return this.beat;
      speed = (bpm / 60) * (1 + MEAN_PAUSE); // beats a second, while not waiting
    }
    const before = this.beat;
    let after = (before + left * speed) % 1;
    if (crossed(before, after, waitAt)) {
      after = waitAt;
      if (kind === "irregular") this.pause = (this.random() * 2 * MEAN_PAUSE) / speed;
      else if (this.tapped) this.tapped = false; // tapped during the beat: the next follows straight on
      else this.holding = true;
    }
    if (crossed(before, after, fullest)) {
      if (this.squeezedAt !== null) this.rate = Math.round(60 / (this.clock - this.squeezedAt));
      this.squeezedAt = this.clock;
    }
    this.beat = after;
    return after;
  }
}
