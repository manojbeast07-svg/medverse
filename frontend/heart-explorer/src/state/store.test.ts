import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { QUIZ } from "../data/content";
import type { Manifest } from "../data/types";
import type { AnatomyModel } from "../three/anatomy";
import {
  burnSpot,
  chooseOperation,
  doStepForMe,
  findSpot,
  holdFor,
  setHolding,
  SPOTS_PER_RING,
  pressSwitch,
  startOperating,
  teachDisease,
  autoAdvance,
  goToLine,
  goToStep,
  lineCues,
  lineSeconds,
  namePart,
  nextLine,
  grabPiece,
  helpBuild,
  missPiece,
  nearPiece,
  nextQuestion,
  openArtery,
  pick,
  setAutoplay,
  pickOnScan,
  placePiece,
  push,
  pushRate,
  revealAnswer,
  addRulerPoint,
  setCondition,
  setFlow,
  setLook,
  setMeasuring,
  setOxygen,
  setMode,
  setRtx,
  setRtxCompare,
  setRide,
  setRideStop,
  setRtxFocus,
  setScanPoint,
  shock,
  showMoment,
  startingQuality,
  startQuiz,
  stepMoment,
  stepText,
  tourSteps,
  useExplorer,
} from "./store";

const manifest = {
  title: "Test scan",
  description: "",
  phases: 21,
  structures: [],
  function: {
    left_ventricle: { edv_ml: 178.2, esv_ml: 120.9, stroke_volume_ml: 57.3, ejection_fraction_percent: 32.1, ed_phase: 19, es_phase: 7 },
  },
} as unknown as Manifest;

const stepIndex = (title: string) => tourSteps(manifest).findIndex((step) => step.title === title);

beforeEach(() => useExplorer.setState({ manifest, mode: "quiz" }));

describe("quiz", () => {
  it("scores a question only when the first answer is right", () => {
    startQuiz();
    pick("right_ventricle");
    expect(useExplorer.getState().quiz).toMatchObject({ tries: 1, score: 0, answered: false, tone: "bad" });
    pick(QUIZ[0].answer);
    expect(useExplorer.getState().quiz).toMatchObject({ score: 0, answered: true, tone: "good" });
    nextQuestion();
    pick(QUIZ[1].answer);
    expect(useExplorer.getState().quiz.score).toBe(1);
  });

  it("does not score a revealed answer, and ends after the last question", () => {
    startQuiz();
    for (let i = 0; i < QUIZ.length; i += 1) {
      revealAnswer();
      nextQuestion();
    }
    expect(useExplorer.getState().quiz).toMatchObject({ index: QUIZ.length, score: 0 });
  });
});

