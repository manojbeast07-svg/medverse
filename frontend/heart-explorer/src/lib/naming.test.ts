import { describe, expect, it } from "vitest";

import { cuesOf, pacedWords } from "./naming";

describe("naming the parts as they are said", () => {
  it("finds each part's name, the longest first, at the moment it starts", () => {
    const words: [string, number][] = [["It", 0.3], ["pours", 0.4], ["into", 0.8], ["the", 1], ["right", 1.1], ["atrium,", 1.4], ["then", 2.2], ["the", 2.4], ["inferior", 2.5], ["vena", 2.9], ["cava.", 3.1]];
    expect(cuesOf(words)).toEqual([
      { keys: ["right_atrium"], at: 1.1 },
      { keys: ["inferior_vena_cava"], at: 2.5 },
    ]);
  });

  it("names the whole heart only on its own", () => {
    const keys = (text: string) => cuesOf(pacedWords(text)).flatMap((cue) => cue.keys);
    expect(keys("This is a real person's heart, rebuilt in 3D.")).toEqual(["heart_surface"]);
    expect(keys("The tall spike on the heart monitor.")).toEqual([]);
    expect(keys("If a clot blocks one, that is a heart attack.")).toEqual([]);
    expect(keys("It is the heart's strongest room, its muscle wall thick.")).toEqual(["myocardium"]);
  });

  it("takes a line's own words for parts too, and spaces lines without a recording at reading pace", () => {
    const cues = cuesOf(pacedWords("Two on top collect the blood, and two below pump it out."), { top: ["left_atrium", "right_atrium"], below: ["left_ventricle", "right_ventricle"] });
    expect(cues.map((cue) => cue.keys)).toEqual([["left_atrium", "right_atrium"], ["left_ventricle", "right_ventricle"]]);
    expect(cues[1].at).toBeCloseTo(8 / 2.6); // "below" is the ninth word
  });
});
