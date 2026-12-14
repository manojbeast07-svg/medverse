import { useEffect, useRef, type MutableRefObject } from "react";

import { CONDITIONS } from "../data/content";
import { BREATHS_PER_MINUTE } from "../lib/breath";
import { beatFraction, ecgAt, fibrillating, fibrillation, plethAt, pressureAt } from "../lib/ecg";
import { isBeating, REDUCED_MOTION, rhythmOf, setMonitorOpen, useExplorer, type ExplorerState } from "../state/store";
import { pressed } from "../three/press";
import { HeartIcon } from "./icons";

const SECONDS = 4; // of trace across the monitor
const GAP = 14; // pixels cleared ahead of the sweep, as on a bedside monitor
const SHOCK_S = 0.12; // the shock's spike on the trace
const PRESSURE_RANGE = [50, 145]; // mmHg at the foot and the top of the pressure trace
const CPR_PRESSURE = 60; // mmHg a full chest compression pushes the pressure up to
const COLORS = {
  ecg: ["#5fe3a1", "rgba(95, 227, 161, 0.6)"],
  alarm: ["#ff6b5b", "rgba(255, 107, 91, 0.7)"],
  pressure: ["#ff5a6e", "rgba(255, 90, 110, 0.6)"],
  pleth: ["#5ad1ff", "rgba(90, 209, 255, 0.6)"],
};

type Channel = "ecg" | "pressure" | "pleth";

interface Moment {
  state: ExplorerState;
  fraction: number; // of the beat, 0 at the spike
  notch: number; // of the beat, where the squeeze ends
  sweep: number; // seconds of trace drawn so far
  shocked: number; // seconds since the last shock, or Infinity
}

/** Each trace's height now, 0 at its foot and 1 at its head, and its colour. */
const LEVELS: Record<Channel, (moment: Moment) => { level: number; color: string[] }> = {
  // Quivering atria ripple the line and lose their wave; a paced beat starts in the ventricles;
  // quivering ventricles leave only chaos; a heart attack raises the line after the spike; a shock
  // throws the line off the top and back.
  ecg: ({ state, fraction, sweep, shocked }) => {
    const rhythm = rhythmOf(state);
    const raised = CONDITIONS[state.condition].infarct ? 1 : 0;
    let level = rhythm === "quivering" ? fibrillating(sweep) : ecgAt(fraction, rhythm === "steady", raised) + (rhythm === "irregular" ? fibrillation(sweep) : 0);
    if (shocked < SHOCK_S) level = 1.4 - 2.6 * (shocked / SHOCK_S);
    // A pacemaker's beat starts with its own sharp, narrow spike, just before the heart's.
    if (state.operation.paced && (fraction > 0.97 || fraction < 0.004)) level = 1.35;
    return { level: 0.26 + 0.6 * level, color: rhythm === "quivering" ? COLORS.alarm : COLORS.ecg };
  },
  // In mmHg: the wave between this heart's lowest and highest pressure; a quivering heart makes none,
  // and only chest compressions push the pressure up.
  pressure: ({ state, fraction, notch }) => {
    const { systolic, diastolic } = CONDITIONS[state.condition].vitals;
    const mmHg = rhythmOf(state) === "quivering" ? 20 + CPR_PRESSURE * pressed.value : diastolic + (systolic - diastolic) * pressureAt(fraction, notch);
    const [foot, top] = PRESSURE_RANGE;
    return { level: 0.06 + 0.88 * Math.max(0, (mmHg - foot) / (top - foot)), color: COLORS.pressure };
  },
  pleth: ({ state, fraction, notch }) => {
    const { systolic, diastolic } = CONDITIONS[state.condition].vitals;
    const strength = Math.min(1, (systolic - diastolic) / 42); // a weaker pulse, a smaller wave
    const level = rhythmOf(state) === "quivering" ? 0.1 + 0.45 * pressed.value : 0.1 + 0.8 * strength * plethAt(fraction, notch);
    return { level, color: COLORS.pleth };
  },
};

/** One trace, drawn by the monitor's sweep. */
function Trace({ channel, canvases }: { channel: Channel; canvases: MutableRefObject<Partial<Record<Channel, HTMLCanvasElement | null>>> }) {
  return <canvas ref={(element) => void (canvases.current[channel] = element)} className={`monitor-trace ${channel}`} id={`monitor-${channel}`} />;
}

/**
 * The heart monitor, top centre: a typical ECG sweeping in time with the scan's beat, and the heart
 * rate. Opened (a click, or M) it is a bedside monitor: the arterial pressure wave and the pulse
 * oximeter's under the ECG, with blood pressure, oxygen and, while breathing, the breathing rate.
 * All of them follow What if?: the pressure falls with a weak pump, vanishes when the heart stops
 * but for each chest compression, and so on.
 */
