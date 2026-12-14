import { create } from "zustand";

import {
  ALL_LAYERS,
  analogy,
  CONDITIONS,
  INFO,
  OXYGEN_POOR_PARTS,
  OXYGEN_RICH_PARTS,
  OPERATIONS,
  oxygenOf,
  plainName,
  QUIZ,
  RIDE_STOPS,
  type Condition,
  type Layer,
  type Look,
  type OperationId,
  type OxygenColors,
} from "../data/content";
import { loadCt, type CtVolume } from "../data/loader";
import { cuesOf, pacedWords, type LineNames } from "../lib/naming";
import { afterReading, cancelReading } from "../lib/pace";
import type { Manifest, Patient } from "../data/types";
import type { AnatomyModel } from "../three/anatomy";

export type Mode = "welcome" | "tour" | "explore" | "quiz" | "build" | "operate";
export type SliceView = "axial" | "coronal" | "sagittal";
export type ViewName = "front" | "angled" | "wide" | "build";
export type Tone = "" | "good" | "bad";
// 3 ultra: supersampled, with fine soft shadows, on strong graphics cards; 2 full; 1 without
// shadows; 0 also at lower resolution. The page steps down by itself if frames come too slowly.
export type Quality = 3 | 2 | 1 | 0;
// The Omniverse app following the page: live real-time ray tracing, or a path-traced still.
export type RtxMode = "off" | "live" | "cinematic";

/** A value the 3D view moves to, gradually when `animate` is set. */
export interface Animated {
  value: number;
  animate: boolean;
}

export type CameraRequest = { seq: number; animate: boolean } & (
  | { kind: "view"; name: ViewName }
  | { kind: "frame"; key: string }
  | { kind: "shot"; keys: string[]; from?: ShotAngle } // the parts from the side they face (or `from`), filling the view
);

/**
 * Where a shot looks from, as a cath lab names its views: degrees round to the patient's left
 * (LAO, positive) or right (RAO, negative) of straight in front, and above (cranial, positive).
 */
export type ShotAngle = [round: number, above: number];

export interface QuizState {
  index: number;
  score: number;
  tries: number;
  answered: boolean;
  feedback: string;
  tone: Tone;
}

/** The "rebuild the heart" puzzle: its pieces start scattered and are dragged back into place. */
/** "Operate": an operation under way, step by step. */
export interface OperationState {
  id: OperationId | null; // null while choosing one
  step: number; // the step being done; the number of steps once all are done
  progress: number; // of an instrument pushed in, 0 to 1
  pressure: number; // in the balloon, atmospheres
  burned: number[][]; // each ring's spots scarred so far
  holding: boolean; // the viewer is holding the button down
  learning: boolean; // first, what the disease does in the body; the operation starts after
  lesson: number; // the part of the disease's story being told
  dyeAt: number | null; // when X-ray dye was last injected
  paced: boolean; // the pacemaker is on
  waiting: boolean; // a step is done: the card says so, then the next follows
  feedback: string;
  tone: Tone;
  startedAt: number;
  doneAt: number | null;
  best: number | null; // the fastest this operation was done before, ms
  record: boolean; // this time beat it
}

export interface BuildState {
  round: number; // bumped to scatter the pieces again
  pieces: string[];
  placed: string[];
  helped: number; // pieces put in place by "Help me"
  started: number | null; // when the first piece was picked up (performance.now)
  time: number | null; // milliseconds taken, once every piece is in place
  best: number | null; // the fastest round without help, on this device
  record: boolean; // this round set the best time
  near: string | null; // the piece being held, while it is close enough to snap in
  feedback: string;
  tone: Tone;
}

export interface ExplorerState {
  patients: Patient[];
  patient: Patient | null; // the one on screen, or loading
  switching: boolean; // another patient is loading in place of the one on screen
  manifest: Manifest | null;
  model: AnatomyModel | null;
  load: { progress: number; text: string; failed: boolean };
  mode: Mode;
  step: number;
  look: Look;
  layers: Layer[];
  names: boolean;
  labelKeys: string[] | null; // names shown by a tour step
  focus: string[] | null; // parts kept solid while the rest fade
  cut: Animated;
  explode: Animated;
  playing: boolean;
  bpm: number;
  phase: number;
  rotate: boolean;
  flow: boolean; // the blood-flow animation
  autoplay: boolean; // the tour moves on by itself
  tourLine: number; // the line of the tour's step on screen
  named: { key: string; seq: number } | null; // the part the caption named last, its tag popping up
  scan3d: boolean; // the CT itself in 3D, in place of the AI's model
  selected: string | null;
  hovered: string | null;
  flash: { key: string; color: string; until: number } | null;
  showPump: number; // bumped to bring the pumping-strength gauge into view
  camera: CameraRequest | null;
  ct: CtVolume | null;
  ctError: string | null;
  scan: {
    open: boolean;
    view: SliceView;
    index: Record<SliceView, number>;
    placed: boolean;
    sweep: number;
    point: [number, number, number] | null; // a voxel picked on a slice, shown in every view and in 3D
  };
  quiz: QuizState;
  build: BuildState;
  operation: OperationState;
  xray: boolean; // the operation seen as on the cath lab's X-ray screen
  buildSpace: number; // screen pixels the puzzle's card takes at the bottom, once it shows
  pen: boolean; // the presenter draws on the screen
  outline: boolean; // a glowing outline of the heart at its fullest, around the beating model
  recording: boolean; // a clip of the 3D view is being recorded
  spotlight: "monitor" | null; // a part of the page a tour step points at
  rtx: RtxMode; // the Omniverse RTX view beside the page's own
  light: number; // degrees the key light swings round, from where it stands in the studio: the page's, and the RTX scene's around the body
  rtxGlass: boolean; // the RTX scene's heart wall as glass, around the blood in its teaching colors
  rtxSize: [number, number] | null; // device pixels the RTX view shows its frames in: the app renders at that size
  rtxSince: number; // the first view sent since the RTX view opened: older frames are of an earlier view
  rtxFilm: number; // the film of the RTX view the page waits for the app to make (an id), 0 for none
  rtxCompare: boolean; // the page's own rendering over the RTX picture, up to a divider
  rtxSplit: number; // where the divider stands, 0..1 across the RTX picture
  rtxResume: boolean; // the beat was playing when Compare held it
  rtxFocus: number | null; // millimetres from the RTX camera to what a path-traced still is focused on; null: the view's target
  measuring: boolean; // clicks on the anatomy place the ruler's ends
  ruler: [number, number, number][]; // the ruler's ends so far, in scene millimetres
  condition: Condition; // "What if?": the beat as scanned, or as it would be with a common problem
  whatIf: boolean; // the panel for picking one is open
  rate: number | null; // beats a minute, from the last two, while the rhythm is irregular or paced
  taps: number; // beats asked for by tapping, while the viewer is the pacemaker
  pushes: number[]; // when the viewer's last chest compressions came (performance.now), in a cardiac arrest
  pushCount: number; // chest compressions since the arrest began
  charging: boolean; // the defibrillator is charging
  shocks: number; // shocks delivered, to flash the screen and the monitor
  breathing: boolean; // the lungs fill and empty, and the heart rides with the diaphragm (an illustration)
  monitorOpen: boolean; // the heart monitor shown whole, as a bedside monitor
  oxygen: OxygenColors | null; // which blood carries oxygen, in teaching or true colors; null not shown
  attackAt: number | null; // when a heart attack began (performance.now): the starved patch grows with time
  reopening: boolean; // a balloon is opening the blocked artery
  reopenedAfter: number | null; // seconds it took to open it, the last time
  ride: boolean; // the camera rides along with one blood cell
  rideStop: number; // the stretch of its loop it is on (RIDE_STOPS), -1 before it is known
  rtxAvailable: boolean; // served by the MedVerse backend, which relays to the Omniverse app
  toast: { text: string; seq: number } | null;
  quality: Quality;
  keysOpen: boolean;
}

