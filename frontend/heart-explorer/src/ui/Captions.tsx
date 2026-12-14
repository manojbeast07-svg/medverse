import { useEffect, useMemo } from "react";

import { QUIZ } from "../data/content";
import {
  goToLine,
  goToStep,
  lineCues,
  lineSeconds,
  namePart,
  nextLine,
  nextQuestion,
  nextStep,
  REDUCED_MOTION,
  revealAnswer,
  setAutoplay,
  tourSteps,
  useExplorer,
  type JourneyStage,
  type TourStep,
} from "../state/store";
import { PlayPauseIcon } from "./icons";

function Dots({ count, isOn }: { count: number; isOn: (index: number) => boolean }) {
  return (
    <div className="dots" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className={isOn(index) ? "on" : ""} />
      ))}
    </div>
  );
}

const LINE_GAP_MS = 350; // between one line and the next
const STEP_GAP_MS = 1200; // between the last line of a step and the next step

/**
 * While the tour plays, show each line for its reading time, naming each part as the reader gets to
 * it, then move on to the next line, and after a step's last line to the next step.
 */
function useCaptions(step: TourStep | undefined, line: number) {
  const playing = useExplorer((state) => state.autoplay);
  useEffect(() => {
    const current = step?.lines[line];
    if (!step || !current || !playing) return;
    let done = false;
    const gap = line === step.lines.length - 1 ? STEP_GAP_MS : LINE_GAP_MS;
    const timers = lineCues(current).map((cue) => window.setTimeout(() => !done && cue.keys.forEach(namePart), cue.at * 1000));
    timers.push(
      window.setTimeout(() => {
        if (done) return;
        done = true;
        nextLine();
      }, lineSeconds(current) * 1000 + gap),
    );
    return () => {
      done = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [step, line, playing]);
  return playing;
}

// The journey map: air into the lungs, then the blood's loop through the heart and body.
const NODES: { stage: JourneyStage; label: string; x: number }[] = [
  { stage: "air", label: "Air", x: 26 },
  { stage: "lungs", label: "Lungs", x: 104 },
  { stage: "left", label: "Left heart", x: 202 },
  { stage: "body", label: "Body", x: 300 },
  { stage: "right", label: "Right heart", x: 404 },
];
const Y = 20;
const PATHS: { stage: JourneyStage; d: string; kind: "air" | "rich" | "poor" }[] = [
  { stage: "air", d: `M48 ${Y} H74`, kind: "air" },
  { stage: "left", d: `M133 ${Y} H154`, kind: "rich" },
  { stage: "body", d: `M249 ${Y} H274`, kind: "rich" },
  { stage: "right", d: `M326 ${Y} H352`, kind: "poor" },
  { stage: "lungs", d: `M404 ${Y + 13} C404 ${Y + 40}, 104 ${Y + 40}, 104 ${Y + 15}`, kind: "poor" },
];
// The node each stage is at.
const AT: Record<JourneyStage, JourneyStage[]> = {
  air: ["air", "lungs"],
  left: ["left"],
  body: ["body"],
  right: ["right"],
  lungs: ["lungs"],
  loop: ["lungs", "left", "body", "right"],
};

/** Where the journey is: the stretch being told lit up, a dot running along it; a click goes there. */
function Journey({ stage, steps }: { stage: JourneyStage; steps: TourStep[] }) {
  const stepOf = (node: JourneyStage) => steps.findIndex((step) => step.stage === node);
  return (
    <svg className="journey" viewBox="0 0 460 62" role="group" aria-label="The journey: air, lungs, left heart, body, right heart, and back to the lungs">
      <defs>
        {(["air", "rich", "poor"] as const).map((kind) => (
          <marker key={kind} id={`journey-head-${kind}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0 0 L8 4 L0 8 z" className={`journey-head ${kind}`} />
          </marker>
        ))}
      </defs>
      {PATHS.map((path) => {
        const on = stage === "loop" ? path.stage !== "air" : path.stage === stage;
        return (
          <g key={path.stage} className={`journey-path ${path.kind}${on ? " on" : ""}`}>
            <path d={path.d} markerEnd={`url(#journey-head-${path.kind})`} />
            {on && !REDUCED_MOTION && (
              <circle r="3.2">
                <animateMotion dur={path.stage === "lungs" ? "2.4s" : "1.1s"} repeatCount="indefinite" path={path.d} />
              </circle>
            )}
          </g>
        );
      })}
      {NODES.map((node) => {
        const target = stepOf(node.stage);
        const on = AT[stage].includes(node.stage);
        const width = node.label.length * 7.4 + 16;
        return (
          <g
            key={node.stage}
            className={`journey-node ${node.stage}${on ? " on" : ""}`}
            role="button"
            tabIndex={target < 0 ? -1 : 0}
            aria-label={`Go to: ${node.label}`}
            onClick={() => target >= 0 && goToStep(target)}
            onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && target >= 0 && goToStep(target)}
          >
            <rect x={node.x - width / 2} y={Y - 12} width={width} height={24} rx={12} />
            <text x={node.x} y={Y + 4.5} textAnchor="middle">
              {node.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * The guided tour's caption, bottom left. It tells itself: each line comes up in turn and the view
 * shows it. A click on a line goes back to it; Pause holds it.
 */
export function TourCard() {
  const manifest = useExplorer((state) => state.manifest);
  const step = useExplorer((state) => state.step);
  const line = useExplorer((state) => state.tourLine);
  const steps = useMemo(() => (manifest ? tourSteps(manifest) : []), [manifest]);
  const current = steps[step];
  const playing = useCaptions(current, line);
  if (!current) return null;
  return (
    <section className="story tour panel" id="story" aria-live="polite">
      <p className="eyebrow story-eyebrow">
        <span>
          Guided tour · step <span className="data" id="story-step">{step + 1}</span> of{" "}
          <span className="data" id="story-total">{steps.length}</span>
        </span>
      </p>
      {current.stage && <Journey stage={current.stage} steps={steps} />}
      <h2 id="story-title">{current.title}</h2>
      {/* The line on screen, as a subtitle: one line at a time, large, beside what it shows. */}
      <p id="story-text" className="narration subtitle" aria-live="polite">
        <span className="line now" id="story-line" key={`${step}-${line}`}>
          {current.lines[line]?.say}
        </span>
      </p>
      {current.lines.length > 1 && (
        <div className="line-dots" role="group" aria-label="Lines of this step">
          {current.lines.map((each, index) => (
            <button
              key={index}
              className={index === line ? "now" : index < line ? "said" : ""}
              aria-label={`Line ${index + 1}: ${each.say}`}
              aria-current={index === line ? "true" : undefined}
              title={each.say}
              onClick={() => goToLine(index)}
            />
          ))}
        </div>
      )}
      <div className="story-nav">
        <button
          className="button play-tour"
          id="tour-play"
          aria-pressed={playing}
          onClick={() => setAutoplay(!playing)}
        >
          <PlayPauseIcon playing={playing} />
          {playing ? "Pause" : "Play"}
        </button>
        <button className="button" id="story-back" disabled={step === 0} onClick={() => goToStep(step - 1)}>
          Back
        </button>
        <button className="button primary" id="story-next" onClick={nextStep}>
          {current.action?.label ?? "Next"}
        </button>
      </div>
    </section>
  );
}

/** The quiz: a question answered by clicking the model. */
export function QuizCard() {
  const quiz = useExplorer((state) => state.quiz);
  const done = quiz.index >= QUIZ.length;
  const verdict =
    quiz.score === QUIZ.length ? "Perfect. You know your way around the heart." : "Nicely done. Try again, or explore freely.";
  return (
    <section className="story panel" id="quiz" aria-live="polite">
      <p className="eyebrow">
        Quiz · question <span className="data" id="quiz-step">{Math.min(quiz.index + 1, QUIZ.length)}</span> of{" "}
        <span className="data">{QUIZ.length}</span> · score <span className="data" id="quiz-score">{quiz.score}</span>
      </p>
      <h2 id="quiz-question">{done ? `You scored ${quiz.score} out of ${QUIZ.length}` : QUIZ[quiz.index].question}</h2>
      <p className={`feedback ${done ? "" : quiz.tone}`} id="quiz-feedback">
        {done ? verdict : quiz.feedback}
      </p>
      <div className="story-nav">
        <Dots count={QUIZ.length} isOn={(index) => index <= quiz.index} />
        <button className="button" id="quiz-skip" onClick={revealAnswer}>
          {done ? "Try again" : "Show me"}
        </button>
        {(quiz.answered || done) && (
          <button className="button primary" id="quiz-next" onClick={nextQuestion}>
            {done ? "Explore" : "Next question"}
          </button>
        )}
      </div>
    </section>
  );
}
