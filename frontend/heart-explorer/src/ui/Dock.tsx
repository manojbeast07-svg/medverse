import { useEffect, useRef } from "react";

import { ALL_LAYERS, lightWord } from "../data/content";
import { beatStage, extremes } from "../lib/beat";
import { squeezedVolumes, squeezeOf } from "../lib/conditions";
import {
  closeScan,
  isBeating,
  openScan,
  resetView,
  rhythmOf,
  setBpm,
  setBreathing,
  setCut,
  setExplode,
  setFlow,
  setLight,
  setLook,
  setMeasuring,
  setNames,
  setOutline,
  setOxygen,
  setPlaying,
  setRide,
  setWhatIf,
  showScan3d,
  showToast,
  toggleLayer,
  useExplorer,
} from "../state/store";
import { PlayPauseIcon } from "./icons";
import { scrubHandlers } from "./scrub";

export function Slider(props: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  output: string;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="slider" htmlFor={props.id}>
      <span>
        {props.label} <output id={`${props.id}-out`}>{props.output}</output>
      </span>
      <input
        id={props.id}
        type="range"
        min={props.min}
        max={props.max}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </label>
  );
}

/** The main pump's volume through one beat, with where the beat is now; drag it to move through the beat. */
function BeatStrip() {
  const scanned = useExplorer((state) => state.manifest?.structures.find((structure) => structure.key === "left_ventricle")?.volumes_ml);
  const timing = useExplorer((state) => state.manifest?.function.left_ventricle);
  const phase = useExplorer((state) => state.phase);
  const squeeze = useExplorer((state) => squeezeOf(state.condition, "left_ventricle"));
  if (!scanned || scanned.length < 2) return null;
  const volumes = squeezedVolumes(scanned, timing?.ed_phase ?? 0, squeeze);
  const width = 150;
  const height = 30;
  const pad = 5;
  // On the scan's own scale, so a weaker squeeze shows as a shallower line.
  const low = Math.min(...scanned);
  const span = Math.max(Math.max(...scanned) - low, 1);
  const x = (i: number) => pad + (i / (volumes.length - 1)) * (width - 2 * pad);
  const y = (v: number) => pad + (1 - (v - low) / span) * (height - 2 * pad);
  const stage = beatStage(phase, volumes.length, extremes(volumes, timing));
  return (
    <div className="beat" title="How full the main pump is through one beat. Drag along it to move through the beat.">
      <span>
        Heartbeat <output id="beat-stage">{stage}</output>
      </span>
      <svg
        className="beat-strip"
        id="beat-strip"
        viewBox={`0 0 ${width} ${height}`}
        role="slider"
        tabIndex={0}
        aria-label="Moment in the heartbeat"
        aria-valuemin={1}
        aria-valuemax={volumes.length}
        aria-valuenow={phase + 1}
        aria-valuetext={stage}
        {...scrubHandlers(volumes.length, { left: pad, right: pad, width })}
      >
        <polyline points={volumes.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} className="trace" />
        <line x1={x(phase)} x2={x(phase)} y1={2} y2={height - 2} className="playhead" />
        <circle cx={x(phase)} cy={y(volumes[phase] ?? volumes[0])} r={3.5} className="marker" />
      </svg>
    </div>
  );
}

const percent = (value: number) => (value < 0.01 ? "off" : `${Math.round(value * 100)}%`);

