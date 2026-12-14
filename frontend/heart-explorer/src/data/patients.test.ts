import { afterEach, describe, expect, it, vi } from "vitest";

import { loadPatients } from "./loader";

afterEach(() => vi.unstubAllGlobals());

describe("loadPatients", () => {
  it("lists the patients from data/patients.json", async () => {
    const patients = [
      { id: "beating", title: "4D cardiac CT", description: "", phases: 21, base: "data/" },
      { id: "still", title: "Cardiac CTA", description: "", phases: 1, base: "data/patients/still/" },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ patients }))));
    expect(await loadPatients()).toEqual(patients);
  });

  it("falls back to the one presentation in data/ when there is no list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not found", { status: 404 })));
    expect(await loadPatients()).toEqual([{ id: "data", title: "", description: "", phases: 0, base: "data/" }]);
  });
});
