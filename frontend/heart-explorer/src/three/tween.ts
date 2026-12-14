import { REDUCED_MOTION } from "../state/store";

/** A number that eases to its target over a duration; stepped from the render loop. */
export class Tween {
  value: number;
  private from = 0;
  private to = 0;
  private t = 1;
  private duration = 1;

  constructor(value = 0) {
    this.value = value;
  }

  /** Where it is going: its value once it gets there. */
  get target(): number {
    return this.t >= 1 ? this.value : this.to;
  }

  set(to: number, animate: boolean, duration = 1.2): void {
    if (!animate || REDUCED_MOTION || Math.abs(to - this.value) < 1e-4) {
      this.value = to;
      this.t = 1;
      return;
    }
    this.from = this.value;
    this.to = to;
    this.t = 0;
    this.duration = duration;
  }

  /** Advance by dt seconds; returns whether the value is still moving. */
  step(dt: number): boolean {
    if (this.t >= 1) return false;
    this.t = Math.min(1, this.t + dt / this.duration);
    const k = this.t * this.t * (3 - 2 * this.t);
    this.value = this.from + (this.to - this.from) * k;
    return true;
  }
}
