import { describe, expect, it } from "vitest";

import { ALL_CONDITIONS, CONDITIONS } from "../data/content";
import { litersPerMinute, squeezedFunction, squeezedVolumes, squeezeOf } from "./conditions";

const pump = { edv_ml: 178.2, esv_ml: 120.9, stroke_volume_ml: 57.3, ejection_fraction_percent: 32.1, ed_phase: 19, es_phase: 7 };

describe("heart conditions", () => {
  it("keep a weak pump nearly full", () => {
    expect(squeezedVolumes([100, 60, 80], 0, 0.5)).toEqual([100, 80, 90]);
    expect(squeezedVolumes([100, 60, 80], 0, 1)).toEqual([100, 60, 80]);
  });

  it("pump less with a weaker squeeze", () => {
    const weak = squeezedFunction(pump, squeezeOf("weak", "left_ventricle"));
    expect(weak.stroke_volume_ml).toBeCloseTo(57.3 * 0.4);
    expect(weak.ejection_fraction_percent).toBeCloseTo(32.1 * 0.4);
    expect(weak.edv_ml - weak.esv_ml).toBeCloseTo(weak.stroke_volume_ml);
    expect(squeezedFunction(pump, squeezeOf("racing", "left_ventricle"))).toBe(pump);
    expect(litersPerMinute(57.3, 60)).toBeCloseTo(3.4, 1);
  });

  it("each have plain words and a heart rate a person can have", () => {
    for (const key of ALL_CONDITIONS) {
      const spec = CONDITIONS[key];
      expect(spec.label.length).toBeLessThan(14);
      expect(spec.text.length).toBeGreaterThan(40);
      expect(spec.bpm).toBeGreaterThanOrEqual(30);
      expect(spec.bpm).toBeLessThanOrEqual(150);
      for (const amount of Object.values(spec.squeeze)) expect(amount).toBeGreaterThan(0);
    }
  });
});
