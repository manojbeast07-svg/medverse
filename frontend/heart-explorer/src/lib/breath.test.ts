import { describe, expect, it } from "vitest";

import { breathAt, BREATHS_PER_MINUTE } from "./breath";

describe("breathing", () => {
  const period = 60 / BREATHS_PER_MINUTE;

  it("breathes in for two-fifths of each breath and out for the rest", () => {
    expect(breathAt(0)).toBeCloseTo(0);
    expect(breathAt(0.4 * period)).toBeCloseTo(1);
    expect(breathAt(0.2 * period)).toBeCloseTo(0.5);
    expect(breathAt(0.7 * period)).toBeCloseTo(0.5);
    expect(breathAt(period)).toBeCloseTo(0);
    expect(breathAt(period * 3 + 0.4 * period)).toBeCloseTo(1);
  });
});

