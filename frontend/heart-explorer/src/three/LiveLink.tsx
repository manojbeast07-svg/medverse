import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

import { CONDITIONS } from "../data/content";
import { rhythmOf, setRtxFocus, setRtxSince, useExplorer } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { linkedCells } from "./BloodFlow";
import { coronaryForLink } from "./Coronary";
import { instrumentsForLink } from "./Operation";
import { breathed, infarcted, pressed } from "./press";

const SEND_MS = 33; // up to 30 views a second, as many frames as the app sends
const VISIBLE_MOVE = 0.002; // of the viewing distance: smaller drift, as a drag eases out, would restart a still
const ORIGIN = new THREE.Vector3();
const VIEWS_KEPT = 120; // views remembered by number, for drawing the page's own picture of a frame's view
const BACKDROP = "#123236"; // the RTX scene's backdrop, also behind the page's own picture

interface SentView {
  eye: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

/**
 * The RTX picture, for the RTX panel: what is at a point of it (in -1..1 across and up, for a
 * picture of this shape) and how far from the camera, and the page's own rendering of the view a
 * frame shows (`seq`, numbered as the backend received the views), for comparing the two.
 */
export const rtxPicture: {
  partAt: ((x: number, y: number, aspect: number) => string | null) | null;
  hitAt: ((x: number, y: number, aspect: number) => { key: string; distance: number } | null) | null;
  snapshot: ((width: number, height: number, seq: number) => HTMLCanvasElement | null) | null;
} = { partAt: null, hitAt: null, snapshot: null };
const round = (values: THREE.Vector3) => values.toArray().map((value) => Math.round(value * 10) / 10);

/**
 * While the Omniverse RTX view is open, sends what the page shows to the MedVerse backend, which
 * the Omniverse app follows: the camera, the moment of the beat, the look (or glass), layers,
 * selection, take-apart, cut and light, the size to render at, and a film asked for. While the heart beats the app
 * keeps its own time at the same rate, so the moment matters only when paused, for a
 * path-traced still, which holds the moment it was asked for, and for a heart condition's beat,
 * which the page drives.
 */
export function LiveLink({ model }: { model: AnatomyModel }) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const controls = useThree((state) => state.controls) as unknown as { target: THREE.Vector3 } | null;
  const invalidate = useThree((state) => state.invalidate);
  const rtx = useExplorer((state) => state.rtx);
  const last = useRef({ sent: "", at: 0 });
  const opening = useRef(true); // the next view sent is the first since the RTX view opened
  const held = useRef<number | null>(null); // the moment of the beat a cinematic still shows while the page beats on
  const sentCamera = useRef<{ eye: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const sentFov = useRef(camera.fov);
  const views = useRef(new Map<number, SentView>());

  useEffect(() => {
    const cameraOf = (sent: SentView, aspect: number) => {
      const view = new THREE.PerspectiveCamera(sent.fov, aspect, camera.near, camera.far);
      view.up.copy(camera.up);
      view.position.copy(sent.eye);
      view.lookAt(sent.target);
      view.updateMatrixWorld();
      return view;
    };
    const latest = (): SentView | null => sentCamera.current && { ...sentCamera.current, fov: sentFov.current };

    // The app renders from the camera sent last, so a ray from it finds what the picture shows.
    rtxPicture.hitAt = (x, y, aspect) => {
      const sent = latest();
      if (!sent) return null;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(x, y), cameraOf(sent, aspect));
      const hits = ray.intersectObject(model.root, true);
      const key = model.pick(hits);
      const hit = key && hits.find((candidate) => candidate.object.userData.key === key);
      return key && hit ? { key, distance: hit.distance } : null;
    };
    rtxPicture.partAt = (x, y, aspect) => rtxPicture.hitAt?.(x, y, aspect)?.key ?? null;

    // Drawn in a corner of the page's canvas and copied straight away, then the page's own view is
    // drawn again, whole and in the same task: the browser shows the canvas as the task leaves it,
    // and nothing else may draw it again soon. Supersampled as the page is.
    rtxPicture.snapshot = (width, height, seq) => {
      const sent = views.current.get(seq) ?? latest();
      if (!sent) return null;
      const buffer = gl.getDrawingBufferSize(new THREE.Vector2());
      const ratio = gl.getPixelRatio();
      const scale = Math.min(ratio / (window.devicePixelRatio || 1), buffer.x / width, buffer.y / height);
      const w = Math.floor(width * scale);
      const h = Math.floor(height * scale);
      const page = gl.getViewport(new THREE.Vector4());
      gl.setScissorTest(true);
      gl.setViewport(0, 0, w / ratio, h / ratio);
      gl.setScissor(0, 0, w / ratio, h / ratio);
      gl.render(scene, cameraOf(sent, width / height));
      const picture = document.createElement("canvas");
      picture.width = width;
      picture.height = height;
      const context = picture.getContext("2d")!;
      context.fillStyle = BACKDROP;
      context.fillRect(0, 0, width, height);
      context.drawImage(gl.domElement, 0, buffer.y - h, w, h, 0, 0, width, height);
      gl.setScissorTest(false);
      gl.setViewport(page);
      gl.render(scene, camera);
      return picture;
    };
    return () => {
      rtxPicture.partAt = rtxPicture.hitAt = rtxPicture.snapshot = null;
    };
  }, [model, camera, gl, scene]);