export const REDUCED_MOTION =
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const NEW_QUIZ: QuizState = { index: 0, score: 0, tries: 0, answered: false, feedback: "", tone: "" };
const NEW_OPERATION: OperationState = {
  id: null,
  step: 0,
  progress: 0,
  pressure: 0,
  burned: [[], []],
  holding: false,
  learning: false,
  lesson: 0,
  dyeAt: null,
  paced: false,
  waiting: false,
  feedback: "",
  tone: "",
  startedAt: 0,
  doneAt: null,
  best: null,
  record: false,
};
const NEW_BUILD: BuildState = {
  round: 0,
  pieces: [],
  placed: [],
  helped: 0,
  started: null,
  time: null,
  best: null,
  record: false,
  near: null,
  feedback: "",
  tone: "",
};

export const SCAN_START: ExplorerState["scan"] = {
  open: false,
  view: "axial",
  index: { axial: 0, coronal: 0, sagittal: 0 },
  placed: false,
  sweep: 0,
  point: null,
};

export const useExplorer = create<ExplorerState>()(() => ({
  patients: [],
  patient: null,
  switching: false,
  manifest: null,
  model: null,
  load: { progress: 0, text: "Loading the 3D heart...", failed: false },
  mode: "welcome",
  step: 0,
  look: "real",
  layers: ALL_LAYERS,
  names: false,
  labelKeys: null,
  focus: null,
  cut: { value: 0, animate: false },
  explode: { value: 0, animate: false },
  playing: true,
  bpm: 60,
  phase: 0,
  rotate: true,
  flow: false,
  autoplay: false,
  tourLine: 0,
  named: null,
  scan3d: false,
  selected: null,
  hovered: null,
  flash: null,
  showPump: 0,
  camera: null,
  ct: null,
  ctError: null,
  scan: SCAN_START,
  quiz: NEW_QUIZ,
  build: NEW_BUILD,
  operation: NEW_OPERATION,
  xray: false,
  buildSpace: 0,
  pen: false,
  outline: false,
  recording: false,
  spotlight: null,
  rtx: "off",
  light: 0,
  rtxGlass: false,
  rtxSize: null,
  rtxSince: 0,
  rtxFilm: 0,
  rtxCompare: false,
  rtxSplit: 0.5,
  rtxResume: false,
  rtxFocus: null,
  measuring: false,
  ruler: [],
  condition: "scanned",
  whatIf: false,
  rate: null,
  taps: 0,
  pushes: [],
  pushCount: 0,
  charging: false,
  shocks: 0,
  breathing: false,
  monitorOpen: false,
  oxygen: null,
  attackAt: null,
  reopening: false,
  reopenedAfter: null,
  ride: false,
  rideStop: -1,
  rtxAvailable: false,
  toast: null,
  quality: 2,
  keysOpen: false,
}));

const set = useExplorer.setState;
const get = useExplorer.getState;
let seq = 0;

// View settings

/** The realistic look puts the oxygen colors away. */
export const setLook = (look: Look) => set(get().oxygen && look === "real" ? { look, oxygen: null, focus: null, labelKeys: null } : { look });
export const setLayers = (layers: Layer[]) => set({ layers });
export const toggleLayer = (layer: Layer) =>
  set(({ layers }) => ({ layers: layers.includes(layer) ? layers.filter((l) => l !== layer) : [...layers, layer] }));
export const setNames = (names: boolean) => set({ names });
export const setLabelKeys = (labelKeys: string[] | null) => set({ labelKeys });
export const setFocus = (focus: string[] | null) => set({ focus });
export const setCut = (value: number, animate = false) => set({ cut: { value, animate } });
export const setExplode = (value: number, animate = false) => set({ explode: { value, animate } });
export const setPlaying = (playing: boolean) => set({ playing });
export const setBpm = (bpm: number) => set({ bpm });
export const setRotate = (rotate: boolean) => set({ rotate });
export const setFlow = (flow: boolean) => set(flow ? { flow } : { flow, ride: false });
export const setAutoplay = (autoplay: boolean) => set({ autoplay });
export const setPen = (pen: boolean) => set({ pen });
export const setOutline = (outline: boolean) => set({ outline });
export const setBreathing = (breathing: boolean) => set({ breathing });
export const setMonitorOpen = (monitorOpen: boolean) => set({ monitorOpen });

/**
 * Show which blood carries oxygen: the parts with oxygen-rich blood in red and those with
 * oxygen-poor blood in blue (or in their true dark and bright reds), named so, the rest faded and
 * the blood flowing; or stop, back to the realistic look.
 */
export function setOxygen(oxygen: OxygenColors | null) {
  if (!oxygen) {
    if (get().oxygen) set({ oxygen: null, look: "real", focus: null, labelKeys: null });
    return;
  }
  const blood = [...OXYGEN_POOR_PARTS, ...OXYGEN_RICH_PARTS];
  setRide(false);
  set({ oxygen, look: "color", focus: blood, labelKeys: blood, flow: true, scan3d: false, selected: null, whatIf: false });
}
export const setRecording = (recording: boolean) => set({ recording });
/** A path-traced still holds the view while it gathers light: the idle spin stops for it. */
export const setRtx = (rtx: RtxMode) => set(rtx === "cinematic" ? { rtx, rotate: false } : { rtx, rtxFocus: null });
export const setRtxSince = (rtxSince: number) => set({ rtxSince });
export const setRtxFilm = (rtxFilm: number) => set({ rtxFilm });
/** Comparing holds the heart and the idle spin still, so both renderings show the same moment. */
export const setRtxCompare = (on: boolean) =>
  set(({ playing, rtxResume }) =>
    on ? { rtxCompare: true, rtxResume: playing, playing: false, rotate: false } : { rtxCompare: false, rtxResume: false, playing: playing || rtxResume },
  );
export const setRtxSplit = (rtxSplit: number) => set({ rtxSplit: Math.min(1, Math.max(0, rtxSplit)) });
export const setRtxFocus = (rtxFocus: number | null) => set({ rtxFocus });
export const setMeasuring = (measuring: boolean) => set({ measuring, ruler: [] });
/** A ruler's next end; a third click starts a new ruler there. */
export const addRulerPoint = (point: [number, number, number]) =>
  set(({ ruler }) => ({ ruler: ruler.length >= 2 ? [point] : [...ruler, point] }));
/** Beat as with a heart condition, at its typical rate, or as scanned again. */
export const setCondition = (condition: Condition) =>
  set(({ attackAt }) => ({
    condition,
    bpm: CONDITIONS[condition].bpm,
    rate: null,
    playing: true,
    pushes: [],
    pushCount: 0,
    charging: false,
    reopening: false,
    attackAt: CONDITIONS[condition].infarct ? (attackAt ?? performance.now()) : null,
    reopenedAfter: null,
  }));
