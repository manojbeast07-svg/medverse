import { OrbitControls } from "@react-three/drei";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { REDUCED_MOTION, setRide, setRotate, useExplorer, type CameraRequest, type ExplorerState, type ShotAngle, type ViewName } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { ridden } from "./BloodFlow";
import { buildFit, TOP_SPACE } from "./build";
import { Tween } from "./tween";

// Camera positions in heart radii; the scene is Z-up with the patient's front towards +Y.
export const VIEWS: Record<ViewName, [number, number, number]> = {
  front: [0, 3.3, 0.55],
  angled: [-2.1, 2.7, 0.9],
  wide: [0, 4.8, 0.8],
  build: [0, 5.6, 0.9], // room around the heart for the puzzle's pieces
};
const ORIGIN = new THREE.Vector3();
const ZOOM_STEP = 0.92; // of the distance, per wheel notch
const POLE = 0.05; // radians kept from straight above or below, where the view would flip
const KEY_LIGHT = new THREE.Vector3(-320, 380, 420); // from the camera: above, to the left and in front
const UP = new THREE.Vector3(0, 0, 1);
// Riding along, the camera keeps this far from the cell, in heart radii: out from the heart's middle,
// a little behind the cell and above it, looking a little ahead of it. It eases after the cell at
// these rates (per second), so the view glides rather than jerks with each surge.
const RIDE = { out: 0.95, behind: 0.35, above: 0.18, ahead: 0.12, follow: 2.2, aim: 4 };
const FLIGHT_S = 1.8; // a camera move, eased in and out
const DRIFT = 0.035; // radians a second round the parts, after a tour's camera move
const DRIFT_MOST = 0.3; // radians, about 17 degrees
const CLOSEST = 2.3; // heart radii from the parts a shot frames: close enough to see them, far enough to keep their surroundings (and to stay outside the lungs)

/**
 * Where the camera looks from, as a cath lab names its X-ray views: degrees round to the patient's
 * left (LAO, positive) or right (RAO, negative) of straight in front, and above (cranial, positive)
 * or below (caudal, negative).
 */
export const viewAngle = { left: 0, above: 0 };
const looking = new THREE.Vector3();

/** Steering this camera from outside the canvas: the RTX view's picture turns and zooms it. */
export const steer: {
  turn: ((dx: number, dy: number) => void) | null; // fractions of the picture's height dragged
  zoom: ((closer: boolean) => void) | null;
} = { turn: null, zoom: null };

const MOST_ROUND = THREE.MathUtils.degToRad(65); // from the front, either way
const MOST_ABOVE = THREE.MathUtils.degToRad(30);
const MOST_BELOW = THREE.MathUtils.degToRad(5);

/**
 * Where to look at parts from: the side they face, out from the heart's middle (the scene's
 * origin), blended with the front and a little above. Never far round from the front, nor steeply
 * from above or below, so the heart stays the right way up and its left and right where the front
 * view has them: a viewer keeps their bearings.
 */
export function shotDirection(center: THREE.Vector3, radius: number, from?: ShotAngle): THREE.Vector3 {
  if (from) {
    const round = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(from[0], -90, 90)); // positive: the patient's left (-x)
    const above = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(from[1], -30, 60));
    return new THREE.Vector3(-Math.sin(round) * Math.cos(above), Math.cos(round) * Math.cos(above), Math.sin(above));
  }
  const out = center.clone().divideScalar(radius);
  out.z *= 0.5;
  const toward = new THREE.Vector3(0, 1, 0.25).addScaledVector(out, 1.3);
  const round = THREE.MathUtils.clamp(Math.atan2(-toward.x, toward.y), -MOST_ROUND, MOST_ROUND); // positive: the patient's right
  const above = THREE.MathUtils.clamp(Math.atan2(toward.z, Math.hypot(toward.x, toward.y)), -MOST_BELOW, MOST_ABOVE);
  return new THREE.Vector3(-Math.sin(round) * Math.cos(above), Math.cos(round) * Math.cos(above), Math.sin(above));
}

