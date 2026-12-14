import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useExplorer } from "../state/store";
import { playReel, REEL } from "./reel";

const startOf = (index: number) => REEL.slice(0, index).reduce((total, step) => total + step.seconds * 1000, 0);

describe("the RTX showreel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useExplorer.setState({ rtx: "live", rtxGlass: false, light: 0, playing: false, rotate: false, rtxCompare: false, rtxSplit: 0.5, rtxResume: false });
  });
  afterEach(() => vi.useRealTimers());

  it("beats and spins, sweeps the light, shows glass, path-traces, compares, then hands back the live view", async () => {
    const shown: (number | null)[] = [];
    const done = playReel(REEL, (index) => shown.push(index), new AbortController().signal);

    expect(useExplorer.getState()).toMatchObject({ rtx: "live", playing: true });
    await vi.advanceTimersByTimeAsync(startOf(1) + REEL[1].seconds * 250); // a quarter through the sweep
    expect(Math.abs(useExplorer.getState().light)).toBeGreaterThan(100);
    await vi.advanceTimersByTimeAsync(startOf(2) - startOf(1) - REEL[1].seconds * 250 + 100);
    expect(useExplorer.getState()).toMatchObject({ rtxGlass: true, light: 0 });
    await vi.advanceTimersByTimeAsync(startOf(3) - startOf(2));
    expect(useExplorer.getState()).toMatchObject({ rtx: "cinematic", rotate: false });
    await vi.advanceTimersByTimeAsync(startOf(4) - startOf(3) + REEL[4].seconds * 250); // a quarter through comparing
    expect(useExplorer.getState()).toMatchObject({ rtx: "live", rtxCompare: true, playing: false });
    expect(useExplorer.getState().rtxSplit).toBeGreaterThan(0.8);
    await vi.runAllTimersAsync();
    await done;

    expect(useExplorer.getState()).toMatchObject({ rtx: "live", rtxGlass: false, rtxCompare: false, rtxSplit: 0.5, playing: true });
    expect(shown).toEqual([...REEL.keys(), null]);
  });

  it("stops where it is when the viewer takes over", async () => {
    const stop = new AbortController();
    const shown: (number | null)[] = [];
    const done = playReel(REEL, (index) => shown.push(index), stop.signal);
    await vi.advanceTimersByTimeAsync(startOf(2) + 100);
    stop.abort();
    await vi.runAllTimersAsync();
    await done;

    expect(shown).toEqual([0, 1, 2]);
    expect(useExplorer.getState().rtxGlass).toBe(true); // left as it was, for the viewer to carry on from
  });
});