export const setWhatIf = (whatIf: boolean) => set({ whatIf });
/**
 * Ride along with a blood cell, the camera following it round the loop with the heart cut open and
 * the bones and airway out of its way; or stop, which leaves the view where the ride got to.
 */
export function setRide(ride: boolean) {
  if (!ride) {
    if (get().ride) set({ ride: false, rideStop: -1, labelKeys: null });
    return;
  }
  set({ ride: true, rideStop: -1, flow: true, scan3d: false, rotate: false, selected: null, whatIf: false, focus: null, layers: ["Heart", "Vessels", "Lungs"] });
  setCut(0.55, true);
  setExplode(0, true);
}
/** The ridden cell reached another stretch of its loop: its part's name shows. */
export const setRideStop = (rideStop: number) => set({ rideStop, labelKeys: [RIDE_STOPS[rideStop].part] });
/** The heart's rhythm now: steady, irregular, or paced by the viewer. */
export const rhythmOf = (state: ExplorerState) => CONDITIONS[state.condition].rhythm ?? "steady";
/** A tap that sets off a beat, while the viewer is the pacemaker. */
export const tapBeat = () => set(({ taps }) => ({ taps: taps + 1, playing: true }));

const PUSHES_KEPT = 6;
const CHARGE_MS = 1400;

/** A chest compression, in a cardiac arrest: it squashes the heart and pushes blood on. */
export const push = () =>
  set(({ pushes, pushCount }) => ({ pushes: [...pushes.slice(1 - PUSHES_KEPT), performance.now()], pushCount: pushCount + 1, playing: true }));

/** Chest compressions a minute, from the last few; null until there are two, or after a pause. */
export function pushRate(pushes: number[], now = performance.now()): number | null {
  if (pushes.length < 2 || now - pushes[pushes.length - 1] > 2500) return null;
  return Math.round((60_000 * (pushes.length - 1)) / (pushes[pushes.length - 1] - pushes[0]));
}

const REOPEN_MS = 1600;

/** Open the blocked artery (a balloon, then a stent): blood reaches the starved muscle again, and it recovers. */
export function openArtery() {
  const { condition, reopening, attackAt } = get();
  if (reopening || !CONDITIONS[condition].infarct) return;
  set({ reopening: true });
  setTimeout(() => {
    if (!get().reopening) return;
    const seconds = attackAt === null ? 0 : (performance.now() - attackAt) / 1000;
    setCondition("scanned");
    set({ reopenedAfter: seconds });
    showToast("Blood flows again: the starved muscle recovers");
  }, REOPEN_MS);
}

/** Charge the defibrillator, then shock: the chaos stops and the heart beats as scanned again. */
export function shock() {
  if (get().charging || rhythmOf(get()) !== "quivering") return;
  set({ charging: true });
  setTimeout(() => {
    if (!get().charging || rhythmOf(get()) !== "quivering") return;
    setCondition("scanned");
    set(({ shocks }) => ({ shocks: shocks + 1 }));
    showToast("Shock delivered: the heart's rhythm is back to normal");
  }, CHARGE_MS);
}
export const setLight = (light: number) => set({ light });
export const setRtxGlass = (rtxGlass: boolean) => set({ rtxGlass });
export const setXray = (xray: boolean) => set({ xray });
export const setRtxSize = (rtxSize: [number, number] | null) => set({ rtxSize });
export const setBuildSpace = (buildSpace: number) => set({ buildSpace });

/** Stop the heartbeat at one of its moments, to look at it; counts wrap around the beat. */
export function showMoment(phase: number) {
  const phases = get().manifest?.phases ?? 1;
  set({ playing: false, phase: ((Math.round(phase) % phases) + phases) % phases });
}

export const stepMoment = (delta: number) => showMoment(get().phase + delta);

/** Whether the scan covers a whole heartbeat (a 4D scan), rather than one moment. */
export const isBeating = (manifest: Manifest | null) => Boolean(manifest && manifest.phases > 1);

export const requestView = (name: ViewName, animate = true) => set({ camera: { kind: "view", name, animate, seq: ++seq } });
export const requestFrame = (key: string) => set({ camera: { kind: "frame", key, animate: true, seq: ++seq } });
export const requestShot = (keys: string[], from?: ShotAngle) => set({ camera: { kind: "shot", keys, from, animate: true, seq: ++seq } });
export const showToast = (text: string) => set({ toast: { text, seq: ++seq } });
export const toggleKeys = () => set(({ keysOpen }) => ({ keysOpen: !keysOpen }));
export const setQuality = (quality: Quality) => set({ quality });

/** The quality to start at, from the graphics card's name as WebGL reports it. */
export function startingQuality(renderer: string): Quality {
  if (/swiftshader|llvmpipe|software|basic render/i.test(renderer)) return 1;
  if (/nvidia|geforce|quadro|rtx|radeon (rx|pro)|apple m\d/i.test(renderer)) return 3;
  return 2;
}

/** Back to the front view, with nothing faded or singled out; in the puzzle, back to its view. */
export function resetView() {
  if (get().mode === "build") {
    requestView("build");
    return;
  }
  set({ focus: null, labelKeys: null });
  requestView("front");
}

export function resetScene({ look = "real" as Look, layers = ALL_LAYERS, view = "front" as ViewName } = {}) {
  setRide(false);
  set({ oxygen: null });
  set({ look, layers, focus: null, names: false, labelKeys: null, selected: null, flow: false, scan3d: false, spotlight: null, outline: false });
  if (get().condition !== "scanned") setCondition("scanned");
  setCut(0, true);
  setExplode(0, true);
  requestView(view);
}

export function select(key: string | null) {
  set({ selected: key });
}

export function hover(key: string | null) {
  if (get().hovered !== key) set({ hovered: key });
}

export function flash(key: string, color: string) {
  set({ flash: { key, color, until: performance.now() + 900 } });
}

/** A click on a part, on the model or on its name. The puzzle's pieces are dragged instead. */
export function pick(key: string | null) {
  const state = get();
  if (state.mode === "operate") return; // the operation's own marked spots take the clicks
  if (key && state.mode === "explore" && rhythmOf(state) === "paced") tapBeat(); // the heart is the button
  else if (key && state.mode === "explore" && rhythmOf(state) === "quivering") push();
  else if (state.mode === "quiz") answerQuiz(key);
  else if (state.mode !== "build") {
    const picked = key === state.selected ? null : key;
    select(picked);
  }
}

// Modes

export function setMode(mode: Exclude<Mode, "welcome">) {
  // The tour tells itself: it starts playing, and the viewer only watches.
  if (get().mode === "operate" && mode !== "operate") leaveOperating();
  // The puzzle holds the heart still at its fullest; every other mode shows it beating again.
  const leavingPuzzle = get().mode === "build" && mode !== "build";
  set({ mode, keysOpen: false, autoplay: mode === "tour", measuring: false, ruler: [], ...(leavingPuzzle ? { playing: true } : {}) });
  closeScan();
  if (mode === "tour") goToStep(0);
  if (mode === "explore") resetScene();
  if (mode === "quiz") startQuiz();
  if (mode === "build") startBuild();
  if (mode === "operate") chooseOperation(null);
  try {
    history.replaceState(null, "", `#${mode}`);
  } catch {
    // The hash is only a convenience for sharing a direct link.
  }
}

