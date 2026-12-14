import { useEffect, useRef } from "react";

import { analogy, INFO } from "../data/content";
import type { Manifest, VentricleFunction } from "../data/types";
import { beatStage, extremes, type Extremes } from "../lib/beat";
import { squeezedFunction, squeezedVolumes, squeezeOf } from "../lib/conditions";
import { select, setPlaying, showMoment, useExplorer } from "../state/store";
import { CloseIcon } from "./icons";
import { scrubHandlers } from "./scrub";

/** The volume through the beat; with a heart condition, on the scale of the scan's own, which shows faintly behind. */
function VolumeChart({ volumes, scanned, phase, moments }: { volumes: number[]; scanned: number[]; phase: number; moments: Extremes }) {
  const width = 320;
  const height = 110;
  const pad = { left: 34, right: 8, top: 10, bottom: 20 };
  const low = Math.min(...volumes);
  const high = Math.max(...volumes);
  const bottom = Math.min(...scanned);
  const span = Math.max(Math.max(...scanned) - bottom, 1);
  const x = (i: number) => pad.left + (i / (volumes.length - 1)) * (width - pad.left - pad.right);
  const y = (v: number) => pad.top + (1 - (v - bottom) / span) * (height - pad.top - pad.bottom);
  const trace = (values: number[]) => values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const line = trace(volumes);
  const floor = height - pad.bottom;
  return (
    <svg
      className="chart scrub"
      id="volume-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="slider"
      tabIndex={0}
      aria-label="Volume through one heartbeat: drag along it to move through the beat"
      aria-valuemin={1}
      aria-valuemax={volumes.length}
      aria-valuenow={phase + 1}
      aria-valuetext={`${(volumes[phase] ?? volumes[0]).toFixed(0)} mL, ${beatStage(phase, volumes.length, moments)}`}
      {...scrubHandlers(volumes.length, { left: pad.left, right: pad.right, width })}
    >
      <line x1={pad.left} x2={width - pad.right} y1={y(high)} y2={y(high)} className="gridline" />
      <line x1={pad.left} x2={width - pad.right} y1={y(low)} y2={y(low)} className="gridline" />
      {scanned !== volumes && <polyline points={trace(scanned)} className="trace scanned" />}
      <polygon points={`${x(0)},${floor} ${line} ${x(volumes.length - 1)},${floor}`} className="area" />
      <polyline points={line} className="trace" />
      <line x1={x(phase)} x2={x(phase)} y1={pad.top} y2={floor} className="playhead" />
      <circle cx={x(phase)} cy={y(volumes[phase] ?? volumes[0])} r={4.5} className="marker" />
      <text x={pad.left - 6} y={y(high) + 4} textAnchor="end">{high.toFixed(0)}</text>
      <text x={pad.left - 6} y={y(low) + 4} textAnchor="end">{low.toFixed(0)}</text>
      <text x={pad.left} y={height - 4}>one heartbeat →</text>
      <text x={width - pad.right} y={height - 4} textAnchor="end">mL</text>
    </svg>
  );
}

/** Jump to the beat's fullest or emptiest moment, or play it again. */
function Moments({ moments }: { moments: Extremes }) {
  const playing = useExplorer((state) => state.playing);
  return (
    <div className="moments">
      <button className="chip" id="moment-full" onClick={() => showMoment(moments.full)}>
        Show it full
      </button>
      <button className="chip" id="moment-squeezed" onClick={() => showMoment(moments.squeezed)}>
        Show it squeezed
      </button>
      <button className="chip" id="moment-play" aria-pressed={playing} onClick={() => setPlaying(!playing)}>
        {playing ? "Pause" : "Play"}
      </button>
    </div>
  );
}

