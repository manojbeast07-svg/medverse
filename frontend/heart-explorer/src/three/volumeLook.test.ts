import { describe, expect, it } from "vitest";

import { ALL_LAYERS } from "../data/content";
import { denseLimit, densityAt, labelShown } from "./volumeLook";

const opacity = (hu: number) => densityAt(hu)[3];

describe("the 3D scan's look", () => {
  it("makes air and lung invisible, soft tissue faint, and blood and bone solid", () => {
    expect(opacity(-1000)).toBe(0);
    expect(opacity(-700)).toBe(0);
    expect(opacity(40)).toBeLessThan(0.005);
    expect(opacity(400)).toBeGreaterThan(opacity(40) * 10);
    expect(opacity(1200)).toBeGreaterThan(opacity(400));
  });

  it("keeps air-filled structures clear and follows the organ buttons", () => {
    expect(labelShown("lungs", "Lungs", ALL_LAYERS)).toBe(false);
    expect(labelShown("ribs", "Skeleton", ALL_LAYERS)).toBe(true);
    expect(labelShown("ribs", "Skeleton", ["Heart", "Vessels"])).toBe(false);
    expect(labelShown("left_ventricle", "Heart", ["Heart"])).toBe(true);
  });

  it("hides unlabelled bone only when Bones is off", () => {
    expect(denseLimit(-1000, 10, ALL_LAYERS)).toBeGreaterThan(1);
    expect(denseLimit(-1000, 10, ["Heart"])).toBeCloseTo(170 / 255);
  });
});
