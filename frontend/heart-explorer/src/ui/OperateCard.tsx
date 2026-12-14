import { useEffect, useState } from "react";

import { CONDITIONS, OPERATIONS, type OperationId } from "../data/content";
import {
  BALLOON,
  chooseOperation,
  doStepForMe,
  pressSwitch,
  setHolding,
  setXray,
  SPOTS_PER_RING,
  startOperating,
  teachDisease,
  useExplorer,
} from "../state/store";
import { viewAngle } from "../three/CameraRig";

const ORDER: OperationId[] = ["stent", "pacemaker", "ablation"];
const GAUGE_TOP = 20; // atmospheres across the pressure gauge

const clock = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** A button to hold down: by pointer, or by Space or Enter while it has the focus. */
function HoldButton({ label }: { label: string }) {
  const holding = useExplorer((state) => state.operation.holding);
  return (
    <button
      className={`button primary hold${holding ? " held" : ""}`}
      id="operate-hold"
      aria-pressed={holding}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setHolding(true);
      }}
      onPointerUp={() => setHolding(false)}
      onPointerCancel={() => setHolding(false)}
      onLostPointerCapture={() => setHolding(false)}
      onKeyDown={(event) => {
        if ((event.key === " " || event.key === "Enter") && !event.repeat) {
          event.preventDefault();
          setHolding(true);
        }
      }}
      onKeyUp={(event) => (event.key === " " || event.key === "Enter") && setHolding(false)}
    >
      {label}
    </button>
  );
}

/** The balloon's pressure: a gauge with its green zone, and the needle where the pressure is. */
function Gauge() {
  const pressure = useExplorer((state) => state.operation.pressure);
  const at = (atmospheres: number) => `${(100 * atmospheres) / GAUGE_TOP}%`;
  return (
    <div className="gauge" role="meter" aria-label="Balloon pressure" aria-valuemin={0} aria-valuemax={GAUGE_TOP} aria-valuenow={Math.round(pressure)}>
      <div className="gauge-track">
        <span className="gauge-green" style={{ left: at(BALLOON.enough), width: at(BALLOON.most - BALLOON.enough) }} />
        <span className="gauge-fill" style={{ width: at(Math.min(GAUGE_TOP, pressure)) }} />
      </div>
      <div className="gauge-scale">
        <span>0</span>
        <span className="data" id="operate-pressure">
          {pressure.toFixed(1)} atm
        </span>
        <span>{GAUGE_TOP}</span>
      </div>
    </div>
  );
}

/**
 * The X-ray screen's corner: what it is, and the view's angle as a cath lab names it (left or right
 * anterior oblique, cranial or caudal), changing as the heart is turned.
 */
export function XrayHud() {
  const [angle, setAngle] = useState({ left: 0, above: 0 });
  useEffect(() => {
    const timer = window.setInterval(() => setAngle({ left: Math.round(viewAngle.left), above: Math.round(viewAngle.above) }), 200);
    return () => window.clearInterval(timer);
  }, []);
  const side = angle.left === 0 ? "AP" : `${angle.left > 0 ? "LAO" : "RAO"} ${Math.abs(angle.left)}°`;
  const tilt = angle.above === 0 ? "" : ` · ${angle.above > 0 ? "CRA" : "CAU"} ${Math.abs(angle.above)}°`;
  return (
    <div className="xray-hud" id="xray-hud" aria-live="off">
      <span>X-ray · fluoroscopy</span>
      <span className="data" id="xray-angle">
        {side}
        {tilt}
      </span>
    </div>
  );
}

/**
 * Before the operation, what the disease does in the body: what goes wrong, what happens, why it
 * matters and how the operation helps, the part being told lit up. A click on a part tells it again.
 */
