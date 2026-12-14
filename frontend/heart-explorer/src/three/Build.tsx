import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

import { grabPiece, missPiece, nearPiece, placePiece, REDUCED_MOTION, useExplorer } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { apart, buildFrame, freeFrame, scatterOffsets, SNAP } from "./build";
import { ghostMaterial } from "./ghost";
import { VIEWS } from "./CameraRig";

const ZERO = new THREE.Vector3();
const NEAR = "#82dba0";
const NEAR_COLOR = new THREE.Color(NEAR);

interface Ghost {
  object: THREE.Object3D;
  material: THREE.ShaderMaterial;
  color: THREE.Color;
}

interface Drag {
  key: string;
  pointer: number;
  plane: THREE.Plane; // across the view, through the piece
  grab: THREE.Vector3; // from where the pointer meets the plane to the piece's centre
  near: boolean; // close enough to snap in when let go
}

/** Outlines of the pieces in their places in the whole heart, at the moment of the beat shown. */
function makeGhosts(model: AnatomyModel, keys: string[]): Map<string, Ghost> {
  model.root.updateMatrixWorld(true);
  const ghosts = new Map<string, Ghost>();
  for (const key of keys) {
    const part = model.parts.get(key);
    const source = part && model.objectOf(part);
    if (!part || !source?.parent) continue;
    const color = new THREE.Color(...part.info.color);
    const material = ghostMaterial(color);
    const shape = source.clone(); // shares the piece's geometry
    shape.position.copy(source.userData.base);
    shape.traverse((node) => {
      node.visible = true;
      if (node instanceof THREE.Mesh) {
        node.material = material;
        node.castShadow = false;
        node.receiveShadow = false;
      }
    });
    const object = new THREE.Group();
    object.matrixAutoUpdate = false;
    object.matrix.copy(source.parent.matrixWorld);
    object.add(shape);
    ghosts.set(key, { object, material, color });
  }
  return ghosts;
}

