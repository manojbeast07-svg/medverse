import { useEffect, useState } from "react";

import { ALL_CONDITIONS, CONDITIONS, paceWord, pushWord } from "../data/content";
import { litersPerMinute, squeezedFunction, squeezeOf } from "../lib/conditions";
import { isBeating, openArtery, push, pushRate, setCondition, setWhatIf, shock, tapBeat, useExplorer } from "../state/store";
import { CloseIcon, HeartIcon } from "./icons";

/** Minutes and seconds, as on a clock: 0:42. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** "What if?": the scanned heart beating as it would with a common problem, or as the viewer sets it off, and what that does to the blood it pumps. */
export function WhatIf() {
  const shown = useExplorer((state) => state.whatIf && !state.ride && state.mode === "explore" && isBeating(state.manifest));
  const condition = useExplorer((state) => state.condition);
  const bpm = useExplorer((state) => state.bpm);
  const rate = useExplorer((state) => state.rate);
  const pump = useExplorer((state) => state.manifest?.function.left_ventricle);
  const pushes = useExplorer((state) => state.pushes);
  const charging = useExplorer((state) => state.charging);
  const attackAt = useExplorer((state) => state.attackAt);
  const reopening = useExplorer((state) => state.reopening);
  const reopenedAfter = useExplorer((state) => state.reopenedAfter);
  const pushCount = useExplorer((state) => state.pushCount);
  const [, setNow] = useState(0);
  // The pushing pace goes stale without pushes, and a heart attack's clock runs: look again now and then.
  useEffect(() => {
    if (!pushes.length && attackAt === null) return;
    const timer = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(timer);
  }, [pushes, attackAt]);

  if (!shown) return null;
  const spec = CONDITIONS[condition];
  const ventricle = pump && squeezedFunction(pump, squeezeOf(condition, "left_ventricle"));
  // An uneven or tapped rhythm pumps at the rate it actually beats.
  const beating = spec.rhythm ? rate : bpm;
  return (
    <aside className="whatif panel" id="whatif" aria-live="polite">
      <button className="close" id="whatif-close" aria-label="Close What if?" onClick={() => setWhatIf(false)}>
        <CloseIcon />
      </button>
      <p className="eyebrow">What if?</p>
      <div className="chips" role="group" aria-label="How the heart beats">
        {ALL_CONDITIONS.map((key) => (
          <button key={key} className="chip" id={`condition-${key}`} aria-pressed={key === condition} onClick={() => setCondition(key)}>
            {CONDITIONS[key].label}
          </button>
        ))}
      </div>
      <h2 id="whatif-title">{spec.title}</h2>
      <p id="whatif-text">{spec.text}</p>
      {spec.rhythm === "quivering" && (
        <div className="pacer">
          <button className="pacer-beat" id="cpr-push" onClick={push}>
            Push
          </button>
          <button className="shock" id="cpr-shock" disabled={charging} onClick={shock}>
            {charging ? "Charging… stand clear" : "⚡ Shock"}
          </button>
          <p className={`pacer-word${(pushRate(pushes) ?? 0) >= 100 && (pushRate(pushes) ?? 0) <= 120 ? " good" : ""}`} id="cpr-word">
            {pushWord(pushRate(pushes), pushCount)}
          </p>
        </div>
      )}
      {spec.infarct && attackAt !== null && (
        <div className="pacer">
          <button className="pacer-beat" id="open-artery" disabled={reopening} onClick={openArtery}>
            {reopening ? "Opening… placing a stent" : "Open the artery"}
          </button>
          <p className="pacer-word" id="attack-clock">
            Without blood for <span className="data">{clock((performance.now() - attackAt) / 1000)}</span>
          </p>
        </div>
      )}
      {condition === "scanned" && reopenedAfter !== null && (
        <p className="pacer-word good" id="reopened">
          You opened the artery after {clock(reopenedAfter)}. In hospital the goal is within 90 minutes of arriving: every minute saves muscle.
        </p>
      )}
      {spec.rhythm === "paced" && (
        <div className="pacer">
          <button className="pacer-beat" id="pacer-beat" onClick={tapBeat}>
            <HeartIcon />
            Beat
          </button>
          <p className={`pacer-word${rate !== null && rate >= 50 && rate <= 100 ? " good" : ""}`} id="pacer-word">
            {paceWord(rate)}
          </p>
        </div>
      )}
      <dl className="facts">
        {spec.rhythm === "quivering" ? (
          <>
            <div>
              <dt>Heartbeat</dt>
              <dd id="whatif-rate">none</dd>
            </div>
            <div>
              <dt>Your pushes</dt>
              <dd id="cpr-count">{pushCount}</dd>
            </div>
            <div>
              <dt>A minute</dt>
              <dd id="cpr-rate">{pushRate(pushes) ?? "--"}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Heart rate{spec.rhythm === "irregular" ? ", uneven" : ""}</dt>
            <dd id="whatif-rate">{beating ?? "--"} bpm</dd>
          </div>
        )}
        {ventricle && spec.rhythm !== "quivering" && (
          <>
            <div>
              <dt>Each beat pumps</dt>
              <dd id="whatif-stroke">{ventricle.stroke_volume_ml.toFixed(0)} mL</dd>
            </div>
            <div>
              <dt>Blood a minute</dt>
              <dd id="whatif-output">{beating === null ? "--" : litersPerMinute(ventricle.stroke_volume_ml, beating).toFixed(1)} liters</dd>
            </div>
          </>
        )}
      </dl>
      <p className="note">An illustration made from this scan to explain the idea, not a diagnosis. A resting adult heart pumps about 5 liters a minute.</p>
    </aside>
  );
}
