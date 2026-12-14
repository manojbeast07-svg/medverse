import { describe, expect, it } from "vitest";

import { beatStage, extremes } from "./beat";

describe("beatStage", () => {
  const volumes = [100, 120, 140, 130, 90, 70, 80, 95]; // fullest at 2, emptiest at 5
  const stage = (phase: number, values = volumes) => beatStage(phase, values.length, extremes(values));

  it("names the fullest and emptiest moments", () => {
    expect(stage(2)).toBe("full");
    expect(stage(5)).toBe("squeezed");
  });

  it("squeezes from full to empty and fills the rest of the way", () => {
    expect([3, 4].map((phase) => stage(phase))).toEqual(["squeezing", "squeezing"]);
    expect([6, 7, 0, 1].map((phase) => stage(phase))).toEqual(["filling", "filling", "filling", "filling"]);
  });

  it("follows a squeeze that wraps past the end of the recording", () => {
    const late = [80, 60, 50, 55, 70, 90, 140, 120]; // fullest at 6, emptiest at 2
    expect([7, 0, 1].map((phase) => stage(phase, late))).toEqual(["squeezing", "squeezing", "squeezing"]);
    expect(stage(3, late)).toBe("filling");
  });

  it("takes the scan's measured moments over ties in the volumes", () => {
    const tied = [178.2, 172.8, 120.9, 150, 178.2]; // as full at 0 as at 4
    expect(extremes(tied)).toEqual({ full: 0, squeezed: 2 });
    expect(extremes(tied, { ed_phase: 4, es_phase: 2 })).toEqual({ full: 4, squeezed: 2 });
    expect(beatStage(0, 5, { full: 4, squeezed: 2 })).toBe("squeezing");
  });
});
