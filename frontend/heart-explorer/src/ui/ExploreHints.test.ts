import { describe, expect, it } from "vitest";

import { useExplorer } from "../state/store";
import { HINTS } from "./ExploreHints";

describe("explore hints", () => {
  it("each button does what its hint suggests", () => {
    for (const hint of HINTS) {
      // The 3D scan downloads the CT.
      if (!hint.action || hint.action.label === "Show the scan") continue;
      expect(hint.action.done(useExplorer.getState())).toBe(false);
      hint.action.run();
      expect(hint.action.done(useExplorer.getState())).toBe(true);
    }
  });
});
