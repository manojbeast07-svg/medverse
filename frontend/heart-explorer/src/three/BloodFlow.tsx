import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { RIDE_STOPS } from "../data/content";
import { squeezeOf } from "../lib/conditions";
import { beatFraction } from "../lib/ecg";
import { setRideStop, useExplorer } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { bloodRoute, oxygenAt, redCell, stretchAt, surge } from "./blood";

const CELLS = 150;
const CLOSE_UP = 3.3; // heart radii from its middle, the front view's: nearer than this, the cells shrink
const TRAIL_POINTS = 240;
const BEATS_PER_LAP = 5;
const RIDE_BEATS_PER_LAP = 60; // in slow motion while riding along, to see where the cell goes
const RIDE_HURRY = 3; // faster round the long stretch through the body, where there is little to see
const BODY_STRETCHES = new Set([0, RIDE_STOPS.length - 1]);
const PUSH_FLOW = 0.6; // of a beat's blood that a chest compression moves, over PUSH_S
const PUSH_S = 0.3;
// Blood's own colors in the realistic look, dark red to bright red; blue and red to teach.
const OXYGEN_POOR = { real: new THREE.Color("#4a0718"), color: new THREE.Color("#4d86ff") };
const OXYGEN_RICH = { real: new THREE.Color("#e01b26"), color: new THREE.Color("#ff3b36") };

/** The cell the ride follows: where it is round the route (0..1) and the route, for the camera. */
export const ridden: { t: number; route: THREE.CatmullRomCurve3 | null } = { t: 0, route: null };

/** The cells as the Omniverse app draws them (see scene.py's set_cells), for the live link; null while the flow is off. */
export interface LinkedCells {
  at: number[]; // x, y, z of each, scene millimetres
  rich: string; // "1" for each oxygen-rich cell, "0" for the rest
  size: number; // radius, millimetres
  clock: number; // seconds they have tumbled
  lead: boolean; // the first is the cell a ride follows
}
export const linkedCells: { value: LinkedCells | null } = { value: null };

/** Each cell's own tumble: an axis it turns about, how fast, and where it started. */
function tumbles(count: number) {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  return Array.from({ length: count }, () => ({
    axis: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
    speed: 1.5 + 3 * random(),
    start: random() * Math.PI * 2,
  }));
}

/**
 * "Follow the blood": red blood cells that loop through the heart, tumbling as they go, dark to the
 * lungs and bright red back out. They surge as the heart squeezes and drift while it fills, so they
 * move with the beat itself: weakly for a weak pump, unevenly for an uneven one, and with each tap
 * of a viewer pacing it. Riding along, one cell leads, larger, and the flow goes in slow motion.
 */
