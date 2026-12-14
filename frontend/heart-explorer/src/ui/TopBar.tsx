import { useEffect, useState } from "react";

import { isBeating, setMode, setPen, setRecording, setRtx, showToast, toggleKeys, useExplorer } from "../state/store";
import { capture } from "../three/Capture";
import { toggleFullscreen } from "./fullscreen";
import { CameraIcon, FullscreenIcon, HeartIcon, KeyboardIcon, PenIcon, RecordIcon } from "./icons";
import { canSave } from "./save";
import { PatientPicker } from "./PatientPicker";

const MODES = [
  ["tour", "Tour"],
  ["explore", "Explore"],
  ["build", "Puzzle"],
  ["operate", "Operate"],
  ["quiz", "Quiz"],
] as const;

export function TopBar() {
  const title = useExplorer((state) => state.manifest?.title ?? "Built by AI from a CT scan");
  const mode = useExplorer((state) => state.mode);
  const ready = useExplorer((state) => Boolean(state.model));
  const several = useExplorer((state) => state.patients.length > 1);
  const beating = useExplorer((state) => isBeating(state.manifest)); // the operations change how the heart beats
  const pen = useExplorer((state) => state.pen);
  const recording = useExplorer((state) => state.recording);
  const rtx = useExplorer((state) => state.rtx);
  const rtxAvailable = useExplorer((state) => state.rtxAvailable);
  // Saving needs a view that can hand the viewer a file; the buttons stay hidden until that is known.
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void canSave().then(setSaving);
  }, []);
  return (
    <header className="topbar">
      <div className="brand panel">
        <HeartIcon />
        <div>
          <strong>Heart Explorer</strong>
          {several ? <PatientPicker id="patient" /> : <span>{title}</span>}
        </div>
      </div>
      <nav className="modes panel" aria-label="Mode">
        {MODES.filter(([value]) => beating || value !== "operate").map(([value, label]) => (
          <button key={value} id={`mode-${value}`} aria-pressed={mode === value} disabled={!ready} onClick={() => setMode(value)}>
            {label}
          </button>
        ))}
      </nav>
      {rtxAvailable && (
        <button
          className="rtx-toggle panel"
          id="rtx-toggle"
          aria-pressed={rtx !== "off"}
          disabled={!ready}
          title="Show this view rendered with RTX in NVIDIA Omniverse, beside the page's own"
          onClick={() => setRtx(rtx === "off" ? "live" : "off")}
        >
          Omniverse RTX
        </button>
      )}
      <div className="top-actions panel">
        {saving && (
          <>
            <button
              className="icon-button"
              id="save-picture"
              aria-label="Save a picture of the 3D view"
              title="Save a picture of the 3D view"
              disabled={!ready}
              onClick={() => capture.picture?.()}
            >
              <CameraIcon />
            </button>
            <button
              className="icon-button record"
              id="record-clip"
              aria-pressed={recording}
              aria-label="Record a six-second clip of the 3D view"
              title="Record a six-second clip of the 3D view"
              disabled={!ready || recording}
              onClick={() => {
                setRecording(true);
                showToast("Recording six seconds of the 3D view");
              }}
            >
              <RecordIcon />
            </button>
          </>
        )}
        <button
          className="icon-button"
          id="pen-toggle"
          aria-pressed={pen}
          aria-label="Presenter pen"
          title="Presenter pen: draw on the screen (D)"
          onClick={() => setPen(!pen)}
        >
          <PenIcon />
        </button>
        <button className="icon-button" id="keys-toggle" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={toggleKeys}>
          <KeyboardIcon />
        </button>
        <button className="icon-button" id="fullscreen" aria-label="Full screen" title="Full screen" onClick={toggleFullscreen}>
          <FullscreenIcon />
        </button>
      </div>
    </header>
  );
}
