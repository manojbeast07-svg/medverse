import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

import { CONDITIONS, OXYGEN_COLORS } from "../data/content";
import { breathAt } from "../lib/breath";
import { addRulerPoint, hover, pick, REDUCED_MOTION, rhythmOf, useExplorer, type ExplorerState } from "../state/store";
import type { AnatomyModel } from "./anatomy";
import { breathed, infarctSize, infarcted, PRESS_DEPTH, pressAt, pressed } from "./press";
import { infarct, quiver } from "./tissue";
import { Tween } from "./tween";

const ORIGIN = new THREE.Vector3();
const QUIVER_MM = 1.5; // how far a fibrillating heart's surface twitches
const QUIVER_RATE = 1.5; // of the full quiver a second, as it starts or stops
const INFARCT_RATE = { on: 0.6, off: 0.35 }; // a second: the muscle darkens quickly, and recovers slowly


/** The segmented anatomy, kept in step with the store; it beats, fades, comes apart and is cut open. */
export function Anatomy({ model }: { model: AnatomyModel }) {
  const invalidate = useThree((state) => state.invalidate);
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const controls = useThree((state) => state.controls) as unknown as { target: THREE.Vector3 } | null;
  const cut = useRef(new Tween(0));
  const explode = useRef(new Tween(0));
  const appliedExplode = useRef(-1);
  const quivering = useRef(0);
  const breathing = useRef({ seconds: 0, amount: 0 }); // time breathed, and how strongly (eases in and out)
  const scan3d = useExplorer((state) => state.scan3d);

  // The parts' boxes at each scanned moment, measured while the browser is idle (see bounds.ts).
  useEffect(() => model.measureWhenIdle(), [model]);

  useEffect(() => {
    const apply = (state: ExplorerState, previous?: ExplorerState) => {
      let changed = !previous;
      if (!previous || state.look !== previous.look || state.layers !== previous.layers || state.focus !== previous.focus) {
        model.setView({ look: state.look, layers: state.layers, focus: state.focus });
        changed = true;
      }
      if (!previous || state.phase !== previous.phase || state.playing !== previous.playing) {
        // While a morphing model beats, the Driver moves it every frame, between the moments too.
        if (!(state.playing && model.smooth)) model.setMoment(state.phase);
        // While a still scan shows in place of the model, the heartbeat changes nothing on screen.
        changed ||= !state.scan3d || Boolean(state.ct?.motion);
      }
      if (!previous || state.oxygen !== previous.oxygen) {
        model.setOxygen(state.oxygen ? OXYGEN_COLORS[state.oxygen] : null);
        changed = true;
      }
      if (!previous || state.xray !== previous.xray) {
        model.setMatte(state.xray);
        changed = true;
      }
      if (!previous || state.condition !== previous.condition) {
        // A condition comes on gradually, so the heart is seen to weaken; a new model starts with it.
        model.setSqueeze(CONDITIONS[state.condition].squeeze, state.manifest?.function.left_ventricle?.ed_phase ?? 0, !previous || REDUCED_MOTION);
        changed = true;
      }
      if (!previous || state.selected !== previous.selected || state.hovered !== previous.hovered || state.flash !== previous.flash) {
        model.highlight(state);
        changed = true;
      }
      if (!previous || state.cut !== previous.cut) {
        cut.current.set(state.cut.value, state.cut.animate, 1.6);
        changed = true;
      }
      if (!previous || state.explode !== previous.explode) {
        explode.current.set(state.explode.value, state.explode.animate, 1.6);
        changed = true;
      }
      if (changed) invalidate();
    };
    apply(useExplorer.getState());
    return useExplorer.subscribe(apply);
  }, [model, invalidate]);

  useFrame((_, dt) => {
    const moving = [cut.current.step(dt), explode.current.step(dt), model.stepSqueeze(dt)].some(Boolean);
    // A heart in fibrillation quivers; a chest compression squashes it between breastbone and spine.
    const state = useExplorer.getState();
    const target = rhythmOf(state) === "quivering" && !REDUCED_MOTION ? 1 : 0;
    quivering.current = target > quivering.current ? Math.min(target, quivering.current + dt * QUIVER_RATE) : Math.max(target, quivering.current - dt * QUIVER_RATE);
    quiver(quivering.current * QUIVER_MM, dt);
    const last = state.pushes[state.pushes.length - 1];
    pressed.value = last === undefined ? 0 : pressAt((performance.now() - last) / 1000);
    model.root.scale.set(1, 1 - PRESS_DEPTH * pressed.value, 1);
    // A blocked artery's patch darkens and stills, growing with the time without blood; it recovers once opened.
    const starving = CONDITIONS[state.condition].infarct ? 1 : 0;
    const was = infarcted.amount;
    infarcted.amount = starving > was ? Math.min(1, was + dt * INFARCT_RATE.on) : Math.max(0, was - dt * INFARCT_RATE.off);
    const zone = model.infarctZone;
    if (state.attackAt !== null) infarcted.angle = zone.angle * infarctSize((performance.now() - state.attackAt) / 1000);
    infarct(REDUCED_MOTION ? starving : infarcted.amount, zone.origin, zone.toward, infarcted.angle, state.manifest?.function.left_ventricle?.ed_phase ?? 0);
    if (infarcted.amount !== was || (starving && infarcted.angle < zone.angle)) invalidate();
    // Breathing eases in and out when switched, and holds with the heartbeat.
    const breath = breathing.current;
    const on = state.breathing && !REDUCED_MOTION ? 1 : 0;
    breath.amount = on > breath.amount ? Math.min(1, breath.amount + dt) : Math.max(0, breath.amount - dt);
    if (state.playing) breath.seconds += dt;
    breathed.value = breath.amount * breathAt(breath.seconds);
    model.setBreath(breathed.value);
    if (quivering.current > 0 || pressed.value > 0 || (breath.amount > 0 && state.playing)) invalidate();
    if (explode.current.value !== appliedExplode.current) {
      appliedExplode.current = explode.current.value;
      model.setExplode(explode.current.value);
    }
    model.updateCut(camera, controls?.target ?? ORIGIN, cut.current.value);
    if (moving) invalidate();
  });

  const onPointerMove = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    if (event.pointerType !== "mouse") return;
    const { mode, build, measuring } = useExplorer.getState();
    if (mode === "operate") return; // the operation's marked spots take the pointer
    if (measuring) {
      canvas.style.cursor = "crosshair";
      return;
    }
    let key = model.pick(event.intersections);
    // In the puzzle only the loose pieces can be picked up.
    const puzzle = mode === "build";
    if (puzzle && key && (build.time !== null || !build.pieces.includes(key) || build.placed.includes(key))) key = null;
    canvas.style.cursor = key && !puzzle ? "pointer" : "grab";
    hover(key);
  };
  const onPointerOut = () => {
    canvas.style.cursor = "grab";
    hover(null);
  };
  const onClick = (event: ThreeEvent<MouseEvent>) => {
    if (useExplorer.getState().mode === "operate") return; // through to the operation's marked spots behind
    event.stopPropagation();
    if (event.delta > 5) return; // a drag that turned the view, not a click
    const key = model.pick(event.intersections);
    if (useExplorer.getState().measuring) {
      // The ruler's end goes where the picked part was hit, not on a part cut away or see-through.
      const hit = key && event.intersections.find((candidate) => candidate.object.userData.key === key);
      if (hit) addRulerPoint(hit.point.toArray() as [number, number, number]);
      return;
    }
    pick(key);
  };

  return (
    <primitive object={model.root} visible={!scan3d} onPointerMove={onPointerMove} onPointerOut={onPointerOut} onClick={onClick} />
  );
}
