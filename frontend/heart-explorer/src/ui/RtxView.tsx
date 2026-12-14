import { useEffect, useRef, useState, type PointerEvent } from "react";

import { INFO, lightWord, plainName } from "../data/content";
import {
  pick,
  select,
  setRtx,
  setRtxCompare,
  setRtxFilm,
  setRtxFocus,
  setRtxGlass,
  setLight,
  setRtxSize,
  setRtxSplit,
  showToast,
  useExplorer,
} from "../state/store";
import { steer } from "../three/CameraRig";
import { rtxPicture } from "../three/LiveLink";
import { Slider } from "./Dock";
import { CameraIcon, CloseIcon } from "./icons";
import { playReel, REEL } from "./reel";
import { saveFile } from "./save";

interface Status {
  omniverse: boolean;
  note: string; // the app's own status
  film: {
    id: number; // the film the page asked for
    status: "none" | "filming" | "encoding" | "ready" | "stopped" | "failed";
    done: number; // frames rendered, of `of`
    of: number;
    elapsed: number; // seconds since the first frame
  };
}

interface Picture {
  url: string;
  blob: Blob;
  width: number;
  height: number;
  state: number; // the page's view it shows, numbered as the backend received them
  renderMs: number;
  pass: number; // a path-traced still arrives in passes, each with more light gathered
  passes: number;
}

interface Film {
  url: string;
  blob: Blob;
  cinematic: boolean;
  size?: [number, number];
}

const FRAME_WAIT_S = 2; // the backend holds each request for a frame until the next arrives, up to this
const STATUS_MS = 250; // between looks at the app's status and a film's progress
const RETRY_MS = 1000; // after the backend could not be reached
const FOCUS_RING_MS = 1200;
const SPLIT_STEP = 0.05; // for the arrow keys on the divider
const SIZE_STEP = 16; // device pixels: small panel changes do not make the app re-render
const CLICK_PX = 5; // a pointer that moved less than this between down and up clicked
const HOVER_MS = 100; // between looks at what is under the pointer

