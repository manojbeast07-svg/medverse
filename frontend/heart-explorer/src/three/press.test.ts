import { describe, expect, it } from "vitest";

import { infarctSize, pressAt } from "./press";

describe("a chest compression", () => {
  it("goes quickly all the way down and comes back up", () => {
    expect(pressAt(-0.01)).toBe(0);
    expect(pressAt(0)).toBeCloseTo(0);
    expect(pressAt(0.112)).toBeCloseTo(1, 2);
    expect(pressAt(0.2)).toBeGreaterThan(0);
    expect(pressAt(0.2)).toBeLessThan(1);
    expect(pressAt(0.32)).toBe(0);
  });
});

describe("a heart attack's starved patch", () => {
  it("grows over a minute without blood, then stays", () => {
    expect(infarctSize(0)).toBeCloseTo(0.6);
    expect(infarctSize(30)).toBeCloseTo(0.8);
    expect(infarctSize(60)).toBeCloseTo(1);
    expect(infarctSize(600)).toBe(1);
  });
});