// CT scan

const SLICE_AXIS: Record<SliceView, number> = { sagittal: 0, coronal: 1, axial: 2 };

export function sliceCount(ct: CtVolume, view: SliceView) {
  return ct.size[SLICE_AXIS[view]];
}

export async function openScan(view?: SliceView) {
  set(({ scan }) => ({ scan: { ...scan, open: true, view: view ?? scan.view }, ctError: null }));
  const { manifest, patient } = get();
  if (!manifest || !patient) return;
  try {
    const ct = await loadCt(patient.base, manifest);
    if (get().patient !== patient) return; // another patient was opened meanwhile
    set(({ scan }) => {
      if (scan.placed) return { ct };
      // Start every view at the heart, the scene's origin.
      const index = { ...scan.index };
      for (const name of Object.keys(SLICE_AXIS) as SliceView[]) {
        const axis = SLICE_AXIS[name];
        index[name] = Math.round((0 - ct.origin_mm[axis]) / ct.spacing_mm);
      }
      return { ct, scan: { ...scan, index, placed: true } };
    });
  } catch (error) {
    set({ ctError: `The CT scan could not load: ${(error as Error).message}` });
  }
}

/** Show the CT itself in 3D in place of the AI's model; the scan loads on first use. */
export async function showScan3d(on: boolean) {
  const { manifest, patient } = get();
  if (!on || !manifest || !patient) {
    set({ scan3d: false });
    return;
  }
  set({ scan3d: true });
  try {
    const ct = await loadCt(patient.base, manifest);
    if (get().patient === patient) set({ ct });
  } catch (error) {
    set({ scan3d: false });
    showToast(`The CT scan could not load: ${(error as Error).message}`);
  }
}

export function closeScan() {
  set(({ scan }) => ({ scan: { ...scan, open: false, sweep: 0, point: null } }));
}

/** A point picked on a CT slice: the other two views move to the slices through it. */
export function setScanPoint(point: [number, number, number] | null) {
  set(({ scan }) => ({
    scan: point ? { ...scan, point, index: { sagittal: point[0], coronal: point[1], axial: point[2] }, sweep: 0 } : { ...scan, point },
  }));
}

/** A click on a structure in the CT scan: it answers the quiz, opens its details, or lights it up. */
export function pickOnScan(key: string | null) {
  const { mode } = get();
  if (mode === "quiz") answerQuiz(key);
  else if (mode === "explore") select(key);
  else if (key) flash(key, "#f4bf55");
}

export function setSliceView(view: SliceView) {
  set(({ scan }) => ({ scan: { ...scan, view, sweep: 0 } }));
}

export function setSliceIndex(index: number, keepSweep = false) {
  set(({ scan }) => ({ scan: { ...scan, index: { ...scan.index, [scan.view]: index }, sweep: keepSweep ? scan.sweep : 0 } }));
}

/** The AI "building" the model: an axial slice sweeps up the body and the anatomy appears below it. */
export function startSweep() {
  set(({ scan }) => ({ scan: { ...scan, view: "axial", sweep: ++seq } }));
}

// Guided tour

/** One line of the tour's captions, and what the view shows as it comes up. */
export interface TourLine {
  say: string;
  show?: () => void;
  names?: LineNames; // words of this line that name parts, beyond the parts' own names
  hold?: number; // seconds to stay on it after it is said, for something to play out
}

/** Where a step of the journey is, round the loop of air, lungs, heart and body. */
export type JourneyStage = "air" | "left" | "body" | "right" | "lungs" | "loop";

export interface TourStep {
  title: string;
  lines: TourLine[];
  enter: () => void;
  stage?: JourneyStage;
  action?: { label: string; run: () => void };
}

/** A step's words, all its lines together. */
export const stepText = (step: TourStep) => step.lines.map((line) => line.say).join(" ");

// Colors that light up a part as the caption names it: fresh air, oxygen-rich and oxygen-poor blood.
const AIR = "#8fdcff";
const RICH = "#ff5a55";
const POOR = "#6f95ff";
const AIRWAY = new Set(["trachea", "lungs"]);
const CONTEXT = new Set(["lungs", "trachea", "ribs", "spine"]); // around the heart: framed only on their own

/** The parts a line names, as it is said: its tags pop up and the parts light up then. */
export const lineCues = (line: TourLine) => cuesOf(pacedWords(line.say), line.names);

/**
 * The caption names a part: its tag pops up (and stays for the rest of the step), it lights up in
 * the color of what it carries, and it comes into view if the line had faded it.
 */
export function namePart(key: string) {
  const { labelKeys, focus } = get();
  set({
    labelKeys: [...(labelKeys ?? []).filter((each) => each !== key), key],
    named: { key, seq: ++seq },
    focus: focus && !focus.includes(key) ? [...focus, key] : focus,
  });
  const carries = oxygenOf(key);
  flash(key, carries === "rich" ? RICH : carries === "poor" ? POOR : AIRWAY.has(key) ? AIR : "#ffffff");
}

/** A tour step's starting scene: the heart beating calmly, nothing else going on, nothing named yet. */
function stage(options?: Parameters<typeof resetScene>[0]) {
  resetScene(options);
  setBreathing(false);
  set({ playing: true, rotate: false, bpm: 60, labelKeys: [] });
}

/** The teaching colors of what each part carries: oxygen-rich red and oxygen-poor blue. */
function teach() {
  setOxygen("teaching");
  set({ labelKeys: [] });
}

/**
 * Show these parts, the rest faded, and turn the camera to them: to `shot`, or to the parts of the
 * heart among them; with the lungs shown, to the lungs whole, so the camera stays outside them.
 * `names` are tagged at once; other parts as the caption reaches them.
 */
function point(keys: string[], { shot, names, from }: { shot?: string[]; names?: string[]; from?: ShotAngle } = {}) {
  set({ focus: keys, selected: null, ...(names ? { labelKeys: names } : {}) });
  names?.forEach((key) => flash(key, "#ffffff"));
  const heart = keys.filter((key) => !CONTEXT.has(key));
  requestShot(shot ?? (keys.includes("lungs") || !heart.length ? keys : heart), from);
}

/**
 * The tour: one journey, told in captions a line at a time, each line showing what it says and
 * naming each part as it says it. Air comes into the lungs, its oxygen passes into the blood, the
 * left heart pumps that blood to the body, and the right heart sends it back to the lungs for more.
 * A scan of one moment has no heartbeat to show or measure.
 */