export function BloodFlow({ model }: { model: AnatomyModel }) {
  const on = useExplorer((state) => state.flow && !state.scan3d);
  const riding = useExplorer((state) => state.ride);
  const invalidate = useThree((state) => state.invalidate);
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls);
  const cells = useRef<THREE.InstancedMesh>(null);
  const lead = useRef<THREE.Mesh>(null);
  const lap = useRef(0);
  const lastMoment = useRef<number | null>(null);
  const clock = useRef(0);
  const pushed = useRef({ last: 0, owed: 0 }); // the last compression seen, and the flow it still owes
  const scratch = useMemo(
    () => ({ matrix: new THREE.Matrix4(), point: new THREE.Vector3(), color: new THREE.Color(), turn: new THREE.Quaternion(), scale: new THREE.Vector3() }),
    [],
  );
  const spin = useMemo(() => tumbles(CELLS + 1), []);
  const cell = useMemo(() => redCell(), []);
  // Drawn over everything, like a dye in an X-ray, so the route shows through the walls; lit, so
  // each cell's dimples show.
  const cellMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0, depthTest: false, transparent: true, opacity: 0.96 }),
    [],
  );
  const leadMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0, depthTest: false, transparent: true, emissiveIntensity: 0.6 }),
    [],
  );
  const trail = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3));
    const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.35, depthTest: false, toneMapped: false });
    const line = new THREE.LineLoop(geometry, material);
    line.renderOrder = 20;
    line.frustumCulled = false;
    return line;
  }, []);

  useEffect(() => {
    if (!on) linkedCells.value = null;
    invalidate();
  }, [on, riding, invalidate]);
  useEffect(
    () => () => {
      cell.dispose();
      cellMaterial.dispose();
      leadMaterial.dispose();
      trail.geometry.dispose();
      (trail.material as THREE.Material).dispose();
    },
    [cell, cellMaterial, leadMaterial, trail],
  );

  /** A cell at `t` round the route, tumbling, of radius `size`. */
  const place = (route: THREE.CatmullRomCurve3, t: number, size: number, index: number) => {
    route.getPoint(t, scratch.point);
    const { axis, speed, start } = spin[index];
    scratch.turn.setFromAxisAngle(axis, start + clock.current * speed);
    return scratch.matrix.compose(scratch.point, scratch.turn, scratch.scale.setScalar(size));
  };

  useFrame((_, dt) => {
    const mesh = cells.current;
    if (!on || !mesh) return;
    const route = bloodRoute(model);
    if (!route) return;
    const { bpm, playing, condition, manifest, look, ride, rideStop, pushes, oxygen } = useExplorer.getState();
    // Showing oxygen, the cells take its colors: teaching blue and red, or true dark and bright red.
    const palette = oxygen ? (oxygen === "true" ? "real" : "color") : look;
    const poor = OXYGEN_POOR[palette];
    const rich = OXYGEN_RICH[palette];
    // A weaker squeeze moves less blood: it flows slower. Riding along, it flows in slow motion,
    // hurrying round the body.
    const pumped = squeezeOf(condition, "left_ventricle");
    const leadStretch = stretchAt(lap.current, RIDE_STOPS.length);
    const perLap = ride ? RIDE_BEATS_PER_LAP / (BODY_STRETCHES.has(leadStretch) ? RIDE_HURRY : 1) : BEATS_PER_LAP;
    const timing = manifest?.function.left_ventricle;
    const moment = model.momentNow;
    if (playing && model.phases > 1 && timing && lastMoment.current !== null) {
      const phases = model.phases;
      const moved = (((moment - lastMoment.current) % phases) + phases) % phases / phases; // of a beat, this frame
      const systole = (((timing.es_phase - timing.ed_phase) % phases) + phases) % phases / phases;
      if (moved < 0.5) lap.current = (lap.current + (moved * surge(beatFraction(moment, phases, timing.ed_phase), systole) * pumped) / perLap) % 1;
    } else if (playing) {
      lap.current = (lap.current + (dt * bpm * pumped) / 60 / perLap) % 1; // a scan of one moment: a steady flow
    }
    lastMoment.current = moment;
    // CPR: each chest compression pushes blood on, when the heart itself pumps none.
    const push = pushes[pushes.length - 1];
    if (push !== undefined && push !== pushed.current.last) {
      pushed.current.last = push;
      pushed.current.owed += PUSH_FLOW / perLap;
    }
    if (pushed.current.owed > 0) {
      const step = Math.min(pushed.current.owed, (dt * PUSH_FLOW) / perLap / PUSH_S);
      pushed.current.owed -= step;
      lap.current = (lap.current + step) % 1;
    }
    if (playing) clock.current += dt;
    ridden.t = lap.current;
    ridden.route = route;
    if (ride && leadStretch !== rideStop) setRideStop(leadStretch);

    // Close up, the cells shrink and let the parts show through them, so a part being looked at
    // is not hidden under them; riding along, they stay as they are, the view being among them.
    // How close is measured to what the camera looks at (a tour's close-up of a part away from the
    // heart's middle is close all the same); in the tour, where the parts are the story, smaller still.
    const looked = (controls as unknown as { target?: THREE.Vector3 } | null)?.target;
    const distance = looked ? camera.position.distanceTo(looked) : camera.position.length();
    const near = ride ? 1 : THREE.MathUtils.clamp(distance / (CLOSE_UP * model.radius), 0.3, 1);
    const size = model.radius * 0.03 * near * (!ride && useExplorer.getState().mode === "tour" ? 0.75 : 1);
    cellMaterial.opacity = 0.6 + (0.36 * (near - 0.45)) / 0.55;
    const at: number[] = [];
    let oxygenated = "";
    for (let i = 0; i < CELLS; i += 1) {
      const t = (i / CELLS + lap.current) % 1;
      // Riding along, the cell in the lead's place is drawn as the lead.
      mesh.setMatrixAt(i, place(route, t, ride && i === 0 ? 0 : size, i));
      at.push(Math.round(scratch.point.x * 10) / 10, Math.round(scratch.point.y * 10) / 10, Math.round(scratch.point.z * 10) / 10);
      const oxygen = oxygenAt(t);
      oxygenated += oxygen > 0.5 ? "1" : "0";
      mesh.setColorAt(i, scratch.color.copy(poor).lerp(rich, oxygen));
    }
    linkedCells.value = { at, rich: oxygenated, size: Math.round(size * 100) / 100, clock: Math.round(clock.current * 100) / 100, lead: ride };
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (lead.current) {
      lead.current.visible = ride;
      place(route, lap.current, size * 2.2, CELLS).decompose(lead.current.position, lead.current.quaternion, lead.current.scale);
      leadMaterial.color.copy(poor).lerp(rich, oxygenAt(lap.current));
      leadMaterial.emissive.copy(leadMaterial.color);
    }
    const positions = trail.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colors = trail.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let s = 0; s < TRAIL_POINTS; s += 1) {
      const t = s / TRAIL_POINTS;
      route.getPoint(t, scratch.point);
      positions.setXYZ(s, scratch.point.x, scratch.point.y, scratch.point.z);
      scratch.color.copy(poor).lerp(rich, oxygenAt(t));
      colors.setXYZ(s, scratch.color.r, scratch.color.g, scratch.color.b);
    }
    positions.needsUpdate = true;
    colors.needsUpdate = true;
    if (playing) invalidate();
  });

  return (
    <group visible={on}>
      <primitive object={trail} />
      <instancedMesh ref={cells} args={[cell, cellMaterial, CELLS]} renderOrder={21} frustumCulled={false} />
      <mesh ref={lead} geometry={cell} material={leadMaterial} renderOrder={22} frustumCulled={false} visible={false} />
    </group>
  );
}
