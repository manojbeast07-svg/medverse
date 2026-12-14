import { useEffect, useState } from "react";

import { isBeating, setMode, useExplorer } from "../state/store";
import { PatientPicker } from "./PatientPicker";

/** The opening screen: what this is, the loading progress, and the two ways in. */
export function Welcome() {
  const load = useExplorer((state) => state.load);
  const ready = useExplorer((state) => Boolean(state.model));
  const description = useExplorer((state) => state.manifest?.description);
  const beating = useExplorer((state) => isBeating(state.manifest));
  const percent = Math.round(load.progress * 100);
  return (
    <div className="welcome" id="welcome">
      <div className="welcome-inner">
        <p className="eyebrow">MedVerse XR · interactive demo</p>
        <h1>A real heart, rebuilt by AI</h1>
        <p className="lead">
          This 3D heart was reconstructed automatically from a patient's CT scan.{" "}
          {beating
            ? "Watch it beat, follow its blood from a breath of air, see what the AI measured, and operate on it yourself."
            : "Look inside it, take it apart, and see what the AI measured."}
        </p>
        <PatientPicker id="welcome-patient" className="large" />
        <div className="progress" role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <span style={{ width: `${percent}%` }} />
        </div>
        <p className={load.failed ? "bad" : "muted"} id="load-text">
          {load.text}
        </p>
        <div className="actions">
          <button className="button primary" id="start-tour" disabled={!ready} onClick={() => setMode("tour")}>
            Start the guided tour
          </button>
          <button className="button" id="start-explore" disabled={!ready} onClick={() => setMode("explore")}>
            Explore on my own
          </button>
          <button className="button" id="start-build" disabled={!ready} onClick={() => setMode("build")}>
            Play the puzzle
          </button>
          {beating && (
            <button className="button" id="start-operate" disabled={!ready} onClick={() => setMode("operate")}>
              Perform an operation
            </button>
          )}
        </div>
        <p className="fineprint">
          {description
            ? `Data: ${description} Shown for demonstration only, not for diagnosis.`
            : "Public research data from the SlicerHeart project. For demonstration only, not for diagnosis."}
        </p>
      </div>
    </div>
  );
}

const SHORTCUTS = [
  ["→ ←", "Next or previous tour step; while exploring, step through the heartbeat"],
  ["Space", "Pause or play the heartbeat"],
  ["L", "Switch between realistic and colored"],
  ["N", "Show or hide names"],
  ["P", "Play or pause the tour by itself"],
  ["B", "Show or hide the blood flow"],
  ["O", "Outline of the heart at its fullest, to see the squeeze"],
  ["C", "Show or hide the CT slices"],
  ["V", "Show the CT in 3D, or the model again"],
  ["M", "The whole bedside monitor: blood pressure and oxygen too, or the heart rate only"],
  ["W", "What if? The heart weak, racing, slow or irregular, or paced by you, while exploring"],
  ["T", "Set off a beat while you are the pacemaker, or push on the chest when the heart has stopped"],
  ["R", "Reset the view"],
  ["F", "Full screen"],
  ["D", "Presenter pen: draw on the screen; Esc puts it down"],
];

export function KeysHelp() {
  const open = useExplorer((state) => state.keysOpen);
  if (!open) return null;
  return (
    <aside className="keys panel" id="keys">
      <p className="eyebrow">Keyboard shortcuts</p>
      <dl>
        {SHORTCUTS.map(([keys, action]) => (
          <div key={keys}>
            <dt>{keys}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

/** While another patient loads, the current one stays on screen under this note. */
export function SwitchingNote() {
  const switching = useExplorer((state) => state.switching);
  const load = useExplorer((state) => state.load);
  if (!switching) return null;
  return (
    <div className="switching panel" role="status">
      <span>{load.text}</span>
      <div className="progress">
        <span style={{ width: `${Math.round(load.progress * 100)}%` }} />
      </div>
    </div>
  );
}

export function Toast() {
  const toast = useExplorer((state) => state.toast);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!toast) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 2200);
    return () => clearTimeout(timer);
  }, [toast]);
  return (
    <div className={`toast${visible ? " show" : ""}`} role="status">
      {toast?.text}
    </div>
  );
}