/** The view no panel covers, in pixels of the canvas; and the canvas's size. */
export interface FreeArea {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * How far back, looking from `direction`, to see a box whole within the free area: each corner
 * within the free area's width and height, the corners nearer the camera taking more room.
 */
export function fitDistance(box: THREE.Box3, direction: THREE.Vector3, camera: THREE.PerspectiveCamera, free: FreeArea): number {
  const tall = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const up = (tall * (free.bottom - free.top)) / free.height;
  const across = (tall * camera.aspect * (free.right - free.left)) / free.width;
  const right = new THREE.Vector3().crossVectors(direction, UP).normalize();
  const upward = new THREE.Vector3().crossVectors(right, direction).normalize();
  const center = box.getCenter(new THREE.Vector3());
  const corner = new THREE.Vector3();
  let distance = 0;
  for (let i = 0; i < 8; i += 1) {
    corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
    const toward = corner.dot(direction);
    distance = Math.max(distance, Math.abs(corner.dot(right)) / across + toward, Math.abs(corner.dot(upward)) / up + toward);
  }
  return 1.06 * distance;
}

const GAP = 12; // pixels kept clear of each panel

/** In the tour, the quiz and the operations, the view centres on the part the panels leave free, measured. */
const measuredView = (state: ExplorerState) => (state.mode === "tour" || state.mode === "quiz" || state.mode === "operate") && state.rtx === "off";

/** The parts a view of the whole heart frames: the heart and its vessels, with the lungs when wide. */
function framedKeys(model: AnatomyModel, wide: boolean): string[] {
  return [...model.parts.values()].filter((part) => part.layer === "Heart" || part.layer === "Vessels" || (wide && part.key === "lungs")).map((part) => part.key);
}

/**
 * The part of the view the panels leave free: right of the tour's or quiz's card, left of a card
 * or the RTX view on the right, below the top bar and the heart monitor, above the controls.
 */
function freeArea(canvas: HTMLElement): FreeArea {
  const box = canvas.getBoundingClientRect();
  const free = { left: 0, right: box.width, top: 0, bottom: box.height, width: box.width, height: box.height };
  const rect = (selector: string) => {
    const element = document.querySelector(selector);
    const r = element?.getBoundingClientRect();
    return r && r.width > 0 ? { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top } : null;
  };
  for (const selector of ["#story", "#quiz", "#operate"]) {
    const card = rect(selector);
    if (card && card.right < box.width / 2) free.left = Math.max(free.left, card.right + GAP);
  }
  for (const selector of ["#card", "#scan", "#rtx"]) {
    const card = rect(selector);
    if (card && card.left > box.width / 2) free.right = Math.min(free.right, card.left - GAP);
  }
  for (const selector of [".topbar", "#monitor"]) {
    const bar = rect(selector);
    if (bar && bar.bottom < box.height / 3) free.top = Math.max(free.top, bar.bottom + GAP);
  }
  const dock = rect("#dock");
  if (dock && dock.top > box.height / 2) free.bottom = Math.min(free.bottom, dock.top - GAP);
  else free.bottom = Math.min(free.bottom, box.height - 2 * GAP); // no controls below: still a margin
  if (free.right - free.left < box.width / 4 || free.bottom - free.top < box.height / 4) return { ...free, left: 0, right: box.width, top: 0, bottom: box.height };
  return free;
}

interface Controls extends THREE.EventDispatcher<{ start: object }> {
  target: THREE.Vector3;
}

interface Flight {
  from: THREE.Vector3;
  to: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  t: number;
}

export function CameraRig() {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const size = useThree((state) => state.size);
  const invalidate = useThree((state) => state.invalidate);
  const controls = useThree((state) => state.controls) as unknown as Controls | null;
  const radius = useExplorer((state) => state.model?.radius ?? 120);
  const rotate = useExplorer((state) => state.rotate);
  const shadows = useExplorer((state) => state.quality >= 2);
  const shadowSize = useExplorer((state) => (state.quality === 3 ? 4096 : 1024));
  const keyLight = useRef<THREE.DirectionalLight>(null);
  // Swung round the view's vertical: to the side, or behind the heart, where light shines through thin tissue.
  const swing = useExplorer((state) => state.light);
  const keyPosition = useMemo(
    () => KEY_LIGHT.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(swing)).toArray(), // positive: to the right
    [swing],
  );
  useEffect(() => invalidate(), [swing, invalidate]);
  // Slide the model away from open panels: the welcome text and the captions on the left,
  // the details card on the right.
  const measured = useExplorer(measuredView);
  const shiftTarget = useExplorer((state) => {
    if (state.mode === "welcome") return 0.18;
    if (state.rtx !== "off") return -0.25; // the RTX view takes the right half
    if (state.mode === "build") return 0;
    if (state.mode === "explore") return state.selected ? -0.1 : 0;
    return state.selected ? 0 : 0.1;
  });
  // In the puzzle, raise the heart into the band of screen between the top bar and the puzzle's card.
  const liftTarget = useExplorer((state) => (state.mode === "build" && state.buildSpace ? state.buildSpace - TOP_SPACE : 0));
  const lightTarget = useMemo(() => new THREE.Object3D(), []);
  const flight = useRef<Flight | null>(null);
  const rideScratch = useMemo(() => ({ point: new THREE.Vector3(), tangent: new THREE.Vector3(), out: new THREE.Vector3(), eye: new THREE.Vector3(), aim: new THREE.Vector3() }), []);
  const handled = useRef(0);
  const shift = useRef(new Tween(0));
  const lift = useRef(new Tween(0)); // pixels
  const free = useRef<FreeArea | null>(null);
  const measuredAt = useRef(0);
  // After a tour's camera move, the view drifts slowly round its parts, to show their depth.
  const drift = useRef({ left: 0, sign: 1 });