describe("guided tour", () => {
  beforeEach(() => useExplorer.setState({ mode: "tour" }));

  it("follows the air into the lungs, then the blood through the heart and body and back", () => {
    const stages = tourSteps(manifest).flatMap((step) => (step.stage ? [step.stage] : []));
    expect(stages).toEqual(["air", "left", "left", "body", "right", "lungs", "loop"]);
  });

  it("explains the measurements in everyday terms", () => {
    const text = stepText(tourSteps(manifest)[stepIndex("The big squeeze")]);
    expect(text).toContain("178 mL");
    expect(text).toContain("¾ of a cup");
    expect(text).toContain("57 mL");
  });

  it("breathes, and shows the airway and lungs, as the air comes in", () => {
    goToStep(stepIndex("It starts with a breath"));
    const state = useExplorer.getState();
    expect(state).toMatchObject({ tourLine: 0, breathing: true, look: "color" });
    expect(state.layers).toContain("Airway");
    expect(state.focus).toEqual(["trachea", "lungs"]);
  });

  it("shows a clicked part without holding the tour", () => {
    goToStep(stepIndex("Into the heart"));
    useExplorer.setState({ autoplay: true });
    pick("left_ventricle");
    expect(useExplorer.getState()).toMatchObject({ autoplay: true, selected: "left_ventricle" });
    setAutoplay(false);
    expect(useExplorer.getState().autoplay).toBe(false);
  });

  it("shows each line as it is said, and any line again when asked", () => {
    const step = stepIndex("Into the heart");
    goToStep(step);
    expect(useExplorer.getState()).toMatchObject({ focus: ["lungs", "left_atrium"], labelKeys: [], camera: { kind: "shot", keys: ["left_atrium", "left_ventricle"], from: [40, 50] } });
    nextLine();
    expect(useExplorer.getState()).toMatchObject({ tourLine: 1, explode: { value: 0.35, animate: true } });
    expect(useExplorer.getState().focus).toHaveLength(4);
    nextLine();
    expect(useExplorer.getState().focus).toEqual(["left_atrium", "left_ventricle"]);
    goToLine(0);
    expect(useExplorer.getState()).toMatchObject({ tourLine: 0, focus: ["lungs", "left_atrium"] });
    nextLine();
    nextLine();
    nextLine(); // past the step's last line: on to the next step
    expect(useExplorer.getState()).toMatchObject({ step: step + 1, tourLine: 0 });
  });

  it("names each part as the reader reaches it, its own name or a line's word for it", () => {
    const lines = tourSteps(manifest)[stepIndex("Into the heart")].lines;
    expect(lineCues(lines[0]).flatMap((cue) => cue.keys)).toEqual(["lungs", "heart_surface", "left_atrium"]);
    expect(lineCues(lines[1]).flatMap((cue) => cue.keys)).toEqual(["heart_surface", "left_atrium", "right_atrium", "left_ventricle", "right_ventricle"]);
  });

  it("pops a named part's tag up, keeps it while its part stays in view, and names earlier lines' parts on a jump back", () => {
    const step = stepIndex("Back to the heart");
    goToStep(step);
    namePart("inferior_vena_cava");
    expect(useExplorer.getState()).toMatchObject({ labelKeys: ["inferior_vena_cava"], named: { key: "inferior_vena_cava" } });
    nextLine(); // the vena cava and right atrium
    namePart("right_atrium");
    expect(useExplorer.getState().labelKeys).toEqual(["inferior_vena_cava", "right_atrium"]);
    nextLine(); // the right atrium and ventricle: the vena cava's name goes with it
    expect(useExplorer.getState().labelKeys).toEqual(["right_atrium"]);
    goToLine(1);
    expect(useExplorer.getState().labelKeys).toEqual(["inferior_vena_cava"]);
  });

  it("stops breathing and the blood flow where a step has no need of them", () => {
    goToStep(stepIndex("Back to the lungs"));
    nextLine();
    nextLine();
    expect(useExplorer.getState()).toMatchObject({ flow: true, breathing: true });
    goToStep(stepIndex("What makes it beat"));
    expect(useExplorer.getState()).toMatchObject({ flow: false, breathing: false });
  });

  it("starts playing by itself", () => {
    setMode("tour");
    expect(useExplorer.getState()).toMatchObject({ autoplay: true, step: 0, tourLine: 0 });
  });
});

describe("a scan of one moment", () => {
  const still = {
    ...manifest,
    phases: 1,
    function: {},
    structures: [{ key: "left_ventricle", name: "Left ventricle", group: "Heart", color: [1, 0, 0], opacity: 1, volume_ml: 93.2 }],
  } as unknown as Manifest;

  it("leaves out the heartbeat and its measurements", () => {
    const titles = tourSteps(still).map((step) => step.title);
    expect(titles).not.toContain("What makes it beat");
    expect(titles).toContain("Back to the lungs");
  });

  it("describes the main pump by its size", () => {
    const text = stepText(tourSteps(still).find((step) => step.title === "The big squeeze")!);
    expect(text).toContain("93 mL");
    expect(text).not.toContain("each beat pushes");
  });
});