function DiseaseCard({ id }: { id: OperationId }) {
  const lesson = useExplorer((state) => state.operation.lesson);
  const spec = OPERATIONS[id];
  return (
    <section className="story operate disease panel" id="operate" aria-live="polite">
      <p className="eyebrow">
        {spec.disease} · what happens in the body
      </p>
      <h2 id="disease-title">{spec.disease}</h2>
      <ol className="lessons" id="disease-lessons">
        {spec.body.map((part, index) => (
          <li key={part.title} className={index === lesson ? "now" : index < lesson ? "told" : ""}>
            <button className="lesson" onClick={() => teachDisease(index)} title="Tell this again">
              <strong>{part.title}</strong>
              <span>{part.text}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="story-nav">
        <button className="button" id="operate-choose" onClick={() => chooseOperation(null)}>
          Choose another
        </button>
        <button className="button primary" id="operate-start" onClick={startOperating}>
          Start the operation: {spec.name.toLowerCase()}
        </button>
      </div>
    </section>
  );
}

/** The patient's vitals before the operation and now: heart rate, blood pressure, oxygen. */
function Outcome({ id }: { id: OperationId }) {
  const bpm = useExplorer((state) => state.bpm);
  const condition = useExplorer((state) => state.condition);
  const after = { bpm, ...CONDITIONS[condition].vitals };
  const before = { bpm: CONDITIONS[OPERATIONS[id].condition].bpm, ...CONDITIONS[OPERATIONS[id].condition].vitals };
  const rows: [string, string, string][] = [
    ["Heart rate", `${before.bpm}`, `${after.bpm} bpm`],
    ["Blood pressure", `${before.systolic}/${before.diastolic}`, `${after.systolic}/${after.diastolic} mmHg`],
    ["Oxygen", `${before.oxygen}`, `${after.oxygen}%`],
  ];
  return (
    <table className="outcome" id="operate-outcome">
      <thead>
        <tr>
          <th />
          <th>Before</th>
          <th>After</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, was, now]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td className="data">{was}</td>
            <td className="data">{now}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * "Operate", on the left: choose one of three patients, then do their operation step by step, the
 * card saying what to do; the heart monitor shows it working.
 */
export function OperateCard() {
  const operation = useExplorer((state) => state.operation);
  const xray = useExplorer((state) => state.xray);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!operation.id || operation.doneAt !== null) return;
    const timer = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(timer);
  }, [operation.id, operation.doneAt]);

  if (!operation.id) {
    return (
      <section className="story operate panel" id="operate" aria-live="polite">
        <p className="eyebrow">Operate · choose a patient</p>
        <h2>Which heart will you fix?</h2>
        <div className="cases">
          {ORDER.map((id) => (
            <button
              key={id}
              className="case"
              id={`operate-${id}`}
              onClick={() => chooseOperation(id)}
            >
              <strong>{OPERATIONS[id].disease}</strong>
              <span className="case-name">{OPERATIONS[id].name}</span>
              <small>{OPERATIONS[id].about}</small>
            </button>
          ))}
        </div>
        <p className="note">An illustration of how these operations work, simplified, for learning: not medical advice.</p>
      </section>
    );
  }

  if (operation.learning) return <DiseaseCard id={operation.id} />;
  const spec = OPERATIONS[operation.id];
  const done = operation.step >= spec.steps.length;
  const step = spec.steps[operation.step];
  const task = step?.task;
  const next = ORDER[(ORDER.indexOf(operation.id) + 1) % ORDER.length];
  return (
    <section className="story operate panel" id="operate" aria-live="polite">
      <p className="eyebrow story-eyebrow">
        <span>
          {spec.disease} · {spec.name}
        </span>
        <span className="data" id="operate-clock">
          {clock((operation.doneAt ?? now) - operation.startedAt)}
        </span>
      </p>
      <ol className="operate-steps" aria-label="Steps">
        {spec.steps.map((each, index) => (
          <li key={each.title} className={index < operation.step ? "done" : index === operation.step ? "now" : ""}>
            {each.title}
          </li>
        ))}
      </ol>
      <h2 id="operate-title">{done ? "Operation complete" : step.title}</h2>
      <p id="operate-text">{done ? spec.outcome : operation.waiting ? step.done : step.say}</p>
      {done && (
        <>
          <Outcome id={operation.id} />
          <p className={operation.record ? "feedback good" : "note"} id="operate-time">
            Done in <span className="data">{clock(operation.doneAt! - operation.startedAt)}</span>
            {operation.record
              ? operation.best === null
                ? ": your first time. Can you beat it?"
                : ": a new best!"
              : ` · your best ${clock(operation.best ?? 0)}`}
          </p>
        </>
      )}
      {!done && !operation.waiting && task && (
        <div className="operate-task">
          {task.kind === "find" && <p className="hint-line">Click the glowing ring on the heart.</p>}
          {task.kind === "burn" && operation.burned[task.ring].length === 0 && <p className="hint-line">The yellow flickers are the stray sparks.</p>}
          {task.kind === "advance" && (
            <>
              <div className="progress" aria-label="How far in">
                <span style={{ width: `${Math.round(100 * operation.progress)}%` }} />
              </div>
              <HoldButton label="Hold to push it in" />
            </>
          )}
          {task.kind === "inflate" && (
            <>
              <Gauge />
              <HoldButton label="Hold to inflate" />
            </>
          )}
          {task.kind === "burn" && (
            <p className="hint-line">
              Spots scarred: <span className="data">{operation.burned[task.ring].length}</span> of {SPOTS_PER_RING}. Click each glowing spot.
            </p>
          )}
          {task.kind === "switch" && (
            <button className="button primary" id="operate-switch" onClick={pressSwitch}>
              {task.button}
            </button>
          )}
        </div>
      )}
      {operation.feedback && <p className={`feedback ${operation.tone}`}>{operation.feedback}</p>}
      <div className="story-nav">
        {done ? (
          <>
            <button className="button" id="operate-choose" onClick={() => chooseOperation(null)}>
              Choose another
            </button>
            <button className="button primary" id="operate-next" onClick={() => chooseOperation(next)}>
              Next: {OPERATIONS[next].name}
            </button>
          </>
        ) : (
          <>
            <button className="button" id="operate-choose" onClick={() => chooseOperation(null)}>
              Choose another
            </button>
            <button className="button" id="operate-skip" disabled={operation.waiting} onClick={doStepForMe}>
              Do it for me
            </button>
          </>
        )}
        <button
          className="button xray-toggle"
          id="operate-xray"
          aria-pressed={xray}
          title={xray ? "Back to the colour view" : "See it on the X-ray screen, as the doctor does"}
          onClick={() => setXray(!xray)}
        >
          X-ray
        </button>
      </div>
    </section>
  );
}