/** The controls along the bottom: heartbeat, the playful sliders, the look and what to show. */
export function Dock() {
  const playing = useExplorer((state) => state.playing);
  const bpm = useExplorer((state) => state.bpm);
  const cut = useExplorer((state) => state.cut.value);
  const explode = useExplorer((state) => state.explode.value);
  const light = useExplorer((state) => state.light);
  const look = useExplorer((state) => state.look);
  const layers = useExplorer((state) => state.layers);
  const names = useExplorer((state) => state.names);
  const scanOpen = useExplorer((state) => state.scan.open);
  const flow = useExplorer((state) => state.flow);
  // A scan of one moment has no heartbeat to play or time.
  const beating = useExplorer((state) => isBeating(state.manifest));
  const scan3d = useExplorer((state) => state.scan3d);
  const outline = useExplorer((state) => state.outline);
  const measuring = useExplorer((state) => state.measuring);
  const exploring = useExplorer((state) => state.mode === "explore");
  const whatIf = useExplorer((state) => state.whatIf);
  const ride = useExplorer((state) => state.ride);
  const breathing = useExplorer((state) => state.breathing);
  const oxygen = useExplorer((state) => state.oxygen);
  const condition = useExplorer((state) => state.condition);
  const paced = useExplorer((state) => rhythmOf(state) === "paced");
  const dock = useRef<HTMLElement>(null);

  // Captions sit just above the controls, however many rows the controls wrap into.
  useEffect(() => {
    const element = dock.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty("--dock-space", `${element.offsetHeight + 24}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.setProperty("--dock-space", "20px"); // no controls below: cards sit at the bottom
    };
  }, []);

  return (
    <footer className="dock panel" id="dock" ref={dock}>
      {beating && (
        <>
          <button className="play" id="play" aria-pressed={playing} onClick={() => setPlaying(!playing)}>
            <PlayPauseIcon playing={playing} />
            <span>{playing ? "Pause" : "Play"}</span>
          </button>
          <Slider id="bpm" label="Heart rate" value={bpm} min={30} max={150} output={paced ? "your taps" : `${bpm} bpm`} onChange={setBpm} disabled={paced} />
          <BeatStrip />
        </>
      )}
      <Slider id="cut" label="Look inside" value={Math.round(cut * 100)} min={0} max={100} output={percent(cut)} onChange={(value) => setCut(value / 100)} />
      <Slider id="explode" label="Take apart" value={Math.round(explode * 100)} min={0} max={100} output={percent(explode)} onChange={(value) => setExplode(value / 100)} />
      <Slider id="light" label="Light" value={light} min={-180} max={180} output={lightWord(light)} onChange={setLight} />
      <div className="segmented" role="group" aria-label="Look">
        <button id="look-real" aria-pressed={look === "real"} onClick={() => setLook("real")}>
          Realistic
        </button>
        <button id="look-color" aria-pressed={look === "color"} onClick={() => setLook("color")}>
          Colored
        </button>
      </div>
      <div className="chips" role="group" aria-label="Show">
        {ALL_LAYERS.map((layer) => (
          <button key={layer} className="chip" data-layer={layer} aria-pressed={layers.includes(layer)} onClick={() => toggleLayer(layer)}>
            {layer}
          </button>
        ))}
        <button className="chip" id="names" aria-pressed={names} onClick={() => setNames(!names)}>
          Names
        </button>
        <button className="chip" id="flow-toggle" aria-pressed={flow} onClick={() => setFlow(!flow)}>
          Blood flow
        </button>
        <button
          className="chip"
          id="oxygen-toggle"
          aria-pressed={oxygen !== null}
          title="Which blood carries oxygen: oxygen-rich in red, oxygen-poor in blue"
          onClick={() => setOxygen(oxygen ? null : "teaching")}
        >
          Oxygen
        </button>
        {exploring && (
          <button
            className="chip"
            id="ride-toggle"
            aria-pressed={ride}
            title="The camera rides along with one blood cell on its loop through the heart and lungs"
            onClick={() => setRide(!ride)}
          >
            Ride along
          </button>
        )}
        {beating && (
          <button
            className="chip"
            id="outline-toggle"
            aria-pressed={outline}
            title="An outline of the heart at its fullest, to see how far it squeezes"
            onClick={() => setOutline(!outline)}
          >
            Full-size outline
          </button>
        )}
        <button
          className="chip"
          id="breath-toggle"
          aria-pressed={breathing}
          title="The lungs fill and empty and the heart rides with the breath: an illustration, as the scan was taken holding a breath"
          onClick={() => setBreathing(!breathing)}
        >
          Breathing
        </button>
        <button className="chip" id="scan-toggle" aria-pressed={scanOpen} onClick={() => (scanOpen ? closeScan() : void openScan())}>
          CT slices
        </button>
        <button className="chip" id="scan3d-toggle" aria-pressed={scan3d} onClick={() => void showScan3d(!scan3d)}>
          CT in 3D
        </button>
        {exploring && beating && (
          <button
            className="chip"
            id="whatif-toggle"
            aria-pressed={whatIf || condition !== "scanned"}
            title="See how this heart would beat with a common heart problem"
            onClick={() => setWhatIf(!whatIf)}
          >
            What if?
          </button>
        )}
        {exploring && (
          <button
            className="chip"
            id="measure-toggle"
            aria-pressed={measuring}
            title="Click two points on the anatomy to measure the distance between them"
            onClick={() => {
              setMeasuring(!measuring);
              if (!measuring) showToast("Click two points on the anatomy to measure between them");
            }}
          >
            Measure
          </button>
        )}
        <button className="chip" id="reset" onClick={resetView}>
          Reset view
        </button>
      </div>
    </footer>
  );
}