describe("the tour playing by itself", () => {
  beforeEach(() => useExplorer.setState({ mode: "tour", autoplay: true }));

  it("gives each line its reading time, and longer where something plays out", () => {
    for (const step of tourSteps(manifest)) for (const line of step.lines) expect(lineSeconds(line)).toBeGreaterThanOrEqual(2.5);
    const spark = tourSteps(manifest)[stepIndex("What makes it beat")].lines[0];
    expect(lineSeconds(spark)).toBeGreaterThanOrEqual(lineSeconds({ say: spark.say }) + (spark.hold ?? 0));
    expect(spark.hold).toBeGreaterThan(0);
  });

  it("moves on, and stops at the end rather than start the quiz", () => {
    goToStep(0);
    autoAdvance();
    expect(useExplorer.getState()).toMatchObject({ step: 1, autoplay: true });
    goToStep(tourSteps(manifest).length - 1);
    autoAdvance();
    expect(useExplorer.getState()).toMatchObject({ mode: "tour", autoplay: false });
  });
});

describe("the puzzle", () => {
  const model = { buildable: () => ["left_atrium", "aorta", "right_ventricle"] } as unknown as AnatomyModel;

  beforeEach(() => {
    useExplorer.setState({ model, mode: "explore", selected: null });
    setMode("build");
  });

  it("scatters the heart's pieces, paused at the fullest moment, with their names showing", () => {
    const state = useExplorer.getState();
    expect(state.build).toMatchObject({ pieces: ["left_atrium", "aorta", "right_ventricle"], placed: [], time: null });
    expect(state).toMatchObject({ playing: false, phase: 19, look: "color", labelKeys: state.build.pieces });
  });

  it("times a round from the first piece picked up, and keeps the best time", () => {
    grabPiece();
    const started = useExplorer.getState().build.started;
    expect(started).not.toBeNull();
    for (const key of ["aorta", "left_atrium", "right_ventricle"]) placePiece(key);
    const { build, labelKeys } = useExplorer.getState();
    expect(build.started).toBe(started);
    expect(build.time).toBeGreaterThanOrEqual(0);
    expect(build).toMatchObject({ record: true, best: build.time, tone: "good" });
    expect(labelKeys).toEqual([]);
  });

  it("does not count a round finished with help as a best time", () => {
    placePiece("aorta");
    helpBuild();
    helpBuild();
    const { build } = useExplorer.getState();
    expect(build).toMatchObject({ helped: 2, record: false });
    expect(build.placed).toHaveLength(3);
  });

  it("says when a held piece would snap in, until it is let go", () => {
    nearPiece("aorta");
    expect(useExplorer.getState().build.near).toBe("aorta");
    placePiece("aorta");
    expect(useExplorer.getState().build.near).toBeNull();
  });

  it("says whose place a piece was dropped on, and ignores clicks meant for details", () => {
    missPiece("right_ventricle");
    expect(useExplorer.getState().build).toMatchObject({ tone: "bad", feedback: "Not quite: that's where the right ventricle goes." });
    pick("aorta");
    expect(useExplorer.getState().selected).toBeNull();
  });
});

describe("moments of the heartbeat", () => {
  it("pause the beat at a moment, wrapping around it", () => {
    useExplorer.setState({ playing: true, phase: 3 });
    showMoment(7);
    expect(useExplorer.getState()).toMatchObject({ playing: false, phase: 7 });
    stepMoment(-8);
    expect(useExplorer.getState().phase).toBe(20);
    stepMoment(1);
    expect(useExplorer.getState().phase).toBe(0);
  });
});

describe("a point picked on the CT", () => {
  it("brings the other two directions to slices through it", () => {
    setScanPoint([40, 52, 61]);
    expect(useExplorer.getState().scan).toMatchObject({ point: [40, 52, 61], index: { sagittal: 40, coronal: 52, axial: 61 } });
  });

  it("opens the details of what the AI outlined there, or answers the quiz with it", () => {
    useExplorer.setState({ mode: "explore", selected: null });
    pickOnScan("aorta");
    expect(useExplorer.getState().selected).toBe("aorta");
    startQuiz();
    useExplorer.setState({ mode: "quiz" });
    pickOnScan("right_ventricle");
    expect(useExplorer.getState().quiz.tone).toBe("bad");
  });
});