  // The camera carries the studio lights, so the side facing the viewer is always lit.
  useEffect(() => {
    scene.add(camera);
    return () => {
      scene.remove(camera);
    };
  }, [scene, camera]);

  // A new shadow resolution needs a new shadow map: three.js keeps the old one otherwise.
  useEffect(() => {
    const shadow = keyLight.current?.shadow;
    if (!shadow?.map) return;
    shadow.map.dispose();
    shadow.map = null;
    invalidate();
  }, [shadowSize, invalidate]);

  // Turning by drag as the page's own controls do, about the scene's up axis (Z), and zooming.
  useEffect(() => {
    if (!controls) return;
    const orbit = controls as unknown as { target: THREE.Vector3; minDistance: number; maxDistance: number; update: () => void };
    const move = (change: (spherical: THREE.Spherical) => void) => {
      flight.current = null;
      setRotate(false);
      const offset = camera.position.clone().sub(orbit.target);
      const radius = offset.length();
      // Spherical coordinates about Z: phi from straight above, theta around.
      const spherical = new THREE.Spherical(radius, Math.acos(THREE.MathUtils.clamp(offset.z / radius, -1, 1)), Math.atan2(offset.y, offset.x));
      change(spherical);
      spherical.phi = THREE.MathUtils.clamp(spherical.phi, POLE, Math.PI - POLE);
      spherical.radius = THREE.MathUtils.clamp(spherical.radius, orbit.minDistance, orbit.maxDistance);
      const { radius: r, phi, theta } = spherical;
      offset.set(r * Math.sin(phi) * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi));
      camera.position.copy(orbit.target).add(offset);
      orbit.update();
      invalidate();
    };
    steer.turn = (dx, dy) =>
      move((spherical) => {
        spherical.theta -= 2 * Math.PI * dx;
        spherical.phi -= 2 * Math.PI * dy;
      });
    steer.zoom = (closer) =>
      move((spherical) => {
        spherical.radius *= closer ? ZOOM_STEP : 1 / ZOOM_STEP;
      });
    return () => {
      steer.turn = steer.zoom = null;
    };
  }, [controls, camera, invalidate]);

  // Taking hold of the view stops any camera flight, a ride along with the blood and the idle spin.
  useEffect(() => {
    if (!controls) return;
    const stop = () => {
      flight.current = null;
      drift.current.left = 0;
      setRotate(false);
      setRide(false);
    };
    controls.addEventListener("start", stop);
    return () => controls.removeEventListener("start", stop);
  }, [controls]);

  // Camera requests from the tour, Reset view and the quiz.
  useEffect(() => {
    if (!controls) return;
    const fly = (request: CameraRequest | null) => {
      const model = useExplorer.getState().model;
      if (!request || request.seq <= handled.current || !model) return;
      handled.current = request.seq;
      let to: THREE.Vector3;
      let toTarget: THREE.Vector3;
      if (request.kind === "view") {
        // Portrait screens show less width, so step back until the heart fits across.
        const fit = request.name === "build" ? buildFit(camera.aspect) : Math.max(1, 0.95 / camera.aspect);
        to = new THREE.Vector3(...VIEWS[request.name]).multiplyScalar(model.radius * fit);
        toTarget = ORIGIN.clone();
        // In the tour, back far enough that the heart and its vessels (the lungs too, in the wide
        // view) fit between the panels.
        const box = measuredView(useExplorer.getState()) ? model.boxOf(framedKeys(model, request.name === "wide")) : null;
        if (box) {
          const direction = to.clone().normalize();
          to.setLength(Math.max(to.length(), fitDistance(box, direction, camera, measure())));
        }
      } else if (request.kind === "frame") {
        const sphere = model.sphereOf(request.key);
        if (!sphere) return;
        const direction = camera.position.clone().sub(controls.target).normalize();
        to = sphere.center.clone().addScaledVector(direction, 5.4 * sphere.radius);
        toTarget = sphere.center.clone();
      } else {
        const box = model.boxOf(request.keys);
        if (!box) return;
        const area = measuredView(useExplorer.getState()) ? measure() : freeArea(gl.domElement);
        toTarget = box.getCenter(new THREE.Vector3());
        const direction = shotDirection(toTarget, model.radius, request.from);
        const distance = THREE.MathUtils.clamp(fitDistance(box, direction, camera, area), CLOSEST * model.radius, 6 * model.radius);
        to = toTarget.clone().addScaledVector(direction, distance);
      }
      const touring = useExplorer.getState().mode === "tour" && !REDUCED_MOTION;
      drift.current = { left: touring ? DRIFT_MOST : 0, sign: request.seq % 2 ? 1 : -1 };
      if (!request.animate || REDUCED_MOTION) {
        camera.position.copy(to);
        controls.target.copy(toTarget);
        flight.current = null;
      } else {
        flight.current = { from: camera.position.clone(), to, fromTarget: controls.target.clone(), toTarget, t: 0 };
      }
      invalidate();
    };
    fly(useExplorer.getState().camera);
    return useExplorer.subscribe((state, previous) => {
      if (state.camera !== previous.camera) fly(state.camera);
    });
  }, [controls, camera, invalidate]);

  useEffect(() => {
    if (measured) return;
    free.current = null;
    shift.current.set(shiftTarget, true, 0.9);
    lift.current.set(liftTarget / 2, true, 0.9);
    invalidate();
  }, [measured, shiftTarget, liftTarget, invalidate]);

  /** Centre the view on the free area: shift it across by a fraction of its width, lift it in pixels. */
  const measure = () => {
    const area = freeArea(gl.domElement);
    free.current = area;
    const across = ((area.left + area.right) / 2 - area.width / 2) / area.width;
    const up = area.height / 2 - (area.top + area.bottom) / 2;
    if (Math.abs(across - shift.current.target) * area.width > 2) shift.current.set(across, true, 0.9);
    if (Math.abs(up - lift.current.target) > 2) lift.current.set(up, true, 0.9);
    return area;
  };

  useFrame((_, dt) => {
    let moving = false;
    const current = flight.current;
    if (current && controls) {
      current.t = Math.min(1, current.t + dt / FLIGHT_S);
      const k = current.t * current.t * (3 - 2 * current.t);
      camera.position.lerpVectors(current.from, current.to, k);
      controls.target.lerpVectors(current.fromTarget, current.toTarget, k);
      if (current.t >= 1) flight.current = null;
      moving = true;
    }
    const route = ridden.route;
    if (useExplorer.getState().ride && route && controls) {
      flight.current = null;
      const { point, tangent, out, eye, aim } = rideScratch;
      route.getPoint(ridden.t, point);
      route.getTangent(ridden.t, tangent);
      out.copy(point);
      if (out.lengthSq() < 1) out.copy(camera.position).sub(controls.target);
      out.normalize();
      eye.copy(point).addScaledVector(out, RIDE.out * radius).addScaledVector(tangent, -RIDE.behind * radius).addScaledVector(UP, RIDE.above * radius);
      aim.copy(point).addScaledVector(tangent, RIDE.ahead * radius);
      camera.position.lerp(eye, 1 - Math.exp(-dt * RIDE.follow));
      controls.target.lerp(aim, 1 - Math.exp(-dt * RIDE.aim));
      moving = true;
    }
    // A slow drift round the parts once the camera has arrived, stopped by the viewer taking hold.
    const state = useExplorer.getState();
    if (!flight.current && drift.current.left > 0 && controls && !state.ride && !state.rotate) {
      const turn = Math.min(drift.current.left, DRIFT * dt);
      drift.current.left -= turn;
      camera.position.sub(controls.target).applyAxisAngle(UP, turn * drift.current.sign).add(controls.target);
      camera.lookAt(controls.target);
      moving = true;
    }
    if (measured && performance.now() - measuredAt.current > 300) {
      measuredAt.current = performance.now();
      measure();
    }
    if (shift.current.step(dt)) moving = true;
    if (lift.current.step(dt)) moving = true;
    const offset = size.width > 760 ? shift.current.value : 0;
    if (Math.abs(offset) > 0.001 || Math.abs(lift.current.value) > 0.5) {
      camera.setViewOffset(size.width, size.height, -offset * size.width, lift.current.value, size.width, size.height);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
    lightTarget.position.copy(controls?.target ?? ORIGIN);
    const toward = looking.copy(camera.position).sub(controls?.target ?? ORIGIN).normalize();
    viewAngle.left = THREE.MathUtils.radToDeg(Math.atan2(-toward.x, toward.y)); // the patient's left is -x, the front +y
    viewAngle.above = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(toward.z, -1, 1)));
    if (moving) invalidate();
  });

  return (
    <>
      <OrbitControls makeDefault enableDamping autoRotate={rotate && !REDUCED_MOTION} autoRotateSpeed={0.7} />
      <primitive object={lightTarget} />
      {createPortal(
        <>
          <directionalLight
            ref={keyLight}
            position={keyPosition}
            intensity={2.6}
            color={0xfff0e4}
            target={lightTarget}
            castShadow={shadows}
            shadow-mapSize={[shadowSize, shadowSize]}
            shadow-bias={-0.0004}
            shadow-normalBias={0.6}
            shadow-camera-left={-2.2 * radius}
            shadow-camera-right={2.2 * radius}
            shadow-camera-top={2.2 * radius}
            shadow-camera-bottom={-2.2 * radius}
            shadow-camera-near={10}
            shadow-camera-far={12 * radius}
          />
          <directionalLight position={[280, 240, -1400]} intensity={1.4} color={0x9fd8ff} target={lightTarget} />
        </>,
        camera,
      )}
    </>
  );
}
