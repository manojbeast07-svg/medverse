import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { CONDITIONS, SURFACE_KEY } from "../data/content";
import { DYE_S, useExplorer } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { anteriorCourse, smoothed } from "./coronary";
import { infarcted } from "./press";
import { tubeGeometry, tubeTurns, writeTube } from "./tube";

export const RADIUS_MM = 1.7; // the artery, about 3.5 mm across
const SINK_MM = 0.6; // how far its middle sits above the surface: half buried in the groove's fat
const SEGMENTS = 48;
const SIDES = 8;
export const CLOT_AT = 0.36; // of the way down the artery: a blockage in its upper middle
const STENT_MM = { length: 9, closed: 1.2, open: 2.4 };
const FLOWING = new THREE.Color("#a52b35");
const STARVED = new THREE.Color("#3f1222"); // beyond the clot, no blood flows
const DYE = new THREE.Color("#f2fbff"); // X-ray dye, injected in an operation
const UNSEEN = new THREE.Color("#7c1c17"); // on the X-ray screen, an artery without dye is no different from the heart's wall
const DYE_FADES_S = 2.5; // after reaching as far as it can

/** How far injected dye has run down the artery (0 to 1) and how much of it is left, for the RTX view. */
export const dyeShown = { front: 0, left: 0 };

/** The artery's course now, down its middle, for the operation's wire to follow; null while it is hidden. */
export const coronaryCurve: { value: THREE.CatmullRomCurve3 | null } = { value: null };

/** What the live link sends the Omniverse app: the artery's tube points, and the clot and stent. */
export const coronaryForLink: {
  value: { at: number[]; segments: number; sides: number; clot: number[] | null; along: number[]; size: number; stent: number } | null;
} = { value: null };

interface Course {
  mesh: THREE.Mesh;
  indices: number[];
}

/** The course on this model, from its surface and ventricles at rest; null if they are missing. */
function findCourse(model: AnatomyModel): Course | null {
  const surface = model.parts.get(SURFACE_KEY)?.meshes[0];
  const left = model.parts.get("left_ventricle")?.meshes[0];
  const right = model.parts.get("right_ventricle")?.meshes[0];
  if (!surface || !left || !right) return null;
  const inMillimetres = (mesh: THREE.Mesh) => {
    mesh.updateMatrix();
    const matrix = new THREE.Matrix4().makeTranslation(mesh.parent?.userData.base ?? new THREE.Vector3()).multiply(mesh.matrix);
    const position = mesh.geometry.getAttribute("position");
    const out = new Float32Array(position.count * 3);
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i += 1) point.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(out, 3 * i);
    return out;
  };
  const normal = surface.geometry.getAttribute("normal");
  if (!normal) return null;
  const forwards = new Float32Array(normal.count);
  for (let i = 0; i < normal.count; i += 1) forwards[i] = normal.getY(i);
  const indices = anteriorCourse(inMillimetres(surface), forwards, inMillimetres(left), inMillimetres(right));
  return indices.length > 4 ? { mesh: surface, indices } : null;
}

/**
 * The front coronary artery on the heart's surface (realistic look), carried with the beat. In a
 * heart attack a clot blocks it and the artery beyond is dark; opening it puts a stent there, which
 * stays.
 */