function PumpGauge({ ventricle, left, scanned }: { ventricle: VentricleFunction; left: boolean; scanned: number | null }) {
  const ef = ventricle.ejection_fraction_percent;
  const showPump = useExplorer((state) => state.showPump);
  const gauge = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showPump) gauge.current?.scrollIntoView({ block: "nearest" });
  }, [showPump]);
  return (
    <div className="pump" id="pump" ref={gauge}>
      <p className="eyebrow">Pumping strength (ejection fraction)</p>
      <p className="pump-value">
        <strong id="pump-value">{Math.round(ef)}%</strong>
        <span>{ventricle.stroke_volume_ml.toFixed(0)} mL leaves with each beat</span>
      </p>
      <div className="pump-bar">
        {left && <span className="typical" />}
        {scanned !== null && <span className="marker scanned" style={{ left: `${Math.min(100, scanned)}%` }} title={`As scanned: ${Math.round(scanned)}%`} />}
        <span className="marker" style={{ left: `${Math.min(100, ef)}%` }} />
      </div>
      <p className="pump-scale">
        <span>0%</span>
        <span>{scanned !== null ? `As scanned: ${Math.round(scanned)}%` : left ? "Typical adults: 50 to 70%" : "Right side"}</span>
        <span>100%</span>
      </p>
      <p className="note">A research measurement from public data, shown to explain the idea. It is not a diagnosis.</p>
    </div>
  );
}

/** Plain-language details of the selected part, with its volume through the heartbeat. */
export function OrganCard() {
  const selected = useExplorer((state) => state.selected);
  const model = useExplorer((state) => state.model);
  const manifest = useExplorer((state) => state.manifest);
  const phase = useExplorer((state) => state.phase);
  const condition = useExplorer((state) => state.condition);
  const part = selected ? model?.parts.get(selected) : undefined;
  if (!part || !manifest) return null;

  const { info } = part;
  const plain = INFO[info.key] ?? { name: info.name, text: "" };
  // With a heart condition, what the part would hold through the beat squeezing as it does now.
  const squeeze = squeezeOf(condition, info.key);
  const rest = manifest.function.left_ventricle?.ed_phase ?? 0;
  const volumes = info.volumes_ml && squeezedVolumes(info.volumes_ml, rest, squeeze);
  const scannedVolumes = info.volumes_ml;
  const full = volumes ? Math.max(...volumes) : info.volume_ml;
  const scanned = manifest.function[info.key as keyof Manifest["function"]];
  const ventricle = scanned && squeezedFunction(scanned, squeeze);
  const moments = volumes ? extremes(volumes, ventricle) : null;
  const facts: [string, string][] =
    volumes && moments
      ? [
          [`Right now, ${beatStage(phase, volumes.length, moments)}`, `${(volumes[phase] ?? volumes[0]).toFixed(0)} mL`],
          ["Full", `${Math.max(...volumes).toFixed(0)} mL`],
          ["Squeezed", `${Math.min(...volumes).toFixed(0)} mL`],
          ["Change", `${(Math.max(...volumes) - Math.min(...volumes)).toFixed(0)} mL`],
        ]
      : [["Size", `${info.volume_ml.toFixed(0)} mL`]];

  return (
    <aside className="card panel" id="card">
      <button className="close" id="card-close" aria-label="Close details" onClick={() => select(null)}>
        <CloseIcon />
      </button>
      <p className="eyebrow">{part.layer}</p>
      <h2 id="card-title">{plain.name}</h2>
      {plain.name.toLowerCase() !== info.name.toLowerCase() && <p className="technical">Medical name: {info.name}</p>}
      <p>{plain.text}</p>
      <dl className="facts">
        {facts.map(([label, value], i) => (
          <div key={i}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="analogy" id="card-analogy">
        {volumes ? "When full, it holds" : "It takes up"} about {analogy(full)}.
      </p>
      {volumes && scannedVolumes && moments && (
        <>
          <VolumeChart volumes={volumes} scanned={scannedVolumes} phase={phase} moments={moments} />
          <p className="note">Drag along the line to move through one beat.</p>
          <Moments moments={moments} />
        </>
      )}
      {ventricle && scanned && (
        <PumpGauge ventricle={ventricle} left={info.key === "left_ventricle"} scanned={squeeze === 1 ? null : scanned.ejection_fraction_percent} />
      )}
    </aside>
  );
}