describe("the starting quality", () => {
  it("goes ultra on strong graphics cards and light on software rendering", () => {
    expect(startingQuality("ANGLE (NVIDIA, Vulkan 1.4 (NVIDIA NVIDIA L40S (0x000026B9)), NVIDIA)")).toBe(3);
    expect(startingQuality("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)")).toBe(3);
    expect(startingQuality("ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)")).toBe(2);
    expect(startingQuality("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)")).toBe(1);
  });
});

describe("the Omniverse RTX view", () => {
  it("stops the idle spin for a path-traced still, and leaves it alone for live frames", () => {
    useExplorer.setState({ rotate: true, rtx: "off" });
    setRtx("live");
    expect(useExplorer.getState().rotate).toBe(true);
    setRtx("cinematic");
    expect(useExplorer.getState()).toMatchObject({ rtx: "cinematic", rotate: false });
    setRtx("off");
  });
});

describe("comparing with Omniverse RTX", () => {
  it("holds the beat and the spin while comparing, and lets the beat go on after", () => {
    useExplorer.setState({ playing: true, rotate: true, rtxCompare: false, rtxResume: false });
    setRtxCompare(true);
    expect(useExplorer.getState()).toMatchObject({ rtxCompare: true, playing: false, rotate: false });
    setRtxCompare(false);
    expect(useExplorer.getState()).toMatchObject({ rtxCompare: false, playing: true });
  });

  it("leaves a heart paused before comparing paused after", () => {
    useExplorer.setState({ playing: false, rtxCompare: false, rtxResume: false });
    setRtxCompare(true);
    setRtxCompare(false);
    expect(useExplorer.getState().playing).toBe(false);
  });

  it("forgets the focus of a path-traced still once back to live frames", () => {
    setRtx("cinematic");
    setRtxFocus(412.5);
    setRtx("live");
    expect(useExplorer.getState().rtxFocus).toBeNull();
  });
});

describe("the ruler", () => {
  it("measures between two clicks, and starts again with a third", () => {
    setMeasuring(true);
    addRulerPoint([0, 0, 0]);
    addRulerPoint([30, 40, 0]);
    expect(useExplorer.getState().ruler).toEqual([[0, 0, 0], [30, 40, 0]]);
    addRulerPoint([1, 1, 1]);
    expect(useExplorer.getState().ruler).toEqual([[1, 1, 1]]);
  });

  it("is put away when the mode changes", () => {
    setMeasuring(true);
    addRulerPoint([0, 0, 0]);
    setMode("quiz");
    expect(useExplorer.getState()).toMatchObject({ measuring: false, ruler: [] });
  });
});

describe("what if?", () => {
  it("beats at a condition's typical rate, and as scanned again when the scene resets", () => {
    useExplorer.setState({ playing: false });
    setCondition("weak");
    expect(useExplorer.getState()).toMatchObject({ condition: "weak", bpm: 90, playing: true });
    setMode("explore");
    expect(useExplorer.getState()).toMatchObject({ condition: "scanned", bpm: 60 });
  });

  it("beats when the heart is tapped while the viewer paces it, rather than open its details", () => {
    setMode("explore");
    setCondition("paced");
    const taps = useExplorer.getState().taps;
    pick("left_ventricle");
    expect(useExplorer.getState()).toMatchObject({ taps: taps + 1, selected: null });
    pick(null); // the background is not the heart
    expect(useExplorer.getState().taps).toBe(taps + 1);
  });

  it("has a tour step showing a heart attack, which the next step puts back as scanned", () => {
    const step = stepIndex("The heart's own fuel line");
    goToStep(step);
    nextLine();
    expect(useExplorer.getState().condition).toBe("attack");
    goToStep(step + 1);
    expect(useExplorer.getState().condition).toBe("scanned");
  });
});

