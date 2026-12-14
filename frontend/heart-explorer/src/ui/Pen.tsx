import { useEffect, useRef, type PointerEvent } from "react";

import { useExplorer } from "../state/store";

const HOLD_MS = 2500; // a stroke stays this long after it is drawn, then fades
const FADE_MS = 800;

interface Stroke {
  pointer: number;
  points: { x: number; y: number }[];
  ended: number | null;
}

/** The presenter's pen: draw over the whole screen to point something out; strokes fade by themselves. */
export function Pen() {
  const on = useExplorer((state) => state.pen);
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const frame = useRef(0);

  const draw = () => {
    frame.current = 0;
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const now = performance.now();
    strokes.current = strokes.current.filter((stroke) => stroke.ended === null || now - stroke.ended < HOLD_MS + FADE_MS);
    const ratio = element.width / Math.max(1, element.clientWidth);
    context.clearRect(0, 0, element.width, element.height);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.lineWidth = 5 * ratio;
    context.strokeStyle = context.fillStyle = "#f4bf55";
    context.shadowColor = "rgba(244, 191, 85, 0.75)";
    context.shadowBlur = 14 * ratio;
    for (const stroke of strokes.current) {
      const age = stroke.ended === null ? 0 : now - stroke.ended;
      context.globalAlpha = age < HOLD_MS ? 1 : Math.max(0, 1 - (age - HOLD_MS) / FADE_MS);
      const [first, ...rest] = stroke.points;
      context.beginPath();
      if (!rest.length) {
        context.arc(first.x * ratio, first.y * ratio, 4 * ratio, 0, 2 * Math.PI);
        context.fill();
        continue;
      }
      context.moveTo(first.x * ratio, first.y * ratio);
      for (const point of rest) context.lineTo(point.x * ratio, point.y * ratio);
      context.stroke();
    }
    if (strokes.current.length) frame.current = requestAnimationFrame(draw);
  };
  const redraw = () => {
    if (!frame.current) frame.current = requestAnimationFrame(draw);
  };

  // Draw at the screen's own resolution.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(element.clientWidth * ratio);
      element.height = Math.round(element.clientHeight * ratio);
      redraw();
    };
    fit();
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, []); // draw and redraw only read refs

  // Putting the pen down ends any stroke still being drawn, so it fades like the others.
  useEffect(() => {
    if (on) return;
    const now = performance.now();
    for (const stroke of strokes.current) stroke.ended ??= now;
    redraw();
  }, [on]);

  const pointAt = (event: PointerEvent<HTMLCanvasElement>, x: number, y: number) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: x - box.left, y: y - box.top };
  };
  const live = (event: PointerEvent<HTMLCanvasElement>) =>
    strokes.current.find((stroke) => stroke.pointer === event.pointerId && stroke.ended === null);

  return (
    <>
      <canvas
        ref={canvas}
        className={`pen${on ? " on" : ""}`}
        aria-hidden="true"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          strokes.current.push({ pointer: event.pointerId, points: [pointAt(event, event.clientX, event.clientY)], ended: null });
          redraw();
        }}
        onPointerMove={(event) => {
          const stroke = live(event);
          if (!stroke) return;
          // Every point the pointer passed through since the last frame, for a smooth line.
          const passed = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
          for (const moved of passed.length ? passed : [event.nativeEvent]) stroke.points.push(pointAt(event, moved.clientX, moved.clientY));
          redraw();
        }}
        onPointerUp={(event) => {
          const stroke = live(event);
          if (stroke) stroke.ended = performance.now();
          redraw();
        }}
        onPointerCancel={(event) => {
          const stroke = live(event);
          if (stroke) stroke.ended = performance.now();
          redraw();
        }}
      />
      {on && (
        <p className="pen-note panel" role="status">
          Pen on: draw to point things out. Press <kbd>D</kbd> or <kbd>Esc</kbd> to put it down.
        </p>
      )}
    </>
  );
}
