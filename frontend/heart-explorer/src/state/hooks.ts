import { useEffect } from "react";

import { toggleFullscreen } from "../ui/fullscreen";
import { openPatient, startExplorer } from "./session";
import {
  closeScan,
  goToStep,
  isBeating,
  nextStep,
  openScan,
  pick,
  push,
  resetView,
  rhythmOf,
  setAutoplay,
  setFlow,
  setLook,
  setMode,
  setMonitorOpen,
  setNames,
  setOutline,
  setPen,
  setPlaying,
  setWhatIf,
  showScan3d,
  stepMoment,
  tapBeat,
  toggleKeys,
  useExplorer,
} from "./store";

declare global {
  interface Window {
    // A handle for scripted demos and automated checks.
    heartExplorer?: {
      getState: typeof useExplorer.getState;
      setMode: typeof setMode;
      handlePick: typeof pick;
      openPatient: typeof openPatient;
    };
  }
}

let started = false;

/** Open the page's first patient, and follow a #tour, #explore or #quiz link. */
export function useBootstrap() {
  useEffect(() => {
    if (started) return; // React runs effects twice in development
    started = true;
    window.heartExplorer = { getState: useExplorer.getState, setMode, handlePick: pick, openPatient };
    void startExplorer();
  }, []);
}

// Views that would hide or rearrange the puzzle's pieces while it is being played.
const NOT_IN_PUZZLE = new Set(["n", "c", "b", "v", "o"]);

/**
 * Presenter shortcuts: arrows step the tour (or the heartbeat while exploring), Space pauses,
 * single letters toggle views, and D picks up the pen.
 */
export function useKeyboard() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, select, textarea") || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " " && target?.closest("button")) return; // the button handles its own Space
      const state = useExplorer.getState();
      const key = event.key.toLowerCase();
      if (key === "d" || (key === "escape" && state.pen)) {
        setPen(key === "d" ? !state.pen : false);
        event.preventDefault();
        return;
      }
      if (key === "escape" && state.keysOpen) {
        toggleKeys();
        return;
      }
      if (!state.model || state.mode === "welcome") return;
      const puzzle = state.mode === "build" && state.build.time === null;
      if (puzzle && (NOT_IN_PUZZLE.has(key) || key === " ")) return;
      if ((key === "arrowright" || key === "pagedown") && state.mode === "tour") nextStep();
      else if ((key === "arrowleft" || key === "pageup") && state.mode === "tour") goToStep(state.step - 1);
      else if ((key === "arrowright" || key === "arrowleft") && state.mode === "explore" && isBeating(state.manifest)) {
        stepMoment(key === "arrowright" ? 1 : -1);
      } else if (key === " ") setPlaying(!state.playing);
      else if (key === "l") setLook(state.look === "real" ? "color" : "real");
      else if (key === "n") setNames(!state.names);
      else if (key === "c") void (state.scan.open ? closeScan() : openScan());
      else if (key === "p" && state.mode === "tour") setAutoplay(!state.autoplay);
      else if (key === "b") setFlow(!state.flow);
      else if (key === "o" && isBeating(state.manifest)) setOutline(!state.outline);
      else if (key === "v") void showScan3d(!state.scan3d);
      else if (key === "m" && isBeating(state.manifest)) setMonitorOpen(!state.monitorOpen);
      else if (key === "w" && state.mode === "explore" && isBeating(state.manifest)) setWhatIf(!state.whatIf);
      else if (key === "t" && rhythmOf(state) === "paced") tapBeat();
      else if (key === "t" && rhythmOf(state) === "quivering") push();
      else if (key === "r") resetView();
      else if (key === "f") toggleFullscreen();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