export function tourSteps(manifest: Manifest): TourStep[] {
  const lv = manifest.function.left_ventricle;
  const lvSize = manifest.structures.find((structure) => structure.key === "left_ventricle")?.volume_ml;
  const beating = isBeating(manifest);
  const blood = [...OXYGEN_POOR_PARTS, ...OXYGEN_RICH_PARTS];
  const atria = ["left_atrium", "right_atrium"];
  const ventricles = ["left_ventricle", "right_ventricle"];
  const pumps = ["right_ventricle", "pulmonary_artery", "left_ventricle", "aorta"]; // each side's pump and where it sends the blood
  const steps: (TourStep | false)[] = [
    {
      title: "Meet the heart",
      enter: () => stage({ view: "front" }),
      lines: [
        { say: "This is a real person's heart, rebuilt in 3D by AI from a CT scan.", show: () => setRotate(!REDUCED_MOTION) },
        {
          say: "It sits in the middle of the chest, between the two lungs, behind the ribs.",
          show: () => {
            setRotate(false);
            requestView("wide");
          },
        },
        {
          say: "Its job is to keep blood moving, so that every part of the body gets oxygen. Let's follow that oxygen, starting with a breath.",
          show: () => {
            set({ labelKeys: [] });
            requestView("front");
          },
        },
      ],
    },
    {
      title: "It starts with a breath",
      stage: "air",
      enter: () => stage({ look: "color", layers: ["Heart", "Vessels", "Lungs", "Airway"], view: "wide" }),
      lines: [
        {
          say: "Breathe in. Air flows down the windpipe,",
          show: () => {
            setBreathing(true);
            point(["trachea", "lungs"], { from: [0, 12] });
          },
        },
        { say: "and into the two lungs, which swell as they fill.", hold: 1.5 },
        { say: "The air itself never goes into the heart. Only its oxygen does, carried by the blood.", show: () => point(["trachea", "lungs", "heart_surface"], { shot: ["lungs"] }) },
        {
          say: "Deep in the lungs, millions of tiny air sacs are wrapped in tiny blood vessels. There, oxygen passes from the air into the blood.",
          show: () => {
            set({ flow: true });
            point(["trachea", "lungs", "pulmonary_artery", "left_atrium"], { shot: ["lungs"] });
          },
        },
        {
          say: "Blood arrives low on oxygen, shown in blue, and leaves full of it, shown in red.",
          names: { blue: "pulmonary_artery", red: "left_atrium" },
          show: () => point(["lungs", "pulmonary_artery", "left_atrium"]),
          hold: 1.5,
        },
        { say: "Breathing out gets rid of the waste gas, carbon dioxide.", show: () => point(["trachea", "lungs"]), hold: 2 },
      ],
    },
    {
      title: "Into the heart",
      stage: "left",
      enter: () => {
        stage({ look: "color", layers: ["Heart", "Vessels", "Lungs"], view: "angled" });
        teach();
      },
      lines: [
        {
          say: "Full of oxygen, the blood flows from the lungs to the heart, into the left atrium: a collecting room at the top.",
          // The left atrium lies at the back of the heart: seen from above and to the left, over the lung rather than through it.
          show: () => point(["lungs", "left_atrium"], { shot: ["left_atrium", "left_ventricle"], from: [40, 50] }),
        },
        {
          say: "The heart has four rooms like this. Two on top collect the blood, and two below pump it out.",
          names: { top: atria, below: ventricles },
          show: () => {
            point([...atria, ...ventricles]);
            setExplode(0.35, true);
          },
          hold: 1,
        },
        {
          say: "From the left atrium, the blood drops through a one-way valve into the left ventricle.",
          show: () => {
            setExplode(0, true);
            point(["left_atrium", "left_ventricle"], { from: [60, 15] });
          },
        },
      ],
    },
    {
      title: "The big squeeze",
      stage: "left",
      enter: () => {
        stage({ look: "color", layers: ["Heart", "Vessels"], view: "angled" });
        teach();
      },
      lines: [
        { say: "The left ventricle is the heart's strongest room. Its thick muscle wall squeezes it hard.", show: () => point(["left_ventricle", "myocardium"], { shot: ["left_ventricle"], from: [45, 10] }) },
        {
          say: lv
            ? `It fills with ${lv.edv_ml.toFixed(0)} mL of blood, about ${analogy(lv.edv_ml)}, and each beat pushes out ${lv.stroke_volume_ml.toFixed(0)} mL of it.`
            : `In this scan it holds ${lvSize?.toFixed(0) ?? "its"} mL of blood${lvSize ? `, about ${analogy(lvSize)}` : ""}.`,
          show: () => set(({ showPump }) => ({ selected: "left_ventricle", showPump: showPump + 1 })),
          hold: 2,
        },
        { say: "The squeeze fires the blood up into the aorta, the body's main artery.", show: () => point(["left_ventricle", "aorta"], { from: [50, 15] }), hold: 1 },
      ],
    },
    {
      title: "Out to the body",
      stage: "body",
      enter: () => {
        stage({ look: "color", layers: ["Heart", "Vessels"], view: "angled" });
        teach();
      },
      lines: [
        {
          say: "The aorta arches over the heart and runs down the body, branching off to the brain, the muscles, and every organ.",
          show: () => point(["aorta"], { from: [60, 15] }),
        },
        {
          say: "There, the body takes the oxygen it needs, and the blood turns dark.",
          names: { dark: "inferior_vena_cava" },
          show: () => point(["aorta", "inferior_vena_cava"]),
        },
        { say: "Blood makes this whole trip, from the heart round the body and back, in about a minute.", hold: 1 },
      ],
    },
    {
      title: "Back to the heart",
      stage: "right",
      enter: () => {
        stage({ look: "color", layers: ["Heart", "Vessels"], view: "angled" });
        teach();
      },
      lines: [
        {
          say: "Low on oxygen, the blood comes back to the heart through large veins, like the inferior vena cava from the lower body.",
          show: () => point(["inferior_vena_cava"], { shot: ["inferior_vena_cava", "right_atrium"] }),
        },
        { say: "It pours into the right atrium, the collecting room on the right.", show: () => point(["inferior_vena_cava", "right_atrium"]) },
        { say: "Then, through another one-way valve, down into the right ventricle.", show: () => point(["right_atrium", "right_ventricle"]) },
      ],
    },
    {
      title: "Back to the lungs",
      stage: "lungs",
      enter: () => {
        stage({ look: "color", layers: ["Heart", "Vessels", "Lungs", "Airway"], view: "wide" });
        teach();
      },
      lines: [
        {
          say: "The right ventricle squeezes at the same moment as the left, and sends the blood up the pulmonary artery to the lungs.",
          show: () => point(["right_ventricle", "pulmonary_artery"], { from: [-10, 25] }),
        },
        { say: "It is the only artery that carries oxygen-poor blood." },
        {
          say: "In the lungs, the blood drops off carbon dioxide, picks up fresh oxygen, and the whole trip begins again.",
          show: () => {
            setBreathing(true);
            point(["pulmonary_artery", "lungs", "trachea", "left_atrium"], { shot: ["lungs"] });
          },
          hold: 2,
        },
      ],
    },
    {
      title: "Two pumps, one loop",
      stage: "loop",
      enter: () => {
        stage({ look: "color", layers: ["Heart", "Vessels", "Lungs"], view: "angled" });
        teach();
      },
      lines: [
        {
          say: "Here is the whole loop at once.",
          show: () => {
            set({ focus: [...blood, "lungs"] });
            requestView("angled");
          },
        },
        {
          say: "The right side of the heart, in blue, pumps blood to the lungs to collect oxygen.",
          names: { side: ["right_atrium", "right_ventricle"], blue: "pulmonary_artery" },
          show: () => point([...OXYGEN_POOR_PARTS, "lungs"]),
        },
        {
          say: "The left side, in red, pumps that oxygen-rich blood out to the body.",
          names: { side: ["left_atrium", "left_ventricle"], body: "aorta" },
          show: () => point(OXYGEN_RICH_PARTS),
        },
        {
          say: "Two pumps side by side, squeezing together about once a second: a hundred thousand times a day.",
          names: { pumps: ventricles },
          show: () => {
            set({ focus: [...blood, "lungs"], labelKeys: pumps });
            requestView("angled");
          },
          hold: 1.5,
        },
      ],
    },
    beating && {
      title: "What makes it beat",
      enter: () => stage({ layers: ["Heart", "Vessels"], view: "angled" }),
      lines: [
        { say: "Every beat starts with an electrical spark: the tall spike on the heart monitor.", show: () => set({ spotlight: "monitor" }), hold: 1 },
        {
          say: "The top rooms squeeze first, topping up the rooms below. Then the bottom rooms squeeze, pushing the blood out.",
          names: { top: atria, below: ventricles },
          show: () => {
            set({ spotlight: null });
            setCut(0.6, true);
          },
        },
      ],
    },
    {
      title: "The heart's own fuel line",
      enter: () => stage({ layers: ["Heart", "Vessels"], view: "front" }),
      lines: [
        {
          say: "The heart muscle needs oxygen too. It gets it from small arteries on its own surface, like this one running down the front.",
          show: () => requestShot(["left_ventricle", "right_ventricle"], [25, 20]), // the front artery runs between the two
        },
        ...(beating
          ? [
              { say: "If a clot blocks one, the muscle beyond it is starved of oxygen and stops squeezing. That is a heart attack.", show: () => setCondition("attack"), hold: 2 },
              { say: "Doctors open the artery again with a tiny balloon, and leave a mesh tube called a stent to hold it open.", show: openArtery, hold: 2 },
            ]
          : [{ say: "If a clot blocks one, the muscle beyond it is starved of oxygen. That is a heart attack." }]),
      ],
    },
    {
      title: "How this was made",
      enter: () => stage({ look: "color", view: "angled" }),
      lines: [
        {
          say: "Everything you have seen comes from one CT scan of this patient.",
          show: () => {
            void showScan3d(true);
            setRotate(!REDUCED_MOTION);
          },
          hold: 1.5,
        },
        {
          say: "The scanner takes hundreds of thin slices through the chest. AI outlined every structure on each slice, and stacking the outlines built this 3D model.",
          show: () => {
            void showScan3d(false);
            const step = get().step;
            openScan("axial").then(() => {
              if (get().mode === "tour" && get().step === step && get().ct) startSweep();
            });
          },
          hold: 3,
        },
      ],
    },
    {
      title: "Your turn",
      enter: () => stage(),
      action: { label: "Start the quiz", run: () => setMode("quiz") },
      lines: [
        { say: "That is the whole journey: air into the lungs, oxygen into the blood, and the heart pumping it round the body." },
        {
          say: "Now it's your turn. Drag to turn the heart, click any part to see what it does, try an operation, or take the three-question quiz.",
          // A few parts to start with, tagged where each can be read; every name at once would pile up.
          show: () => set({ labelKeys: ["right_atrium", "right_ventricle", "aorta", "pulmonary_artery"] }), // from the front the left ventricle's tag would sit on the right's
        },
      ],
    },
  ];
  return steps.filter((step): step is TourStep => Boolean(step));
}