  // A frame to send from when the view opens or changes mode, and a goodbye when it closes.
  useEffect(() => {
    last.current.sent = "";
    invalidate();
    if (rtx === "off") {
      opening.current = true;
      setRtxSince(0);
      void post({ mode: "off" });
    }
  }, [rtx, invalidate]);

  useFrame(({ size }) => {
    const state = useExplorer.getState();
    if (state.rtx === "off") return;
    const now = performance.now();
    if (now - last.current.at < SEND_MS) {
      invalidate(); // come back for the change once the wait is over
      return;
    }
    // Taken in the frame that sends it, so the first view of a still already holds its moment.
    if (state.rtx === "cinematic") held.current ??= model.momentNow;
    else held.current = null;
    // A heart condition's squeeze the app plays on its own timeline, as it plays the scan's beat;
    // an irregular or paced rhythm it cannot keep, so the page drives that moment by moment.
    const condition = CONDITIONS[state.condition];
    const driven = state.playing && rhythmOf(state) !== "steady";
    const moment = state.playing && !(driven && state.rtx === "live") ? held.current : model.momentNow;
    // The panel shows the anatomy as large as the page does, though it is shorter than the page.
    const panelHeight = state.rtxSize ? state.rtxSize[1] / (window.devicePixelRatio || 1) : size.height;
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * (panelHeight / size.height);
    const fov = Math.round(THREE.MathUtils.radToDeg(2 * Math.atan(halfHeight)) * 100) / 100;
    sentFov.current = fov;
    const target = controls?.target ?? ORIGIN;
    const reach = camera.position.distanceTo(target) * VISIBLE_MOVE;
    const sent = sentCamera.current;
    if (!sent || sent.eye.distanceTo(camera.position) > reach || sent.target.distanceTo(target) > reach) {
      sentCamera.current = { eye: camera.position.clone(), target: target.clone() };
      if (state.rtxFocus !== null) setRtxFocus(null); // focused on a point of the view before
    }
    const { eye, target: aim } = sentCamera.current!;
    const view = {
      mode: state.rtx,
      dataset: state.patient?.id,
      camera: { eye: round(eye), target: round(aim), fov, radius: model.radius },
      moment: moment === null ? null : Math.round(moment * 100) / 100,
      playing: state.playing,
      bpm: state.bpm,
      look: state.rtxGlass ? "glass" : state.oxygen ? `oxygen-${state.oxygen}` : state.look,
      layers: state.layers,
      selected: state.selected,
      explode: Math.round(state.explode.value * 100) / 100,
      cut: Math.round(state.cut.value * 100) / 100,
      light: state.light,
      size: state.rtxSize,
      film: state.rtxFilm,
      focus: state.rtxFocus === null ? null : Math.round(state.rtxFocus * 10) / 10,
      cells: state.flow && !state.scan3d ? linkedCells.value : null,
      press: Math.round(pressed.value * 100) / 100,
      coronary: coronaryForLink.value,
      instruments: instrumentsForLink.value,
      shown: state.focus, // the parts on show, the rest faded, as the tour and the operations have them
      breath: Math.round(breathed.value * 100) / 100,
      // The starved patch, in steps the app can make a beat of quickly: on or off, and its width in steps of 0.05 radians.
      infarct:
        infarcted.amount > 0.5
          ? {
              origin: round(model.infarctZone.origin),
              toward: model.infarctZone.toward.toArray().map((value) => Math.round(value * 1000) / 1000),
              angle: Math.round(infarcted.angle * 20) / 20,
            }
          : null,
      squeeze: condition.squeeze,
      rest: model.squeezeNow.rest,
      driven,
    };
    const text = JSON.stringify(view);
    if (text === last.current.sent) return;
    last.current = { sent: text, at: now };
    const first = opening.current;
    opening.current = false;
    const shown: SentView = { eye: eye.clone(), target: aim.clone(), fov };
    void post({ ...view, moment: view.moment ?? model.momentNow }).then((seq) => {
      if (!seq) return;
      views.current.set(seq, shown);
      if (views.current.size > VIEWS_KEPT) views.current.delete(views.current.keys().next().value!);
      if (first) setRtxSince(seq);
    });
  });

  return null;
}

/** Sends a view; resolves its number in the backend's sequence, 0 when it did not arrive. */
async function post(view: object): Promise<number> {
  try {
    const reply = await fetch("/api/live/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(view) });
    return ((await reply.json()) as { seq: number }).seq;
  } catch {
    return 0; // the backend is gone: the RTX view says so
  }
}