/** The puzzle in the 3D view: the pieces scatter, follow the pointer, show where they belong and snap in. */
export function Build({ model }: { model: AnatomyModel }) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const canvas = useThree((state) => state.gl.domElement);
  // Where the view's own pointer handling listens, so a press on a piece can be kept from it.
  const surface = useThree((state) => (state.events.connected as HTMLElement | undefined) ?? state.gl.domElement);
  const invalidate = useThree((state) => state.invalidate);
  const height = useThree((state) => state.size.height);
  const active = useExplorer((state) => state.mode === "build");
  const round = useExplorer((state) => state.build.round);
  const holder = useMemo(() => new THREE.Group(), []);
  const pieces = useMemo(() => model.buildable(), [model]);
  const rest = useRef(new Map<string, THREE.Vector3>()); // where each loose piece lies
  const shown = useRef(new Map<string, THREE.Vector3>()); // each piece's offset on screen, easing to its rest or its place
  const ghosts = useRef(new Map<string, Ghost>());
  const drag = useRef<Drag | null>(null);
  const glowing = useRef(false); // the held piece glows green, close enough to snap in

  useEffect(() => {
    shown.current = new Map();
  }, [model]);

  useEffect(
    () =>
      useExplorer.subscribe((state, previous) => {
        if (state.build !== previous.build || state.mode !== previous.mode) invalidate();
      }),
    [invalidate],
  );

  // A new round: the pieces fly out to where they wait, and outlines mark their places.
  useEffect(() => {
    if (!active) return;
    const homes = new Map(pieces.map((key) => [key, { home: model.parts.get(key)!.center, size: model.parts.get(key)!.size }]));
    // Until the card has shown once, take it at about a quarter of the screen.
    const card = useExplorer.getState().buildSpace || 0.25 * height;
    const frame = freeFrame(buildFrame(VIEWS.build, model.radius, camera.fov, camera.aspect), height, card);
    rest.current = scatterOffsets(homes, frame, 0.8 * model.radius);
    const made = makeGhosts(model, pieces);
    ghosts.current = made;
    for (const ghost of made.values()) holder.add(ghost.object);
    invalidate();
    return () => {
      for (const ghost of made.values()) {
        holder.remove(ghost.object);
        ghost.material.dispose();
      }
      ghosts.current = new Map();
      rest.current = new Map(); // on leaving the puzzle the pieces go home
      invalidate();
    };
  }, [active, round, model, pieces, camera, height, holder, invalidate]);

  // Dragging: a press on a loose piece picks it up and moves it across the view.
  useEffect(() => {
    if (!active) return;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const spot = new THREE.Vector3();
    const view = new THREE.Vector3();
    const aim = (event: PointerEvent) => {
      const box = surface.getBoundingClientRect();
      pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
    };
    const move = (event: PointerEvent) => {
      const held = drag.current;
      if (!held || event.pointerId !== held.pointer) return;
      aim(event);
      if (!raycaster.ray.intersectPlane(held.plane, spot)) return;
      const offset = spot.add(held.grab).sub(model.parts.get(held.key)!.center);
      shown.current.set(held.key, offset.clone());
      model.setOffset(held.key, offset);
      held.near = apart(offset, camera.getWorldDirection(view)) < SNAP * model.radius;
      nearPiece(held.near ? held.key : null);
      canvas.style.cursor = "grabbing";
      invalidate();
    };
    const release = (event: PointerEvent) => {
      const held = drag.current;
      if (!held || event.pointerId !== held.pointer) return;
      drag.current = null;
      stopListening();
      nearPiece(null);
      canvas.style.cursor = "grab";
      const offset = shown.current.get(held.key) ?? new THREE.Vector3();
      camera.getWorldDirection(view);
      if (apart(offset, view) < SNAP * model.radius) {
        placePiece(held.key);
      } else {
        rest.current.set(held.key, offset.clone());
        // Let go over another piece's place: say whose place it is.
        const at = model.parts.get(held.key)!.center.clone().add(offset);
        let near: string | null = null;
        let nearest = SNAP * model.radius;
        for (const key of pieces) {
          const distance = key === held.key ? Infinity : apart(at.clone().sub(model.parts.get(key)!.center), view);
          if (distance < nearest) [near, nearest] = [key, distance];
        }
        missPiece(near);
      }
      invalidate();
    };
    const stopListening = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
    const press = (event: PointerEvent) => {
      if (drag.current) {
        event.stopPropagation(); // a second finger should not turn the view under a held piece
        return;
      }
      const { build } = useExplorer.getState();
      if (build.time !== null || event.button !== 0) return;
      aim(event);
      const key = model.pick(raycaster.intersectObject(model.root, true));
      if (!key || !build.pieces.includes(key) || build.placed.includes(key)) return;
      // The piece moves, not the view.
      event.stopPropagation();
      event.preventDefault();
      const center = model.parts.get(key)!.anchor.position;
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(view), center);
      if (!raycaster.ray.intersectPlane(plane, spot)) return;
      drag.current = { key, pointer: event.pointerId, plane, grab: center.clone().sub(spot), near: false };
      grabPiece();
      canvas.style.cursor = "grabbing";
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", release);
      window.addEventListener("pointercancel", release);
      invalidate();
    };
    surface.addEventListener("pointerdown", press, { capture: true });
    return () => {
      surface.removeEventListener("pointerdown", press, { capture: true });
      stopListening();
      drag.current = null;
    };
  }, [active, model, pieces, camera, canvas, surface, invalidate]);

  useFrame((_, dt) => {
    const { mode, build } = useExplorer.getState();
    const playing = mode === "build";
    const ease = REDUCED_MOTION ? 1 : 1 - Math.exp(-dt * 9);
    let moving = false;
    for (const key of pieces) {
      if (drag.current?.key === key) continue;
      const target = playing && !build.placed.includes(key) ? (rest.current.get(key) ?? ZERO) : ZERO;
      let offset = shown.current.get(key);
      if (!offset) shown.current.set(key, (offset = new THREE.Vector3()));
      if (offset.equals(target)) continue;
      if (offset.distanceToSquared(target) < 0.04) offset.copy(target);
      else {
        offset.lerp(target, ease);
        moving = true;
      }
      model.setOffset(key, offset);
    }
    // The outer surface returns once the heart is whole and every piece is home.
    const scattered = pieces.some((key) => !(shown.current.get(key) ?? ZERO).equals(ZERO));
    model.setBuilding((playing && build.time === null) || scattered);

    // The held piece's outline shows brightly; once it would snap in, piece and outline turn green.
    const held = drag.current;
    for (const [key, ghost] of ghosts.current) {
      ghost.object.visible = playing && build.time === null && !build.placed.includes(key);
      const holding = held?.key === key;
      ghost.material.uniforms.uOpacity.value = holding ? (held.near ? 0.35 : 0.7) : 0.22;
      ghost.material.uniforms.uColor.value.copy(holding && held.near ? NEAR_COLOR : ghost.color);
      ghost.material.depthTest = !holding;
    }
    // Re-applied every frame: a change of hover in between resets the highlights.
    if (held?.near) model.highlight({ ...useExplorer.getState(), flash: { key: held.key, color: NEAR, strength: 0.3 } });
    else if (glowing.current) model.highlight(useExplorer.getState());
    glowing.current = Boolean(held?.near);
    if (moving) invalidate();
  });

  return <primitive object={holder} />;
}