/** How long a line stays up: its reading time, then its hold. */
export function lineSeconds(line: TourLine): number {
  return Math.max(2.5, line.say.split(/\s+/).length / 2.6) + (line.hold ?? 0);
}

/** Move the playing tour on; it stops at the last step rather than start the quiz by itself. */
export function autoAdvance() {
  const { manifest, step } = get();
  if (!manifest) return;
  if (step >= tourSteps(manifest).length - 1) setAutoplay(false);
  else goToStep(step + 1);
}

export function goToStep(step: number) {
  const manifest = get().manifest;
  if (!manifest) return;
  const steps = tourSteps(manifest);
  const index = Math.max(0, Math.min(steps.length - 1, step));
  closeScan();
  set({ step: index, tourLine: 0 });
  steps[index].enter();
  startLine(steps[index].lines[0]);
}

/** A line's view: its parts shown; the names already up stay while their parts are still in view. */
function startLine(line: TourLine) {
  const before = get().labelKeys;
  line.show?.();
  const { labelKeys, focus } = get();
  if (labelKeys === before && before && focus) set({ labelKeys: before.filter((key) => focus.includes(key)) });
}

/**
 * Show a line of the step on screen: the next one simply follows on; any other is reached by
 * setting the step's scene again and playing its lines up to there, naming their parts at once.
 */
export function goToLine(line: number) {
  const { manifest, step, tourLine } = get();
  if (!manifest) return;
  const current = tourSteps(manifest)[step];
  const index = Math.max(0, Math.min(current.lines.length - 1, line));
  set({ tourLine: index });
  if (index === tourLine + 1) {
    startLine(current.lines[index]);
    return;
  }
  closeScan();
  current.enter();
  current.lines.slice(0, index + 1).forEach((each, at) => {
    startLine(each);
    if (at < index) set(({ labelKeys }) => ({ labelKeys: [...new Set([...(labelKeys ?? []), ...lineCues(each).flatMap((cue) => cue.keys)])] }));
  });
}

/** A line has had its time: on to the next, or the next step. */
export function nextLine() {
  const { manifest, step, tourLine } = get();
  if (!manifest) return;
  if (tourLine < tourSteps(manifest)[step].lines.length - 1) goToLine(tourLine + 1);
  else autoAdvance();
}

export function nextStep() {
  const { manifest, step } = get();
  if (!manifest) return;
  const current = tourSteps(manifest)[step];
  if (current.action) current.action.run();
  else goToStep(step + 1);
}

// Quiz

export function startQuiz() {
  resetScene({ look: "color", layers: ["Heart", "Vessels"] });
  setExplode(0.35, true);
  set({ quiz: { ...NEW_QUIZ, feedback: "Click your answer on the 3D model. Drag to turn it if you need to." } });
}

function answerQuiz(key: string | null) {
  const { quiz } = get();
  if (!key || quiz.answered || quiz.index >= QUIZ.length) return;
  const answer = QUIZ[quiz.index].answer;
  if (key === answer) {
    flash(key, "#6bdc8f");
    set({
      quiz: {
        ...quiz,
        score: quiz.score + (quiz.tries === 0 ? 1 : 0),
        answered: true,
        tone: "good",
        feedback: `Correct, that's the ${INFO[key].name.toLowerCase()}. ${INFO[key].text}`,
      },
    });
  } else {
    flash(key, "#ff6b5b");
    set({
      quiz: { ...quiz, tries: quiz.tries + 1, tone: "bad", feedback: `That's the ${(INFO[key]?.name ?? key).toLowerCase()}. Try again.` },
    });
  }
}

export function revealAnswer() {
  const { quiz } = get();
  if (quiz.index >= QUIZ.length) {
    startQuiz();
    return;
  }
  const answer = QUIZ[quiz.index].answer;
  flash(answer, "#6bdc8f");
  set({ quiz: { ...quiz, answered: true, tone: "", feedback: `Here it is: the ${INFO[answer].name.toLowerCase()}. ${INFO[answer].text}` } });
}

