import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Color } from "three";

import { plainName } from "../data/content";
import { helpBuild, REDUCED_MOTION, setBuildSpace, setMode, startBuild, useExplorer } from "../state/store";

const CONFETTI = ["#ea4b4f", "#4f8ff0", "#f4bf55", "#5fc4b5", "#82dba0", "#eaf4f1"];

/** Minutes and seconds, as on a stopwatch. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A burst of colored paper when the heart is whole. */
function Confetti() {
  const bits = useMemo(
    () =>
      Array.from({ length: 64 }, (_, i) => ({
        "--x": `${(Math.random() - 0.5) * 95}vw`,
        "--y": `${-18 - Math.random() * 42}vh`,
        "--r": `${(Math.random() - 0.5) * 1080}deg`,
        "--c": CONFETTI[i % CONFETTI.length],
        animationDelay: `${Math.random() * 0.18}s`,
      })),
    [],
  );
  return (
    <div className="confetti" aria-hidden="true">
      {bits.map((style, i) => (
        <span key={i} style={style as CSSProperties} />
      ))}
    </div>
  );
}

/** The puzzle's scoreboard, bottom centre: pieces in place, the clock, help, and another round. */
export function BuildCard() {
  const build = useExplorer((state) => state.build);
  const model = useExplorer((state) => state.model);
  const done = build.time !== null;
  const running = build.started !== null && !done;
  const [, tick] = useState(0);
  const card = useRef<HTMLElement>(null);

  // The 3D view keeps the heart and its pieces in the screen above this card.
  useEffect(() => {
    const element = card.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setBuildSpace(element.offsetHeight + 24));
    observer.observe(element);
    return () => {
      observer.disconnect();
      setBuildSpace(0);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(timer);
  }, [running]);

  const elapsed = build.time ?? (build.started === null ? 0 : performance.now() - build.started);
  const summary = [
    `You rebuilt it in ${clock(elapsed)}.`,
    build.record ? "That's your best time yet!" : build.best !== null ? `Your best is ${clock(build.best)}.` : "",
    build.helped ? `${build.helped} piece${build.helped > 1 ? "s were" : " was"} put in place for you.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      {done && !REDUCED_MOTION && <Confetti key={build.round} />}
      <section className="build panel" id="build" ref={card} aria-live="polite">
        <div className="build-head">
          <p className="eyebrow">Puzzle · rebuild the heart</p>
          <p className="build-stats">
            <span className="data" id="build-count">
              {build.placed.length}
            </span>{" "}
            of {build.pieces.length} in place · <span className="data" id="build-time">{clock(elapsed)}</span>
            {build.best !== null && (
              <>
                {" "}
                · best <span className="data" id="build-best">{clock(build.best)}</span>
              </>
            )}
          </p>
        </div>
        <div className="pieces" aria-hidden="true">
          {build.pieces.map((key) => {
            const color = model?.parts.get(key)?.info.color;
            const placed = build.placed.includes(key);
            return (
              <span
                key={key}
                title={plainName(key)}
                className={placed ? "on" : ""}
                style={placed && color ? { background: new Color(...color).getStyle() } : undefined}
              />
            );
          })}
        </div>
        {done && <h2 id="build-title">The heart is whole again!</h2>}
        <p className={`feedback ${done || build.near ? "good" : build.tone}`} id="build-feedback">
          {done ? summary : build.near ? `Let go now: the ${plainName(build.near).toLowerCase()} fits here.` : build.feedback}
        </p>
        <div className="story-nav">
          <span className="spacer" />
          {done ? (
            <>
              <button className="button" id="build-again" onClick={startBuild}>
                Play again
              </button>
              <button className="button primary" id="build-explore" onClick={() => setMode("explore")}>
                Explore it
              </button>
            </>
          ) : (
            <>
              <button className="button" id="build-restart" onClick={startBuild}>
                Start over
              </button>
              <button className="button primary" id="build-help" onClick={helpBuild}>
                Help me
              </button>
            </>
          )}
        </div>
      </section>
    </>
  );
}