export function Monitor() {
  const shown = useExplorer(
    (state) => isBeating(state.manifest) && Boolean(state.model) && state.mode !== "welcome" && state.mode !== "build",
  );
  const open = useExplorer((state) => state.monitorOpen);
  // An irregular or paced rhythm shows the rate of its last beat, as a bedside monitor does.
  const bpm = useExplorer((state) => (rhythmOf(state) === "steady" ? state.bpm : state.rate ?? "--"));
  const vitals = useExplorer((state) => CONDITIONS[state.condition].vitals);
  const breathing = useExplorer((state) => state.breathing);
  const spotlight = useExplorer((state) => state.spotlight === "monitor");
  // A heart in fibrillation sets off the alarm: the monitor turns red.
  const alarm = useExplorer((state) => rhythmOf(state) === "quivering");
  const besideRtx = useExplorer((state) => state.rtx !== "off");
  const canvases = useRef<Partial<Record<Channel, HTMLCanvasElement | null>>>({});
  const heart = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!shown) return;
    const ratio = window.devicePixelRatio || 1;
    const traces = (Object.entries(canvases.current) as [Channel, HTMLCanvasElement | null][]).flatMap(([channel, canvas]) => {
      const context = canvas?.getContext("2d");
      if (!canvas || !context) return [];
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
      context.lineWidth = 2 * ratio;
      context.lineJoin = context.lineCap = "round";
      context.shadowBlur = 6 * ratio;
      return [{ channel, canvas, context, previous: null as [number, number] | null }];
    });
    let frame = 0;
    let last = performance.now();
    let sweep = 0;
    let lastFraction = 1;
    let shocks = useExplorer.getState().shocks;
    let shockedAt = -Infinity; // sweep seconds when the last shock came

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const state = useExplorer.getState();
      const { model, manifest, playing } = state;
      if (!model || !manifest || !playing) {
        for (const trace of traces) trace.previous = null; // the traces wait while the beat is paused
        return;
      }
      sweep += dt;
      if (state.shocks !== shocks) {
        shocks = state.shocks;
        shockedAt = sweep;
      }
      const timing = manifest.function.left_ventricle;
      const fraction = beatFraction(model.momentNow, model.phases, timing?.ed_phase ?? 0);
      const notch = timing ? beatFraction(timing.es_phase, model.phases, timing.ed_phase) : 0.35;
      const moment: Moment = { state, fraction, notch, sweep, shocked: sweep - shockedAt };
      for (const trace of traces) {
        const { canvas, context } = trace;
        const { width, height } = canvas;
        const x = ((sweep % SECONDS) / SECONDS) * width;
        const { level, color } = LEVELS[trace.channel](moment);
        const y = height * (1 - level);
        context.strokeStyle = color[0];
        context.shadowColor = color[1];
        const gap = GAP * ratio;
        context.clearRect(x, 0, gap, height);
        if (x + gap > width) context.clearRect(0, 0, x + gap - width, height);
        if (trace.previous && x > trace.previous[0]) {
          context.beginPath();
          context.moveTo(trace.previous[0], trace.previous[1]);
          context.lineTo(x, y);
          context.stroke();
        }
        trace.previous = [x, y];
      }
      const quivering = rhythmOf(state) === "quivering";
      if (fraction < lastFraction && !quivering) {
        // A new beat: the heart on the monitor pulses with the spike.
        if (!REDUCED_MOTION) heart.current?.animate([{ transform: "scale(1.4)" }, { transform: "scale(1)" }], { duration: 320, easing: "ease-out" });
      }
      lastFraction = fraction;
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [shown, open]);

  if (!shown) return null;
  const pulse = vitals.systolic > 0;
  const mean = Math.round(vitals.diastolic + (vitals.systolic - vitals.diastolic) / 3);
  return (
    <button
      type="button"
      className={`monitor panel${open ? " open" : ""}${spotlight ? " spotlight" : ""}${alarm ? " alarm" : ""}${besideRtx ? " beside-rtx" : ""}`}
      id="monitor"
      aria-expanded={open}
      aria-label={
        alarm
          ? "Heart monitor: alarm, the heart is quivering without beating"
          : `Heart monitor: ${bpm} beats a minute${open ? `, blood pressure ${vitals.systolic} over ${vitals.diastolic}, oxygen ${vitals.oxygen}%` : ""}. ${open ? "Show less" : "Show the whole bedside monitor"}`
      }
      title={open ? "Click for the heart rate only" : "Click for the whole bedside monitor: pressure and oxygen too"}
      onClick={() => setMonitorOpen(!open)}
    >
      {open ? (
        <span className="monitor-grid">
          <Trace channel="ecg" canvases={canvases} />
          <span className="vital ecg">
            <small>HR</small>
            <span className="data" id="monitor-bpm">{bpm}</span>
          </span>
          <Trace channel="pressure" canvases={canvases} />
          <span className="vital pressure">
            <small>BP mmHg</small>
            <span className="data" id="monitor-bp">{pulse ? `${vitals.systolic}/${vitals.diastolic}` : "--/--"}</span>
            {pulse && <small>({mean})</small>}
          </span>
          <Trace channel="pleth" canvases={canvases} />
          <span className="vital pleth">
            <small>SpO₂ %</small>
            <span className="data" id="monitor-spo2">{pulse ? vitals.oxygen : "--"}</span>
            <small>RR {breathing ? BREATHS_PER_MINUTE : "--"}</small>
          </span>
        </span>
      ) : (
        <>
          <span className="monitor-rate">
            <span className="monitor-heart" ref={heart}>
              <HeartIcon />
            </span>
            <span className="data" id="monitor-bpm">
              {bpm}
            </span>
            <small>bpm</small>
          </span>
          <Trace channel="ecg" canvases={canvases} />
        </>
      )}
    </button>
  );
}