export function nextQuestion() {
  const { quiz } = get();
  if (quiz.index >= QUIZ.length) {
    setMode("explore");
    return;
  }
  set({ quiz: { ...quiz, index: quiz.index + 1, tries: 0, answered: false, tone: "", feedback: "Click your answer on the 3D model. Drag to turn it if you need to." } });
}

// Best times

// Without browser storage (blocked, or outside a browser) a best time lasts this visit only.
function readTime(key: string): number | null {
  try {
    const best = Number(window.localStorage.getItem(key));
    return best > 0 ? best : null;
  } catch {
    return null;
  }
}

function writeTime(key: string, time: number) {
  try {
    window.localStorage.setItem(key, String(Math.round(time)));
  } catch {
    // kept in the store for this visit
  }
}

// Operate

const operationKey = (id: OperationId) => `heart-explorer.operate-best.${id}`;
const PUSH_PER_S = 0.24; // of an instrument's way, pushed in a second
const PUMP_PER_S = 4.5; // atmospheres a second, holding the balloon's pump
export const BALLOON = { enough: 8, most: 16, bursts: 19 }; // atmospheres: the green zone, and too much
export const SPOTS_PER_RING = 6;

/** Each step's view: the look, what is shown and named, and where the camera goes. */
function operationScene(id: OperationId, step: number) {
  if (id === "stent") {
    if (step === 0) resetScene({ look: "real", layers: ["Heart", "Vessels"], view: "front" });
    else requestView("front");
  } else if (id === "pacemaker") {
    if (step === 0) {
      resetScene({ look: "color", layers: ["Heart", "Vessels", "Bones"], view: "wide" });
      set({ focus: ["right_atrium", "right_ventricle", "ribs"], labelKeys: ["right_atrium", "right_ventricle"] });
    } else requestView("wide"); // the leads' whole way, from under the collarbone into the heart
  } else {
    if (step === 0) {
      resetScene({ look: "color", layers: ["Heart", "Vessels"], view: "angled" });
      set({ focus: ["inferior_vena_cava", "right_atrium", "left_atrium"], labelKeys: ["inferior_vena_cava", "right_atrium", "left_atrium"] });
      requestShot(["inferior_vena_cava", "right_atrium", "left_atrium"]);
    } else {
      // The right veins seen from the heart's right, the left veins from its left.
      set({ focus: ["left_atrium", "right_atrium"], labelKeys: ["left_atrium"] });
      requestShot(step === 1 ? ["left_atrium", "right_atrium"] : ["left_atrium", "left_ventricle"]);
    }
  }
  set({ playing: true, rotate: false, selected: null });
}

/** Choose an operation and start it on a patient with its problem; or null, to choose again. */
export function chooseOperation(id: OperationId | null) {
  cancelReading();
  set({ operation: { ...NEW_OPERATION, id, startedAt: performance.now(), best: id ? readTime(operationKey(id)) : null }, reopenedAfter: null, reopening: false });
  if (!id) {
    resetScene({ view: "front" });
    return;
  }
  set(({ operation }) => ({ operation: { ...operation, learning: true } }));
  operationScene(id, 0);
  setCondition(OPERATIONS[id].condition); // after the scene, which sets the heart back as scanned
  set({ monitorOpen: true });
  teachDisease(0);
}

/** What each part of a disease's story shows while it is told: the view, the monitor, the parts. */
const LESSON_SHOWS: Record<OperationId, (() => void)[]> = {
  // The clot in the artery on the heart's front, the monitor's raised line, the starved patch darkening.
  stent: [() => requestView("front"), () => set({ spotlight: "monitor" }), () => set({ spotlight: null }), () => requestView("front")],
  // The signal's start at the top of the right atrium, the monitor's slow beat.
  pacemaker: [
    () => {
      namePart("right_atrium");
      namePart("right_ventricle");
    },
    () => set({ spotlight: "monitor" }),
    () => set({ spotlight: null }),
    () => requestView("wide"),
  ],
  // The sparks round the veins on the left atrium, the monitor's irregular beat, the atrium where clots form.
  ablation: [
    () => {
      requestShot(["left_atrium"]);
      namePart("left_atrium");
    },
    () => set({ spotlight: "monitor" }),
    () => {
      set({ spotlight: null });
      flash("left_atrium", "#ff5a55");
    },
    () => requestShot(["inferior_vena_cava", "right_atrium", "left_atrium"]),
  ],
};

/**
 * Tell part of the disease's story, from `index` on: what goes wrong, what happens in the body,
 * why it matters, how the operation helps; each shown as it is told, one after another.
 */
export function teachDisease(index: number) {
  const { operation } = get();
  if (!operation.id || !operation.learning) return;
  const lessons = OPERATIONS[operation.id].body;
  if (index >= lessons.length) return;
  const id = operation.id;
  set(({ operation: now }) => ({ operation: { ...now, lesson: index } }));
  LESSON_SHOWS[id][index]?.();
  afterReading(lessons[index].text, () => {
    const now = get().operation;
    if (now.id === id && now.learning && now.lesson === index) teachDisease(index + 1);
  });
}

/** On to the operation itself: the view back for its first step, the clock started. */
export function startOperating() {
  const { operation } = get();
  if (!operation.id || !operation.learning) return;
  cancelReading();
  set(({ operation: now }) => ({ operation: { ...now, learning: false, startedAt: performance.now() }, spotlight: null }));
  operationScene(operation.id, 0);
  setCondition(OPERATIONS[operation.id].condition); // after the scene, which sets the heart back as scanned
}

/** Leaving the operations: the heart as scanned again, with no stent left in it. */
function leaveOperating() {
  cancelReading();
  set({ operation: NEW_OPERATION, reopenedAfter: null, reopening: false, xray: false });
  if (get().condition !== "scanned") setCondition("scanned");
}

const changeOperation = (change: Partial<OperationState>) => set(({ operation }) => ({ operation: { ...operation, ...change } }));

/** The step is done: the card says so, then after its reading time the next step, or the operation's end. */
export function completeStep() {
  const { operation } = get();
  if (!operation.id || operation.waiting || operation.learning) return;
  const spec = OPERATIONS[operation.id];
  const step = spec.steps[operation.step];
  if (!step) return;
  changeOperation({ waiting: true, holding: false, feedback: "", tone: "" });
  const last = operation.step === spec.steps.length - 1;
  if (last && step.task.kind === "burn") setCondition("scanned"); // the stray signals blocked in, the rhythm settles
  afterReading(step.done, () => {
    const now = get().operation;
    if (now.id !== operation.id || now.step !== operation.step) return; // chosen again meanwhile
    if (last) {
      const doneAt = performance.now();
      const time = doneAt - now.startedAt;
      const record = now.best === null || time < now.best;
      if (record) writeTime(operationKey(operation.id!), time);
      changeOperation({ waiting: false, step: spec.steps.length, doneAt, record });
      return;
    }
    changeOperation({ waiting: false, step: operation.step + 1, progress: 0, pressure: 0 });
    operationScene(operation.id!, operation.step + 1);
  });
}

