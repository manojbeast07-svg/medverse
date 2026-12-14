import { describe, expect, it } from "vitest";

import { formatLength } from "./Ruler";

describe("the ruler's label", () => {
  it("gives millimetres, as the scan measures, and centimetres, as most people picture", () => {
    expect(formatLength(34.24)).toBe("34.2 mm · 3.4 cm");
  });
});