export function Coronary({ model }: { model: AnatomyModel }) {
  const invalidate = useThree((state) => state.invalidate);
  const course = useMemo(() => findCourse(model), [model]);
  const tube = useRef<THREE.Mesh>(null);
  const clot = useRef<THREE.Mesh>(null);
  const stent = useRef<THREE.Mesh>(null);
  const opening = useRef({ since: -1, clot: 0 }); // when the balloon began, and how much clot is left
  const material = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.32,
        clearcoat: 0.8,
        clearcoatRoughness: 0.15,
        sheen: 0.4,
        sheenColor: new THREE.Color("#ff8a80"),
        clippingPlanes: [model.cutPlane, model.sweepPlane],
      }),
    [model],
  );
  const clotMaterial = useMemo(
    () => new THREE.MeshPhysicalMaterial({ color: "#2a0508", roughness: 0.55, clearcoat: 0.4, clippingPlanes: [model.cutPlane, model.sweepPlane] }),
    [model],
  );
  const stentMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#d8e0e3", metalness: 1, roughness: 0.2, wireframe: true, clippingPlanes: [model.cutPlane, model.sweepPlane] }),
    [model],
  );
  const stentGeometry = useMemo(() => new THREE.CylinderGeometry(1, 1, STENT_MM.length, 10, 6, true), []);
  const scratch = useMemo(
    () => ({
      point: new THREE.Vector3(),
      delta: new THREE.Vector3(),
      rest: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      up: new THREE.Vector3(0, 1, 0),
      at: new THREE.Vector3(),
      along: new THREE.Vector3(),
      facing: new THREE.Quaternion(),
      color: new THREE.Color(),
    }),
    [],
  );
  // One curve and one tube for the life of the model, moved in place each frame: building new ones
  // every frame cost more than anything else the page does per frame.
  const built = useMemo(() => {
    if (!course) return null;
    const curve = new THREE.CatmullRomCurve3(
      course.indices.map(() => new THREE.Vector3()),
      false,
      "centripetal",
    );
    curve.arcLengthDivisions = SEGMENTS * 2; // finer than the tube's rings, at half the cost of the default 200
    const geometry = tubeGeometry(SEGMENTS, SIDES, RADIUS_MM);
    const count = geometry.getAttribute("position").count;
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const morphs = course.mesh.geometry.morphAttributes.position?.length ?? 0;
    return {
      curve,
      geometry,
      turns: tubeTurns(SIDES),
      stills: null as Float32Array | null, // each course point at the heart's rest (fullest), made once
      seen: new Float64Array(morphs + 2 + 16).fill(NaN), // what the tube was last built from
      colors: "",
    };
  }, [course]);

  useEffect(
    () => () => {
      material.dispose();
      clotMaterial.dispose();
      stentMaterial.dispose();
      stentGeometry.dispose();
      built?.geometry.dispose();
    },
    [material, clotMaterial, stentMaterial, stentGeometry, built],
  );

  useFrame((_, dt) => {
    const mesh = tube.current;
    if (!mesh || !course || !built) return;
    const state = useExplorer.getState();
    const part = model.parts.get(SURFACE_KEY)!;
    const shown =
      state.look === "real" &&
      state.layers.includes("Heart") &&
      state.explode.value < 0.05 &&
      !state.scan3d &&
      state.mode !== "build" &&
      part.visible &&
      (!state.focus || state.focus.includes(SURFACE_KEY));
    mesh.visible = shown;
    if (!shown) {
      clot.current!.visible = stent.current!.visible = false;
      coronaryForLink.value = coronaryCurve.value = null;
      dyeShown.left = 0;
      return;
    }

    const { mesh: surface, indices } = course;
    const { curve, geometry } = built;
    const weights = surface.morphTargetInfluences ?? [];
    surface.updateWorldMatrix(true, false);

    // The tube moves only when what it follows does: the beat, a starving patch, or the heart itself
    // (a chest compression). Turning the camera or a paused heart needs no new tube.
    let changed = false;
    let slot = 0;
    const note = (value: number) => {
      if (built.seen[slot] !== value) {
        built.seen[slot] = value;
        changed = true;
      }
      slot += 1;
    };
    for (let k = 0; k < built.seen.length - 18; k += 1) note(weights[k] ?? 0);
    note(infarcted.amount);
    note(infarcted.angle);
    for (const value of surface.matrixWorld.elements) note(value);

    if (changed) {
      // Each point of the course where the surface is now: morphed as the shader morphs it, held from
      // squeezing in where a heart attack starves the wall, and lifted off the surface by the artery.
      const position = surface.geometry.getAttribute("position");
      const normal = surface.geometry.getAttribute("normal");
      const morphs = surface.geometry.morphAttributes.position ?? [];
      const rest = state.manifest?.function.left_ventricle?.ed_phase ?? 0;
      const scale = surface.matrix.elements[0] || 1; // the stored positions' millimetres
      const zone = model.infarctZone;
      if (!built.stills) {
        built.stills = new Float32Array(indices.length * 3);
        indices.forEach((index, i) => {
          scratch.rest.fromBufferAttribute(position, index);
          if (morphs[rest]) scratch.rest.add(scratch.delta.fromBufferAttribute(morphs[rest], index));
          scratch.rest.toArray(built.stills!, 3 * i);
        });
      }
      const active = morphs.flatMap((target, k) => (weights[k] ? [[target, weights[k]] as const] : [])); // a moment between two of the scan's
      const points = indices.map((index, i) => {
        const { point, delta, rest: still, normal: out } = scratch;
        point.fromBufferAttribute(position, index);
        still.fromArray(built.stills!, 3 * i);
        for (const [target, weight] of active) point.add(delta.fromBufferAttribute(target, index).multiplyScalar(weight));
        if (infarcted.amount > 0) {
          const inward = delta.copy(still).applyMatrix4(surface.matrix).sub(zone.origin).normalize();
          const across = Math.acos(Math.min(1, Math.max(-1, inward.dot(zone.toward))));
          const edge = infarcted.angle;
          const t = Math.min(1, Math.max(0, (across - 0.55 * edge) / Math.max(0.45 * edge, 1e-6)));
          const starved = infarcted.amount * (1 - t * t * (3 - 2 * t));
          const squeezed = point.x * inward.x + point.y * inward.y + point.z * inward.z - still.dot(inward);
          point.addScaledVector(inward, -starved * squeezed);
        }
        out.fromBufferAttribute(normal, index).normalize();
        point.addScaledVector(out, SINK_MM / scale);
        return point.applyMatrix4(surface.matrixWorld).toArray();
      });
      smoothed(points).forEach((p, i) => curve.points[i].fromArray(p));
      curve.updateArcLengths();

      writeTube(curve, geometry, SEGMENTS, RADIUS_MM, built.turns); // the tube round it, in the same buffers
    }
    coronaryCurve.value = curve;

    const blocked = CONDITIONS[state.condition].infarct && !state.reopening;
    // On the X-ray screen, no wet shine: only the dye shows the artery.
    material.clearcoat = state.xray ? 0 : 0.8;
    material.sheen = state.xray ? 0 : 0.4;
    material.specularIntensity = state.xray ? 0 : 1;

    // The clot fades away once the balloon has opened the artery.
    const open = opening.current;
    if (state.reopening && open.since < 0) open.since = performance.now();
    if (!state.reopening && !CONDITIONS[state.condition].infarct) open.since = -1;
    open.clot = CONDITIONS[state.condition].infarct ? Math.min(1, open.clot + dt * 2) : Math.max(0, open.clot - dt * 1.5);

    // Beyond the clot the artery is dark: no blood gets past. Injected dye runs down it, as far as
    // the clot, or all the way once it is open, then washes away.
    const dyeAt = state.operation.dyeAt;
    const dyeAge = dyeAt === null ? Infinity : (performance.now() - dyeAt) / 1000;
    const dyeFront = Math.min(blocked ? CLOT_AT : 1, dyeAge / DYE_S);
    const dyeLeft = Math.max(0, Math.min(1, 1 - (dyeAge - DYE_S) / DYE_FADES_S));
    dyeShown.front = dyeFront;
    dyeShown.left = dyeLeft;
    const beyond = blocked ? open.clot : 0;
    const colors = `${state.xray}|${beyond.toFixed(3)}|${dyeFront.toFixed(3)}|${dyeLeft.toFixed(3)}`;
    if (colors !== built.colors) {
      built.colors = colors;
      const attribute = geometry.getAttribute("color") as THREE.BufferAttribute;
      const color = scratch.color;
      for (let ring = 0; ring <= SEGMENTS; ring += 1) {
        if (state.xray) color.copy(UNSEEN);
        else color.copy(FLOWING).lerp(STARVED, ring / SEGMENTS > CLOT_AT ? beyond : 0);
        if (ring / SEGMENTS <= dyeFront) color.lerp(DYE, 0.85 * dyeLeft);
        for (let side = 0; side <= SIDES; side += 1) attribute.setXYZ(ring * (SIDES + 1) + side, color.r, color.g, color.b);
      }
      attribute.needsUpdate = true;
    }

    const at = curve.getPointAt(CLOT_AT, scratch.at);
    const along = curve.getTangentAt(CLOT_AT, scratch.along);
    const facing = scratch.facing.setFromUnitVectors(scratch.up, along);
    clot.current!.visible = open.clot > 0.01;
    clot.current!.position.copy(at);
    clot.current!.quaternion.copy(facing);
    const squashed = 1 - 0.75 * Math.min(1, state.operation.pressure / 12); // by the operation's balloon
    clot.current!.scale.set(RADIUS_MM * 1.25 * open.clot * squashed, RADIUS_MM * 2.2 * open.clot, RADIUS_MM * 1.25 * open.clot * squashed);
    // The stent: a wire mesh tube the balloon opens, which then stays in the artery.
    const stentOn = state.reopening || state.reopenedAfter !== null;
    const widening = state.reopening && open.since >= 0 ? Math.min(1, (performance.now() - open.since) / 1400) : 1;
    const width = STENT_MM.closed + (STENT_MM.open - STENT_MM.closed) * widening;
    stent.current!.visible = stentOn;
    stent.current!.position.copy(at);
    stent.current!.quaternion.copy(facing);
    stent.current!.scale.set(width, 1, width);

    const tenths = (value: number) => Math.round(value * 10) / 10;
    const positions = geometry.getAttribute("position").array as Float32Array;
    coronaryForLink.value = {
      // Only the live link reads the tube's points, and only while the RTX view is open.
      get at() {
        return Array.from(positions, tenths);
      },
      segments: SEGMENTS,
      sides: SIDES,
      clot: open.clot > 0.01 || stentOn ? at.toArray().map(tenths) : null,
      along: along.toArray().map((value) => Math.round(value * 1000) / 1000),
      size: Math.round(RADIUS_MM * open.clot * 100) / 100,
      stent: stentOn ? tenths(width) : 0,
    };
    if (state.reopening || (open.clot > 0 && open.clot < 1) || dyeLeft > 0) invalidate();
  });

  if (!course || !built) return null;
  return (
    <group>
      <mesh ref={tube} geometry={built.geometry} material={material} castShadow renderOrder={1} />
      <mesh ref={clot} material={clotMaterial} visible={false}>
        <sphereGeometry args={[1, 16, 12]} />
      </mesh>
      <mesh ref={stent} geometry={stentGeometry} material={stentMaterial} visible={false} />
    </group>
  );
}