describe("riding along with a blood cell", () => {
  it("shows the blood flowing with the heart cut open, and names the part the cell is in", () => {
    setMode("explore");
    setRide(true);
    expect(useExplorer.getState()).toMatchObject({ ride: true, flow: true, rotate: false, cut: { value: 0.55 } });
    setRideStop(6);
    expect(useExplorer.getState().labelKeys).toEqual(["left_ventricle"]);
  });

  it("stops with the blood flow, or when the scene resets", () => {
    setMode("explore");
    setRide(true);
    setFlow(false);
    expect(useExplorer.getState()).toMatchObject({ ride: false, labelKeys: null });
    setRide(true);
    setMode("explore");
    expect(useExplorer.getState().ride).toBe(false);
  });
});

describe("a cardiac arrest", () => {
  it("takes chest compressions from taps on the heart, and times them", () => {
    setMode("explore");
    setCondition("arrest");
    pick("left_ventricle");
    push();
    expect(useExplorer.getState()).toMatchObject({ pushCount: 2, selected: null });
    expect(pushRate([0, 545, 1090], 1100)).toBe(110);
    expect(pushRate([0, 545, 1090], 5000)).toBeNull(); // stopped pushing
    expect(pushRate([0])).toBeNull();
  });

  it("ends with a shock, after the defibrillator charges", () => {
    vi.useFakeTimers();
    try {
      setMode("explore");
      setCondition("arrest");
      const shocks = useExplorer.getState().shocks;
      shock();
      expect(useExplorer.getState()).toMatchObject({ charging: true, condition: "arrest" });
      vi.advanceTimersByTime(2000);
      expect(useExplorer.getState()).toMatchObject({ charging: false, condition: "scanned", shocks: shocks + 1 });
      shock(); // nothing to shock in a beating heart
      expect(useExplorer.getState().charging).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a heart attack", () => {
  it("starts its clock, which runs on until the artery is opened", () => {
    vi.useFakeTimers();
    try {
      setMode("explore");
      setCondition("attack");
      const { attackAt } = useExplorer.getState();
      expect(attackAt).not.toBeNull();
      openArtery();
      expect(useExplorer.getState()).toMatchObject({ reopening: true, condition: "attack" });
      vi.advanceTimersByTime(2000);
      expect(useExplorer.getState()).toMatchObject({ reopening: false, condition: "scanned", attackAt: null });
      expect(useExplorer.getState().reopenedAfter).not.toBeNull();
      setCondition("weak");
      expect(useExplorer.getState().reopenedAfter).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("showing oxygen", () => {
  it("colors the blood, names it and lets it flow, with the rest faded", () => {
    setMode("explore");
    setOxygen("teaching");
    const state = useExplorer.getState();
    expect(state).toMatchObject({ oxygen: "teaching", look: "color", flow: true });
    expect(state.focus).toEqual(expect.arrayContaining(["aorta", "pulmonary_artery", "left_atrium", "right_ventricle"]));
    expect(state.focus).not.toContain("myocardium");
    expect(state.labelKeys).toEqual(state.focus);
  });

  it("goes away with the realistic look, or when the scene resets", () => {
    setMode("explore");
    setOxygen("true");
    setLook("real");
    expect(useExplorer.getState()).toMatchObject({ oxygen: null, focus: null, labelKeys: null, look: "real" });
    setOxygen("teaching");
    setMode("explore");
    expect(useExplorer.getState().oxygen).toBeNull();
  });
});

describe("operating", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setMode("operate");
  });
  afterEach(() => vi.useRealTimers());
  const after = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);
  const operation = () => useExplorer.getState().operation;

  it("first tells what the disease does in the body, the operation waiting until it is started", () => {
    chooseOperation("stent");
    expect(operation()).toMatchObject({ learning: true, lesson: 0 });
    pressSwitch(); // the operation's button does nothing yet
    expect(operation().dyeAt).toBeNull();
    after(90); // each part told, then the next
    expect(operation().lesson).toBe(3);
    teachDisease(1); // a part told again
    expect(operation().lesson).toBe(1);
    startOperating();
    expect(operation()).toMatchObject({ learning: false, step: 0 });
    pressSwitch();
    expect(operation().dyeAt).not.toBeNull();
  });

  it("starts with the patient's problem, and ends the operation with the heart as scanned and no stent", () => {
    expect(operation().id).toBeNull();
    chooseOperation("stent");
    expect(useExplorer.getState()).toMatchObject({ condition: "attack", monitorOpen: true, operation: { id: "stent", step: 0 } });
    setMode("explore");
    expect(useExplorer.getState()).toMatchObject({ condition: "scanned", reopenedAfter: null, operation: { id: null } });
  });

  it("opens a blocked artery: the dye shows the clot, the wire is pushed past it, the balloon inflated into the green zone", () => {
    chooseOperation("stent");
    startOperating();
    pressSwitch();
    expect(operation().dyeAt).not.toBeNull();
    after(15);
    expect(operation().step).toBe(1);
    findSpot();
    expect(operation().waiting).toBe(true);
    after(10);
    expect(operation()).toMatchObject({ step: 2, waiting: false });
    setHolding(true);
    holdFor(2);
    expect(operation().progress).toBeCloseTo(0.48);
    holdFor(3);
    after(10);
    expect(operation()).toMatchObject({ step: 3, progress: 0 });
    // Too much pressure lets the balloon down; letting go too early leaves it short.
    setHolding(true);
    holdFor(5);
    expect(operation()).toMatchObject({ holding: false, pressure: 0, tone: "bad" });
    setHolding(true);
    holdFor(1);
    setHolding(false);
    expect(operation()).toMatchObject({ step: 3, tone: "bad" });
    setHolding(true);
    holdFor(1.2);
    setHolding(false);
    expect(useExplorer.getState().reopening).toBe(true);
    after(30);
    expect(operation().step).toBe(4);
    expect(useExplorer.getState().condition).toBe("scanned");
    pressSwitch(); // the dye again: all the way down now
    after(30);
    expect(operation().doneAt).not.toBeNull();
  });

  it("fits a pacemaker that takes a slow heart to a steady 70", () => {
    chooseOperation("pacemaker");
    startOperating();
    expect(useExplorer.getState()).toMatchObject({ condition: "slow", bpm: 40 });
    for (let step = 0; step < 3; step += 1) {
      doStepForMe();
      after(15);
    }
    expect(operation().step).toBe(3);
    pressSwitch();
    expect(useExplorer.getState()).toMatchObject({ condition: "scanned", bpm: 70, operation: { paced: true } });
    after(30);
    expect(operation().doneAt).not.toBeNull();
    expect(operation().record).toBe(true); // the first time is the best so far
  });

  it("ablates: every spot of the ring scarred, once each, and the rhythm settles at the end", () => {
    chooseOperation("ablation");
    startOperating();
    expect(useExplorer.getState().condition).toBe("irregular");
    doStepForMe();
    after(15);
    burnSpot(1, 0); // not this ring's turn yet
    expect(operation().burned).toEqual([[], []]);
    for (let spot = 0; spot < SPOTS_PER_RING; spot += 1) burnSpot(0, spot);
    burnSpot(0, 0);
    expect(operation().burned[0]).toHaveLength(SPOTS_PER_RING);
    after(15);
    expect(operation().step).toBe(2);
    expect(useExplorer.getState().condition).toBe("irregular");
    for (let spot = 0; spot < SPOTS_PER_RING; spot += 1) burnSpot(1, spot);
    expect(useExplorer.getState().condition).toBe("scanned");
    after(30);
    expect(operation().doneAt).not.toBeNull();
  });
});