/** A rough count of the seconds left, from how long the frames so far took. */
function timeLeft(film: Status["film"]): string {
  if (film.done < 4) return "";
  const seconds = Math.round((film.elapsed / film.done) * (film.of - film.done));
  return seconds < 2 ? "almost done" : `about ${seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`} left`;
}

/**
 * The Omniverse app's RTX render of what the page shows, on the right half beside the page's own
 * view: real-time ray tracing that follows every move, or a path-traced still with depth of field
 * that sharpens as it gathers light. Rendered at the panel's own size; dragging the picture turns
 * the view and the wheel zooms, clicking it names a part (or answers the quiz), its lights can be
 * swung around the body, Glass shows the heart's wall as glass, Compare lays the page's own
 * rendering of the same view over it up to a divider, clicking a part of a path-traced still
 * focuses the lens on it, Show me plays a captioned reel of all that, and Film has the app render
 * a six-second turn around the beating heart, frame by frame, as a video to keep. Only offered when the MedVerse backend serves the page, which relays to the app on
 * this machine.
 */
export function RtxView() {
  const rtx = useExplorer((state) => state.rtx);
  const light = useExplorer((state) => state.light);
  const glass = useExplorer((state) => state.rtxGlass);
  const selected = useExplorer((state) => state.selected);
  const open = rtx !== "off";
  const [status, setStatus] = useState<Status | null | undefined>(undefined);
  const [image, setImage] = useState<Picture | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);
  const looked = useRef(0);
  const [reel, setReel] = useState<number | null>(null);
  const reelPlaying = useRef<AbortController | null>(null);
  const filming = useExplorer((state) => state.rtxFilm);
  const compare = useExplorer((state) => state.rtxCompare);
  const split = useExplorer((state) => state.rtxSplit);
  const [webgl, setWebgl] = useState<string | null>(null);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number; at: number } | null>(null);
  const filmCinematic = useRef(false);
  const [film, setFilm] = useState<Film | null>(null);
  const busy = filming !== 0 || film !== null; // the picture is not to be turned meanwhile

  const stopReel = () => {
    reelPlaying.current?.abort();
    reelPlaying.current = null;
    setReel(null);
  };
  const startReel = () => {
    stopReel();
    const playing = new AbortController();
    reelPlaying.current = playing;
    void playReel(REEL, (index) => !playing.signal.aborted && setReel(index), playing.signal);
  };

  // Touching anything else hands the view back from the reel.
  useEffect(() => {
    if (reel === null) return;
    const takeOver = (event: Event) => {
      if (!(event.target as Element | null)?.closest?.("#rtx-reel")) stopReel();
    };
    document.addEventListener("pointerdown", takeOver, true);
    document.addEventListener("keydown", takeOver, true);
    return () => {
      document.removeEventListener("pointerdown", takeOver, true);
      document.removeEventListener("keydown", takeOver, true);
    };
  }, [reel]);

  useEffect(() => {
    if (!open) {
      stopReel();
      setRtxFilm(0);
      setFilm(null);
      setRtxCompare(false);
    }
  }, [open]);

  // The page's own rendering of the view each RTX frame shows, for comparing them.
  useEffect(() => {
    if (!compare || !image) return;
    let url: string | null = null;
    let current = true;
    rtxPicture.snapshot?.(image.width, image.height, image.state)?.toBlob((blob) => {
      if (!blob || !current) return;
      url = URL.createObjectURL(blob);
      setWebgl(url);
    });
    return () => {
      current = false;
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000); // once the next one shows
    };
  }, [compare, image]);
  useEffect(() => {
    if (!compare) setWebgl(null);
  }, [compare]);

  useEffect(() => {
    if (!focusRing) return;
    const timer = setTimeout(() => setFocusRing(null), FOCUS_RING_MS);
    return () => clearTimeout(timer);
  }, [focusRing]);

  // The film asked for: fetched once the backend has made it.
  const made = status?.film;
  useEffect(() => {
    if (!filming || !made || made.id !== filming) return;
    if (made.status === "ready") {
      setRtxFilm(0);
      const cinematic = filmCinematic.current;
      fetch(`/api/live/film?id=${made.id}`, { cache: "no-store" })
        .then((reply) => (reply.ok ? reply.blob() : Promise.reject(new Error(reply.statusText))))
        .then((blob) => setFilm({ url: URL.createObjectURL(blob), blob, cinematic }))
        .catch(() => showToast("The film could not be fetched"));
    } else if (made.status === "failed" || made.status === "stopped") {
      setRtxFilm(0);
      showToast(made.status === "failed" ? "The film could not be made" : "The film was stopped");
    }
  }, [filming, made]);
  useEffect(() => (film ? () => URL.revokeObjectURL(film.url) : undefined), [film]);

  useEffect(() => {
    if (!open) return;
    setImage(null); // never a frame of an earlier opening
    let stopped = false;
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    // Each frame is asked for before it exists: the backend answers the moment the app sends it.
    const frames = async () => {
      let after = 0;
      while (!stopped) {
        try {
          const reply = await fetch(`/api/live/frame?after=${after}&wait=${FRAME_WAIT_S}`, { cache: "no-store" });
          if (reply.status === 204) continue; // none came meanwhile
          if (!reply.ok) throw new Error(reply.statusText);
          after = Number(reply.headers.get("X-Frame"));
          const blob = await reply.blob();
          const since = useExplorer.getState().rtxSince; // frames of earlier views are not this one's
          if (!since || Number(reply.headers.get("X-State")) < since) continue;
          const url = URL.createObjectURL(blob);
          const picture = new Image();
          picture.src = url;
          await picture.decode(); // swapped in only once decoded, so the view never blanks
          if (stopped) {
            URL.revokeObjectURL(url);
            return;
          }
          const header = (name: string) => Number(reply.headers.get(name));
          setImage({
            url,
            blob,
            state: Number(reply.headers.get("X-State")),
            width: picture.naturalWidth,
            height: picture.naturalHeight,
            renderMs: header("X-Render-Ms"),
            pass: header("X-Pass"),
            passes: header("X-Passes"),
          });
        } catch {
          await pause(RETRY_MS);
        }
      }
    };
    const statuses = async () => {
      while (!stopped) {
        try {
          setStatus((await (await fetch("/api/live/status", { cache: "no-store" })).json()) as Status);
        } catch {
          setStatus(null);
        }
        await pause(STATUS_MS);
      }
    };
    void frames();
    void statuses();
    return () => {
      stopped = true;
    };
  }, [open]);
  useEffect(() => (image ? () => URL.revokeObjectURL(image.url) : undefined), [image]);

  // The app renders at the size the frames are shown, in device pixels.
  useEffect(() => {
    const element = frame.current;
    if (!open || !element) return;
    const measure = () => {
      const scale = window.devicePixelRatio || 1;
      const side = (css: number) => Math.max(SIZE_STEP, Math.round((css * scale) / SIZE_STEP) * SIZE_STEP);
      setRtxSize([side(element.clientWidth), side(element.clientHeight)]);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);

  if (!open) return null;

  /** What is under the pointer in the RTX picture, and how far it is from the camera. */
  const hitAt = (event: PointerEvent<HTMLDivElement>) => {
    const picture = event.currentTarget.querySelector("#rtx-image");
    if (!picture || !image) return null;
    const box = picture.getBoundingClientRect();
    const scale = Math.min(box.width / image.width, box.height / image.height); // the picture is fitted, centred
    const width = image.width * scale;
    const height = image.height * scale;
    const x = (event.clientX - box.left - (box.width - width) / 2) / width;
    const y = (event.clientY - box.top - (box.height - height) / 2) / height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return rtxPicture.hitAt?.(x * 2 - 1, 1 - y * 2, image.width / image.height) ?? null;
  };
  const partAt = (event: PointerEvent<HTMLDivElement>) => hitAt(event)?.key ?? null;

  /** Clicking a part names it; in a path-traced still the lens also focuses on it. */
  const clickAt = (event: PointerEvent<HTMLDivElement>) => {
    const hit = hitAt(event);
    pick(hit?.key ?? null);
    if (hit && rtx === "cinematic") {
      setRtxFocus(hit.distance);
      const box = event.currentTarget.getBoundingClientRect();
      setFocusRing({ x: event.clientX - box.left, y: event.clientY - box.top, at: performance.now() });
    }
  };

  /** The divider follows the pointer, or the arrow keys. */
  const dragDivider = (event: PointerEvent<HTMLDivElement>) => {
    event.stopPropagation(); // not a turn of the heart
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const box = handle.parentElement!.getBoundingClientRect();
    const follow = (move: globalThis.PointerEvent) => setRtxSplit((move.clientX - box.left) / box.width);
    const stop = () => {
      handle.removeEventListener("pointermove", follow);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", follow);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };

  const startFilm = () => {
    filmCinematic.current = rtx === "cinematic";
    setHover(null);
    setRtxFilm(Date.now()); // an id no earlier film of the app had
  };

  const saveFilm = async () => {
    if (!film) return;
    const saved = await saveFile(film.cinematic ? "heart-omniverse-path-traced-film.mp4" : "heart-omniverse-rtx-film.mp4", film.blob);
    showToast(saved ? "Omniverse film saved" : "The film was not saved");
  };

  const save = async () => {
    if (!image) return;
    const saved = await saveFile(rtx === "cinematic" ? "heart-omniverse-path-traced.jpg" : "heart-omniverse-rtx.jpg", image.blob);
    showToast(saved ? "RTX picture saved" : "The picture was not saved");
  };

  let note: string;
  if (status === null) note = "Cannot reach the MedVerse backend.";
  else if (filming)
    note = filmCinematic.current
      ? "Omniverse path-traces each frame of the film, with depth of field: this takes a minute or two."
      : "Omniverse renders each frame of the film with real-time ray tracing.";
  else if (compare && webgl)
    note = "Drag the divider: on the left, this browser's own rendering of the view; on the right, the same camera and moment ray traced by NVIDIA Omniverse.";
  else if (film)
    note = `Your film, made in NVIDIA Omniverse${film.size ? ` · ${film.size[0]} × ${film.size[1]}` : ""} · ${
      film.cinematic ? "path traced" : "real-time ray tracing"
    } · six seconds, looping`;
  else if (!status?.omniverse) note = "Waiting for the Omniverse app: start MedVerse XR on this machine, and it follows this page.";
  else if (!image) note = status.note || "Omniverse is preparing the first frame...";
  else if (rtx === "cinematic" && image.passes === 1) note = "Path tracing: gathering light...";
  else if (rtx === "cinematic" && image.pass < image.passes) note = `Path tracing: gathering light, pass ${image.pass} of ${image.passes}...`;
  else if (rtx === "cinematic")
    note = `Path-traced in Omniverse with depth of field · ${image.width} × ${image.height} · light gathered in ${(image.renderMs / 1000).toFixed(1)} s`;
  else note = `Real-time ray tracing in NVIDIA Omniverse, following every move · ${image.width} × ${image.height} · ${Math.round(image.renderMs)} ms`;

  return (
    <section className="rtx panel" id="rtx" aria-live="polite">
      <header>
        <p className="eyebrow">NVIDIA Omniverse RTX</p>
        <button
          className="chip"
          id="rtx-reel"
          aria-pressed={reel !== null}
          disabled={busy}
          onClick={() => (reel === null ? startReel() : stopReel())}
        >
          {reel === null ? "Show me" : "Stop"}
        </button>
        <div className="segmented" role="group" aria-label="RTX rendering">
          <button id="rtx-live" aria-pressed={rtx === "live"} disabled={filming !== 0} onClick={() => setRtx("live")}>
            Live
          </button>
          <button id="rtx-cinematic" aria-pressed={rtx === "cinematic"} disabled={filming !== 0} onClick={() => setRtx("cinematic")}>
            Cinematic
          </button>
        </div>
        <button className="icon-button" id="rtx-save" aria-label="Save the RTX picture" title="Save the RTX picture" disabled={!image} onClick={() => void save()}>
          <CameraIcon />
        </button>
        <button className="close" id="rtx-close" aria-label="Close the RTX view" onClick={() => setRtx("off")}>
          <CloseIcon />
        </button>
      </header>
      <div
        className="rtx-frame"
        ref={frame}
        title="Drag to turn the heart, scroll to zoom, click a part to name it"
        onPointerDown={(event) => {
          event.preventDefault(); // a drag, not a selection
          if (busy) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, moved: 0 };
          setHover(null);
        }}
        onPointerMove={(event) => {
          if (busy) return;
          if (!drag.current) {
            // Name what the pointer is over, a few times a second.
            if (event.pointerType !== "mouse" || performance.now() - looked.current < HOVER_MS) return;
            looked.current = performance.now();
            const key = partAt(event);
            const box = event.currentTarget.getBoundingClientRect();
            setHover(key ? { key, x: event.clientX - box.left, y: event.clientY - box.top } : null);
            return;
          }
          const height = event.currentTarget.clientHeight || 1;
          const dx = event.clientX - drag.current.x;
          const dy = event.clientY - drag.current.y;
          steer.turn?.(dx / height, dy / height);
          drag.current = { x: event.clientX, y: event.clientY, moved: drag.current.moved + Math.hypot(dx, dy) };
        }}
        onPointerUp={(event) => {
          if (drag.current && drag.current.moved < CLICK_PX) clickAt(event);
          drag.current = null;
        }}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => setHover(null)}
        onWheel={(event) => !busy && event.deltaY && steer.zoom?.(event.deltaY < 0)}
      >
        {image ? (
          <img id="rtx-image" src={image.url} alt="The same view, rendered with RTX in NVIDIA Omniverse" />
        ) : (
          <p className="muted">The first RTX frame is on its way...</p>
        )}
        {compare && webgl && !busy && (
          <div className="rtx-compare" id="rtx-compare-view">
            <img
              id="rtx-webgl"
              src={webgl}
              alt="The same view, drawn by this browser with WebGL"
              style={{ clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }}
            />
            <span className="rtx-compare-label">Your browser · WebGL</span>
            <span className="rtx-compare-label right">NVIDIA Omniverse RTX</span>
            <div
              className="rtx-divider"
              id="rtx-divider"
              role="slider"
              tabIndex={0}
              aria-label="Divider between this browser's rendering and Omniverse RTX"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(split * 100)}
              style={{ left: `${split * 100}%` }}
              onPointerDown={dragDivider}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  setRtxSplit(split + (event.key === "ArrowLeft" ? -SPLIT_STEP : SPLIT_STEP));
                }
              }}
            >
              <span />
            </div>
          </div>
        )}
        {focusRing && <span className="rtx-focus-ring" key={focusRing.at} style={{ left: focusRing.x, top: focusRing.y }} aria-hidden="true" />}
        {hover && !busy && hover.key !== selected && (
          <span className="rtx-hover" style={{ left: hover.x, top: hover.y }}>
            {INFO[hover.key]?.name ?? plainName(hover.key)}
          </span>
        )}
        {selected && !busy && (
          <div className="rtx-part" id="rtx-part" onPointerDown={(event) => event.stopPropagation()}>
            <strong>{INFO[selected]?.name ?? plainName(selected)}</strong>
            {INFO[selected] && <p>{INFO[selected].text}</p>}
            <button className="close" aria-label="Stop showing this part" onClick={() => select(null)}>
              <CloseIcon />
            </button>
          </div>
        )}
        {reel !== null && (
          <p className="rtx-caption" id="rtx-caption">
            <span>
              {reel + 1} / {REEL.length}
            </span>
            {REEL[reel].caption}
          </p>
        )}
        {filming !== 0 && <Filming film={made?.id === filming ? made : undefined} />}
        {film && (
          <div className="rtx-film" id="rtx-film-view">
            <video
              id="rtx-video"
              src={film.url}
              autoPlay
              loop
              muted
              playsInline
              onLoadedMetadata={(event) => {
                const { videoWidth, videoHeight } = event.currentTarget;
                setFilm((shown) => shown && { ...shown, size: [videoWidth, videoHeight] });
              }}
            />
            <div className="bar">
              <p>
                <strong>Your Omniverse film</strong>
              </p>
              <button className="button primary" id="rtx-film-save" onClick={() => void saveFilm()}>
                Save film
              </button>
              <button className="close" id="rtx-film-close" aria-label="Back to the RTX view" onClick={() => setFilm(null)}>
                <CloseIcon />
              </button>
            </div>
          </div>
        )}
      </div>
      <footer>
        <p className="note" id="rtx-status">
          {note}
        </p>
        <button
          className="chip"
          id="rtx-film"
          title="A six-second film: Omniverse renders a turn around the beating heart, frame by frame"
          disabled={!image || busy}
          onClick={startFilm}
        >
          Film
        </button>
        <button
          className="chip"
          id="rtx-compare"
          aria-pressed={compare}
          title="Compare what this browser draws with NVIDIA Omniverse RTX, side by side"
          disabled={!image || busy}
          onClick={() => setRtxCompare(!compare)}
        >
          Compare
        </button>
        <button
          className="chip"
          id="rtx-glass"
          aria-pressed={glass}
          title="See through the heart's wall: glass, rendered by Omniverse RTX"
          onClick={() => setRtxGlass(!glass)}
        >
          Glass
        </button>
        <Slider id="rtx-light" label="Light" value={light} min={-180} max={180} output={lightWord(light)} onChange={setLight} />
      </footer>
    </section>
  );
}

/** Over the picture while the app renders a film: how far it has got, and a way to stop it. */
function Filming({ film }: { film?: Status["film"] }) {
  let progress = "Starting...";
  if (film?.status === "filming") progress = [`frame ${film.done} of ${film.of}`, timeLeft(film)].filter(Boolean).join(" · ");
  else if (film?.status === "encoding") progress = "making the video...";
  const percent = film && film.of ? (100 * film.done) / film.of : 0;
  return (
    <div className="rtx-filming" id="rtx-filming" role="status">
      <p>
        <strong>Filming in Omniverse</strong>
        <span>{progress}</span>
      </p>
      <button className="chip" id="rtx-film-stop" onClick={() => setRtxFilm(0)}>
        Stop
      </button>
      <div className="progress" role="progressbar" aria-label="Film rendered" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
