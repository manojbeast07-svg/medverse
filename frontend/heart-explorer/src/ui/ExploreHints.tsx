import { useEffect, useState } from "react";

import {
  isBeating,
  openScan,
  setBpm,
  setCondition,
  setCut,
  setExplode,
  setFlow,
  setLight,
  setOxygen,
  setRide,
  setMode,
  setWhatIf,
  showScan3d,
  useExplorer,
  type ExplorerState,
} from "../state/store";
import { CloseIcon } from "./icons";

interface Hint {
  text: string;
  action?: { label: string; run: () => void; done: (state: ExplorerState) => boolean };
  beat?: boolean; // only for scans that cover a heartbeat
}

// Things to try, for someone exploring on their own; each hint's button does it for them.
export const HINTS: Hint[] = [
  { text: "Pull the heart apart to see how the pieces fit.", action: { label: "Take it apart", run: () => setExplode(0.8, true), done: (s) => s.explode.value > 0.1 } },
  { text: "Cut away the side facing you to look inside.", action: { label: "Look inside", run: () => setCut(0.6, true), done: (s) => s.cut.value > 0.1 } },
  {
    text: "Swing the light behind the heart and watch it glow through the thin tissue.",
    action: { label: "Light from behind", run: () => setLight(165), done: (s) => Math.abs(s.light) >= 120 },
  },
  { text: "Watch how blood travels through the heart.", action: { label: "Show blood flow", run: () => setFlow(true), done: (s) => s.flow } },
  {
    text: "Which blood carries oxygen? See it colored: red is oxygen-rich, blue oxygen-poor.",
    action: { label: "Show oxygen", run: () => setOxygen("teaching"), done: (s) => s.oxygen !== null },
  },
  { text: "Ride along with one blood cell on its trip through the heart and lungs.", action: { label: "Ride along", run: () => setRide(true), done: (s) => s.ride } },
  { text: "See the patient's real scan in 3D.", action: { label: "Show the scan", run: () => void showScan3d(true), done: (s) => s.scan3d } },
  { text: "Speed the heart up, as during exercise.", action: { label: "Go to 120 bpm", run: () => setBpm(120), done: (s) => s.bpm >= 110 }, beat: true },
  {
    text: "See how this heart would beat if it were weak, racing or irregular.",
    action: { label: "What if?", run: () => setWhatIf(true), done: (s) => s.whatIf || s.condition !== "scanned" },
    beat: true,
  },
  {
    text: "Be this heart's pacemaker: it beats only when you tap.",
    action: {
      label: "Be the pacemaker",
      run: () => {
        setWhatIf(true);
        setCondition("paced");
      },
      done: (s) => s.condition === "paced",
    },
    beat: true,
  },
  {
    text: "This heart has stopped. Can you save it with CPR and a shock?",
    action: {
      label: "Save the heart",
      run: () => {
        setWhatIf(true);
        setCondition("arrest");
      },
      done: (s) => s.condition === "arrest" || s.shocks > 0,
    },
    beat: true,
  },
  { text: "Drag along the heartbeat line in the controls to stop the heart at any moment.", beat: true },
  { text: "Click anywhere on a CT slice to see what the AI found there.", action: { label: "Open the CT slices", run: () => void openScan(), done: (s) => s.scan.open } },
  { text: "Can you put a scattered heart back together?", action: { label: "Play the puzzle", run: () => setMode("build"), done: (s) => s.mode === "build" } },
  { text: "Click any part of the heart to learn what it does." },
];
const ROTATE_MS = 10_000;

/** "Try this": one suggestion at a time while exploring, skipping what is already on. */
export function ExploreHints() {
  const showing = useExplorer((state) => state.mode === "explore" && !state.selected && !state.scan.open && !state.whatIf && !state.ride && !state.oxygen);
  // One "1" or "0" per hint: a string, so this re-renders only when a hint gets done or undone.
  // Heartbeat hints count as done for scans of one moment, which have no beat.
  const done = useExplorer((state) =>
    HINTS.map((hint) => ((hint.beat && !isBeating(state.manifest)) || hint.action?.done(state) ? "1" : "0")).join(""),
  );
  const [turn, setTurn] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const open = HINTS.flatMap((hint, i) => (done[i] === "0" ? [hint] : []));
  const current = open[turn % open.length];

  useEffect(() => {
    if (!showing || dismissed) return;
    const timer = setInterval(() => setTurn((value) => value + 1), ROTATE_MS);
    return () => clearInterval(timer);
  }, [showing, dismissed]);

  if (!showing || dismissed || !current) return null;
  return (
    <aside className="hint panel" id="hint" aria-live="polite">
      <button className="close" aria-label="Hide tips" onClick={() => setDismissed(true)}>
        <CloseIcon />
      </button>
      <p className="eyebrow">Try this</p>
      <p className="hint-text">{current.text}</p>
      <div className="story-nav">
        {current.action && (
          <button className="button primary" id="hint-action" onClick={current.action.run}>
            {current.action.label}
          </button>
        )}
        <button className="button" id="hint-next" onClick={() => setTurn((value) => value + 1)}>
          Another idea
        </button>
      </div>
    </aside>
  );
}
