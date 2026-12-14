// The RTX showreel: about half a minute of what Omniverse RTX does with this heart, captioned in
// plain words, for a presenter to start with one button or a client to watch alone.

import { REDUCED_MOTION, setPlaying, setRotate, setRtx, setRtxCompare, setRtxGlass, setLight, setRtxSplit } from "../state/store";

export interface ReelStep {
  caption: string;
  seconds: number;
  enter: () => void;
  during?: (progress: number) => void; // 0..1 through the step
}

const TICK_MS = 50;
const SWEEP_DEGREES = 150;
const SPLIT_SWING = 0.38; // of the picture, either side of the middle

export const REEL: ReelStep[] = [
  {
    caption: "Real-time ray tracing: NVIDIA Omniverse traces the light bouncing around this heart, live, as it beats and turns.",
    seconds: 7,
    enter: () => {
      setRtx("live");
      setRtxGlass(false);
      setLight(0);
      setPlaying(true);
      setRotate(!REDUCED_MOTION);
    },
  },
  {
    caption: "Moving the light: the shadows, and the glow through thin tissue, are worked out from the light itself, not painted on.",
    seconds: 9,
    enter: () => setRotate(false),
    during: (progress) => setLight(Math.round(Math.sin(progress * 2 * Math.PI) * SWEEP_DEGREES)),
  },
  {
    caption: "Glass: the heart's wall turned to glass, with the blood inside in red and blue. Light bends as it passes through.",
    seconds: 8,
    enter: () => {
      setLight(0);
      setRtxGlass(true);
      setRotate(!REDUCED_MOTION);
    },
  },
  {
    caption: "Path tracing: every ray of light simulated, through a camera lens with depth of field. Watch the picture sharpen.",
    seconds: 7,
    enter: () => setRtx("cinematic"), // which also holds the view still
  },
  {
    caption: "Side by side: on the left, what your web browser can draw; on the right, the same moment, ray traced by NVIDIA Omniverse.",
    seconds: 8,
    enter: () => {
      setRtx("live");
      setRtxGlass(false);
      setRtxCompare(true); // which holds the heart still, so both show the same moment
    },
    during: (progress) => setRtxSplit(0.5 + SPLIT_SWING * Math.sin(progress * 2 * Math.PI)),
  },
  {
    caption: "Your turn: drag the picture to turn the heart, click a part to name it, move the light yourself, or press Film for a video to keep.",
    seconds: 5,
    enter: () => {
      setRtx("live");
      setRtxGlass(false);
      setRtxCompare(false);
      setRtxSplit(0.5);
    },
  },
];

/** Plays the steps, telling `show` which one is on (null at the end); stops when `signal` aborts. */
export async function playReel(steps: ReelStep[], show: (index: number | null) => void, signal: AbortSignal): Promise<void> {
  for (const [index, step] of steps.entries()) {
    if (signal.aborted) return;
    show(index);
    step.enter();
    const length = step.seconds * 1000;
    for (let elapsed = 0; elapsed < length; elapsed += TICK_MS) {
      step.during?.(elapsed / length);
      await new Promise((resolve) => setTimeout(resolve, TICK_MS));
      if (signal.aborted) return;
    }
    step.during?.(1);
  }
  show(null);
}
