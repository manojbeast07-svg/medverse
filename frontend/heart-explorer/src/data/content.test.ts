import { describe, expect, it } from "vitest";

import { analogy, CONDITIONS, OPERATIONS, oxygenOf, tissueWord } from "./content";

describe("analogy", () => {
  it.each([
    [7, "1 teaspoon"],
    [12, "2 teaspoons"],
    [35, "2 tablespoons"],
    [121, "½ of a cup"],
    [178, "¾ of a cup"],
    [300, "1 ¼ cups"],
    [2228, "2.2 liters"],
  ])("puts %i mL as %s", (ml, words) => {
    expect(analogy(ml)).toBe(words);
  });
});

describe("tissueWord", () => {
  it("names what the scan shows at a point", () => {
    expect(tissueWord(-850, "lungs")).toBe("air");
    expect(tissueWord(40, "myocardium")).toBe("muscle or other soft tissue");
    expect(tissueWord(350, "left_ventricle")).toBe("blood made bright by contrast dye");
  });

  it("tells bright bone from bright blood by the AI's outline", () => {
    expect(tissueWord(350, "spine")).toBe("bone");
    expect(tissueWord(1200, null)).toBe("bone or calcium");
  });
});

describe("oxygen in the blood", () => {
  it("is rich on the left side and in the aorta, poor on the right side and in the pulmonary artery", () => {
    expect(["left_atrium", "left_ventricle", "aorta"].map(oxygenOf)).toEqual(["rich", "rich", "rich"]);
    expect(["inferior_vena_cava", "right_atrium", "right_ventricle", "pulmonary_artery"].map(oxygenOf)).toEqual(["poor", "poor", "poor", "poor"]);
    expect(oxygenOf("myocardium")).toBeNull();
  });
});

describe("the operations", () => {
  it("each start from one of What if?'s problems, and each tells what the disease does in the body", () => {
    for (const operation of Object.values(OPERATIONS)) {
      expect(CONDITIONS[operation.condition]).toBeDefined();
      expect(operation.steps.length).toBeGreaterThanOrEqual(3);
    }
    for (const operation of Object.values(OPERATIONS)) expect(operation.body.map((lesson) => lesson.title)).toContain("What happens in the body");
  });
});