/** The viewer holds the button down, or lets go: an instrument goes in, or the balloon inflates. */
export function setHolding(holding: boolean) {
  const { operation } = get();
  if (!operation.id || operation.waiting || operation.learning || operation.holding === holding) return;
  changeOperation({ holding });
  const task = OPERATIONS[operation.id].steps[operation.step]?.task;
  if (holding || task?.kind !== "inflate") return;
  // Let go: in the green zone the stent is open; below it, not yet.
  if (operation.pressure >= BALLOON.enough) {
    changeOperation({ feedback: `${operation.pressure.toFixed(0)} atmospheres: just right.`, tone: "good" });
    openArtery();
    setTimeout(completeStep, 1700); // once the blood is seen flowing again
  } else if (operation.pressure > 0) {
    changeOperation({ feedback: "Not enough yet: the clot still narrows the artery. Hold again to inflate it more.", tone: "bad" });
  }
}

/** Time passes while the button is held: the instrument moves on, or the balloon fills. */
export function holdFor(seconds: number) {
  const { operation } = get();
  if (!operation.id || !operation.holding || operation.waiting || operation.learning) return;
  const task = OPERATIONS[operation.id].steps[operation.step]?.task;
  if (task?.kind === "advance") {
    const progress = Math.min(1, operation.progress + seconds * PUSH_PER_S);
    changeOperation({ progress });
    if (progress >= 1) completeStep();
  } else if (task?.kind === "inflate") {
    const pressure = operation.pressure + seconds * PUMP_PER_S;
    if (pressure >= BALLOON.bursts) {
      changeOperation({ holding: false, pressure: 0, feedback: "Too much pressure: the artery could tear! The balloon is let down. Try again, and let go in the green zone.", tone: "bad" });
    } else changeOperation({ pressure, feedback: "", tone: "" });
  }
}

/** A marked spot clicked: the blockage found, or the pocket made. */
export function findSpot() {
  const { operation } = get();
  if (!operation.id || operation.waiting || operation.learning) return;
  if (OPERATIONS[operation.id].steps[operation.step]?.task.kind === "find") completeStep();
}

/** A glowing spot touched with the hot catheter tip: a tiny scar; the ring done, the step is. */
export function burnSpot(ring: number, spot: number) {
  const { operation } = get();
  const task = operation.id ? OPERATIONS[operation.id].steps[operation.step]?.task : null;
  if (operation.waiting || operation.learning || task?.kind !== "burn" || task.ring !== ring || operation.burned[ring].includes(spot)) return;
  const burned = operation.burned.map((each, index) => (index === ring ? [...each, spot] : each));
  changeOperation({ burned });
  if (burned[ring].length >= SPOTS_PER_RING) completeStep();
}

export const DYE_S = 2.4; // the dye's run down the whole artery

/**
 * The step's button: X-ray dye injected, which runs down the artery (and stops at a clot), the
 * step done once it has run; or the pacemaker switched on, the heart beating a steady 70.
 */
export function pressSwitch() {
  const { operation } = get();
  const task = operation.id ? OPERATIONS[operation.id].steps[operation.step]?.task : null;
  if (operation.waiting || operation.learning || task?.kind !== "switch") return;
  if (task.does === "pace") {
    setCondition("scanned");
    set({ bpm: 70 });
    changeOperation({ paced: true });
    completeStep();
    return;
  }
  const now = performance.now();
  if (operation.dyeAt !== null && now - operation.dyeAt < DYE_S * 1000) return; // still running
  changeOperation({ dyeAt: now });
  setTimeout(completeStep, DYE_S * 1000 + 300);
}

/** Do the current step for the viewer, as a presenter might in a hurry. */
export function doStepForMe() {
  const { operation } = get();
  if (!operation.id || operation.waiting || operation.learning) return;
  const task = OPERATIONS[operation.id].steps[operation.step]?.task;
  if (!task) return;
  if (task.kind === "advance") changeOperation({ progress: 1 });
  if (task.kind === "inflate") {
    changeOperation({ pressure: 12, holding: true });
    setHolding(false);
    return;
  }
  if (task.kind === "burn") {
    changeOperation({ burned: operation.burned.map((each, index) => (index === task.ring ? Array.from({ length: SPOTS_PER_RING }, (_, spot) => spot) : each)) });
  }
  if (task.kind === "switch") {
    pressSwitch();
    return;
  }
  completeStep();
}

// Rebuild the heart

const BUILD_START = "Drag each piece onto its glowing outline. Turn the heart if it helps.";
const bestKey = (patient: Patient | null) => `heart-explorer.puzzle-best.${patient?.id ?? "data"}`;
const readBest = (patient: Patient | null) => readTime(bestKey(patient));
const writeBest = (patient: Patient | null, time: number) => writeTime(bestKey(patient), time);

/** Scatter the heart's pieces for a new round of the puzzle. */
export function startBuild() {
  const { model, manifest, patient } = get();
  resetScene({ look: "color", layers: ["Heart", "Vessels"], view: "build" });
  const pieces = model?.buildable() ?? [];
  set({
    // Paused at its fullest, the pieces keep the shape of their outlines.
    playing: false,
    phase: manifest?.function.left_ventricle?.ed_phase ?? 0,
    rotate: false,
    labelKeys: pieces,
    build: { ...NEW_BUILD, round: ++seq, pieces, best: readBest(patient), feedback: BUILD_START },
  });
}

/** A piece was picked up: the clock starts with the first. */
export function grabPiece() {
  const { build } = get();
  if (build.started === null) set({ build: { ...build, started: performance.now() } });
}

/** The held piece came close enough to its place to snap in, or moved away again. */
export function nearPiece(key: string | null) {
  const { build } = get();
  if (build.near !== key) set({ build: { ...build, near: key } });
}

/** A piece was let go in its place, or put there by "Help me". */
export function placePiece(key: string, helped = false) {
  const { build, patient } = get();
  if (!build.pieces.includes(key) || build.placed.includes(key) || build.time !== null) return;
  const placed = [...build.placed, key];
  const now = performance.now();
  const started = build.started ?? now;
  const help = build.helped + (helped ? 1 : 0);
  const time = placed.length === build.pieces.length ? now - started : null;
  const record = time !== null && help === 0 && (build.best === null || time < build.best);
  if (record) writeBest(patient, time);
  set({
    labelKeys: build.pieces.filter((piece) => !placed.includes(piece)),
    build: {
      ...build,
      near: null,
      placed,
      started,
      helped: help,
      time,
      record,
      best: record ? time : build.best,
      tone: "good",
      feedback: `${helped ? "Here is" : "Yes, that's"} the ${plainName(key).toLowerCase()}. ${INFO[key]?.text ?? ""}`,
    },
  });
  flash(key, "#6bdc8f");
  if (time !== null) setTimeout(() => finishBuild(build.round), 900);
}

/** A piece was let go away from its place; `near` is the piece whose place it is nearest. */
export function missPiece(near: string | null) {
  const { build } = get();
  if (!near || build.time !== null) return;
  set({ build: { ...build, near: null, tone: "bad", feedback: `Not quite: that's where the ${plainName(near).toLowerCase()} goes.` } });
}

/** Put the next loose piece in its place. */
export function helpBuild() {
  const { build } = get();
  const key = build.pieces.find((piece) => !build.placed.includes(piece));
  if (key) placePiece(key, true);
}

/** The heart is whole: it becomes realistic again and, from a 4D scan, starts to beat. */
function finishBuild(round: number) {
  const { mode, build } = get();
  if (mode !== "build" || build.round !== round) return;
  set({ look: "real", playing: true, rotate: !REDUCED_MOTION, labelKeys: null });
  requestView("build");
}
