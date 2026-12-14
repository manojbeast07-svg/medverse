import * as THREE from "three";

import { CUT_PARTS, LAYER_OF_GROUP, oxygenOf, REALISTIC, SURFACE_KEY, type Layer, type Look, type TissueSpec } from "../data/content";
import type { Manifest, StructureInfo } from "../data/types";
import { measureAhead, objectBox } from "./bounds";
import { shade, type Tissue } from "./tissue";

const EXPLODE_MM = 55;
const SQUEEZE_RATE = 0.8; // of the scan's beat a second, as a heart condition comes on or goes
// A full breath in: the heart and vessels ride down with the diaphragm (mm); the lungs and ribs
// grow about their middles (fractions across, front to back and down the body), the lungs most
// downwards, as the diaphragm drops.
const BREATH = { drop: 6, lungs: [0.03, 0.045, 0.06], ribs: [0.02, 0.035, 0.01], lift: 2 };
const FOCUS_OPACITY = 0.07;
const X_RAY = { tissue: 0.4, bone: 0.85 }; // of a part's opacity left on the X-ray screen
// Surface detail in the realistic look; blood pools stay smooth and glossy.
const TISSUE: Record<string, Tissue> = {
  [SURFACE_KEY]: "heart",
  myocardium: "muscle",
  aorta: "vessel",
  pulmonary_artery: "vessel",
  inferior_vena_cava: "vessel",
};
const meshRaycast = THREE.Mesh.prototype.raycast;
// A heart attack starves the main pump's wall where the blocked artery runs: its front and tip
// (the left anterior descending artery's territory), in the outer surface, the muscle and the chamber.
const INFARCT_PARTS = new Set([SURFACE_KEY, "myocardium", "left_ventricle"]);

export interface Part {
  key: string;
  info: StructureInfo;
  layer: Layer;
  dynamic: boolean; // it moves through the beat
  // One per phase for a part re-meshed at each moment (older presentations), else one: a still
  // part, or a moving one whose meshes carry a morph target per moment.
  objects: THREE.Object3D[];
  morphs: THREE.Mesh[]; // meshes blended between moments
  meshes: THREE.Mesh[];
  materials: Record<Look, THREE.MeshPhysicalMaterial>;
  center: THREE.Vector3;
  size: THREE.Vector3;
  direction: THREE.Vector3 | null; // where "take apart" moves it
  anchor: THREE.Object3D; // its name label hangs here
  visible: boolean;
}

export interface ViewState {
  look: Look;
  layers: Layer[];
  focus: string[] | null;
}

export interface Highlight {
  selected: string | null;
  hovered: string | null;
  flash: { key: string; color: string; strength?: number } | null;
}

function makeMaterial(spec: TissueSpec, planes: THREE.Plane[]): THREE.MeshPhysicalMaterial {
  const opacity = spec.opacity ?? 1;
  const material = new THREE.MeshPhysicalMaterial({
    color: spec.color,
    roughness: spec.roughness ?? 0.5,
    metalness: 0,
    clearcoat: spec.clearcoat ?? 0,
    clearcoatRoughness: spec.clearcoatRoughness ?? 0.3,
    sheen: spec.sheen ?? 0,
    sheenColor: spec.sheenColor ?? 0x000000,
    sheenRoughness: spec.sheenRoughness ?? 0.5,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
    side: THREE.DoubleSide,
    clippingPlanes: planes,
    clipShadows: true,
  });
  material.userData.baseOpacity = opacity;
  return material;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** The segmented anatomy from the presentation's glTF, with the operations the viewer needs. */
export class AnatomyModel {
  readonly root: THREE.Group;
  readonly parts = new Map<string, Part>();
  readonly phases: number;
  readonly radius: number;
  // The patch a heart attack starves: a wedge of the main pump's wall out from its middle (scene mm),
  // towards its front and tip, at most `angle` radians either side.
  readonly infarctZone: { origin: THREE.Vector3; toward: THREE.Vector3; angle: number };
  readonly smooth: boolean; // its moving parts blend between moments, so the beat needs every frame drawn
  // "Look inside" removes what lies between the viewer and this plane.
  readonly cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 1e6);
  // The scan-to-model reveal keeps only what lies below this plane.
  readonly sweepPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6);
  private view: ViewState = { look: "real", layers: [], focus: null };
  private explode = 0;
  private moment = 0; // where in the beat, in phases; fractions blend neighbouring moments
  private building = false;
  private matte = false; // seen on the X-ray screen
  private breath = 0; // how far in a breath is, 0 out, 1 in
  // How far each moving part goes through the scan's beat (1, as scanned, for parts not here), now
  // and as asked for; a part squeezing weakly stays near its shape at the resting moment.
  private squeeze = new Map<string, number>();
  private squeezeTo = new Map<string, number>();
  private rest = 0;
  private readonly offsets = new Map<string, THREE.Vector3>(); // the puzzle's pieces, away from their places

  constructor(scene: THREE.Group, manifest: Manifest) {
    this.root = scene;
    this.phases = manifest.phases;
    const infos = new Map(manifest.structures.map((info) => [info.key, info]));
    for (const info of manifest.structures) {
      const teaching: TissueSpec = {
        color: new THREE.Color(...info.color).getHex(),
        roughness: 0.45,
        clearcoat: 0.3,
        clearcoatRoughness: 0.3,
        // The colored look leaves the outer surface off, so the colored chambers show.
        opacity: info.key === SURFACE_KEY ? 0 : info.opacity,
      };
      const planes = CUT_PARTS.has(info.key) ? [this.cutPlane, this.sweepPlane] : [this.sweepPlane];
      this.parts.set(info.key, {
        key: info.key,
        info,
        layer: LAYER_OF_GROUP[info.group] ?? "Heart",
        dynamic: false,
        objects: [],
        morphs: [],
        meshes: [],
        materials: {
          real: makeMaterial(REALISTIC[info.key] ?? teaching, planes),
          color: makeMaterial(teaching, planes),
        },
        center: new THREE.Vector3(),
        size: new THREE.Vector3(),
        direction: null,
        anchor: new THREE.Object3D(),
        visible: true,
      });
    }

    // A moving part is one node whose meshes have a morph target per moment, or, in older
    // presentations, one node per phase, "key@NN". Quantized meshes hang below the named nodes.
    scene.traverse((object) => {
      const [key, phase] = object.name.split("@");
      const part = infos.has(key) ? this.parts.get(key) : undefined;
      if (!part || object.parent?.userData.part) return;
      object.userData.part = key;
      object.userData.base = object.position.clone();
      part.dynamic = phase !== undefined;
      part.objects[part.dynamic ? Number(phase) : 0] = object;
      object.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        if ((child.morphTargetInfluences?.length ?? 0) > 1) {
          part.dynamic = true;
          part.morphs.push(child);
        }
        child.userData.key = key;
        child.receiveShadow = true;
        // Only what is on screen can be clicked, which also keeps picking fast.
        child.raycast = function (raycaster, intersects) {
          for (let node: THREE.Object3D | null = this; node; node = node.parent) if (!node.visible) return;
          meshRaycast.call(this, raycaster, intersects);
        };
        part.meshes.push(child);
      });
    });
    for (const [key, part] of this.parts) if (!part.objects.length) this.parts.delete(key);
    this.smooth = [...this.parts.values()].some((part) => part.morphs.length > 0);

    for (const part of this.parts.values()) {
      // Baked occlusion when the presentation has it; tissue detail needs the part as one mesh,
      // whose stored positions map to millimetres by its own (dequantization) matrix.
      const openness = part.meshes.every((mesh) => mesh.geometry.getAttribute("color") !== undefined);
      const single = part.meshes.length === 1 ? part.meshes[0] : null;
      single?.updateMatrix();
      const cut = CUT_PARTS.has(part.key); // the inside of a cut reads as cut tissue: darker
      const quiver = part.key === SURFACE_KEY; // in fibrillation (see tissue.ts)
      const infarct = INFARCT_PARTS.has(part.key); // in a heart attack
      shade(part.materials.real, { cut, openness, tissue: (single && TISSUE[part.key]) || null, quiver, infarct, rest: single?.matrix.clone() });
      shade(part.materials.color, { cut, openness, tissue: null, quiver, infarct, rest: single?.matrix.clone() });
    }

    const heart = new THREE.Box3();
    const heartAndVessels = new THREE.Box3();
    for (const part of this.parts.values()) {
      // Only solid parts cast shadows; translucent context should not darken what is seen through it.
      for (const mesh of part.meshes) mesh.castShadow = part.materials.real.userData.baseOpacity >= 1;
      const box = new THREE.Box3().setFromObject(part.objects[0]);
      part.center = box.getCenter(new THREE.Vector3());
      part.size = box.getSize(new THREE.Vector3());
      part.anchor.position.copy(part.center);
      if ((part.layer === "Heart" || part.layer === "Vessels") && part.key !== SURFACE_KEY) {
        part.direction = part.center.clone().normalize();
      }
      if (part.layer === "Heart") heart.expandByObject(part.objects[0]);
      if (part.layer === "Heart" || part.layer === "Vessels") heartAndVessels.expandByObject(part.objects[0]);
    }
    // Frame on the heart and the vessels near it: an aorta scanned far down into the abdomen
    // should not shrink the heart on screen.
    const reach = (box: THREE.Box3) => Math.max(box.min.length(), box.max.length());
    this.radius = Math.min(reach(heartAndVessels), 1.35 * reach(heart)) || 120;
    const ventricle = this.parts.get("left_ventricle");
    this.infarctZone = {
      origin: ventricle?.center.clone() ?? new THREE.Vector3(),
      toward: new THREE.Vector3(-0.2, 0.32, -0.22).normalize(), // front, left and down: the anterior wall and the tip
      angle: ventricle ? 0.72 : 0,
    };
  }

  private opacityOf(part: Part, view = this.view, explode = this.explode, building = this.building): number {
    let opacity: number = part.materials[view.look].userData.baseOpacity;
    if (part.key === SURFACE_KEY) opacity *= building ? 0 : 1 - smoothstep(0.05, 0.4, explode);
    if (view.focus && !view.focus.includes(part.key)) opacity = Math.min(opacity, FOCUS_OPACITY);
    // An X-ray passes through soft tissue, which leaves only a faint shadow; bone stops more of it.
    if (this.matte) opacity *= part.layer === "Bones" ? X_RAY.bone : X_RAY.tissue;
    return opacity;
  }

  /** Show the layers, look and focus asked for. */
  setView(view: ViewState): void {
    this.view = view;
    for (const part of this.parts.values()) {
      const material = part.materials[view.look];
      const opacity = this.opacityOf(part);
      if (material.transparent !== opacity < 1) {
        material.transparent = opacity < 1;
        material.needsUpdate = true;
      }
      material.opacity = opacity;
      material.depthWrite = opacity >= 1;
      part.visible = view.layers.includes(part.layer) && opacity > 0.01;
      for (const mesh of part.meshes) mesh.material = material;
    }
    this.setMoment(this.moment);
  }

  /** Show a moment of the beat, in phases; between two scanned moments, morphing parts blend them. */
  setMoment(moment: number): void {
    const count = this.phases;
    this.moment = ((moment % count) + count) % count;
    const index = Math.floor(this.moment);
    const blend = this.moment - index;
    for (const part of this.parts.values()) {
      part.objects.forEach((object, phase) => {
        object.visible = part.visible && (part.morphs.length > 0 || !part.dynamic || phase === index);
      });
      const squeeze = this.squeeze.get(part.key) ?? 1;
      for (const mesh of part.morphs) {
        const weights = mesh.morphTargetInfluences!;
        weights.fill(0);
        weights[index] += squeeze * (1 - blend);
        weights[(index + 1) % weights.length] += squeeze * blend;
        weights[this.rest % weights.length] += 1 - squeeze;
      }
    }
  }

  /**
   * Have each moving part squeeze `squeeze[key]` as far as scanned, from its shape at moment
   * `rest`, easing there by stepSqueeze unless `now`: a heart condition's beat (see CONDITIONS).
   */
  setSqueeze(squeeze: Partial<Record<string, number>>, rest: number, now = false): void {
    this.rest = Math.round(rest);
    this.squeezeTo = new Map(Object.entries(squeeze).filter((entry): entry is [string, number] => entry[1] !== undefined));
    if (now) {
      this.squeeze = new Map(this.squeezeTo);
      this.setMoment(this.moment);
    }
  }

  /** Ease the squeeze towards the one asked for by `dt` seconds; whether it changed. */
  stepSqueeze(dt: number): boolean {
    let changed = false;
    for (const key of new Set([...this.squeeze.keys(), ...this.squeezeTo.keys()])) {
      const now = this.squeeze.get(key) ?? 1;
      const to = this.squeezeTo.get(key) ?? 1;
      if (now === to) continue;
      const step = dt * SQUEEZE_RATE;
      const next = Math.abs(to - now) <= step ? to : now + Math.sign(to - now) * step;
      if (next === 1) this.squeeze.delete(key);
      else this.squeeze.set(key, next);
      changed = true;
    }
    if (changed) this.setMoment(this.moment);
    return changed;
  }

  /** The parts squeezing other than as scanned right now, and the moment they rest at. */
  get squeezeNow(): { squeeze: ReadonlyMap<string, number>; rest: number } {
    return { squeeze: this.squeeze, rest: this.rest };
  }

  /** Where in the beat the model is, in phases. */
  get momentNow(): number {
    return this.moment;
  }

  /** The node showing a part right now: its only one, or this moment's in an older presentation. */
  objectOf(part: Part): THREE.Object3D {
    return part.objects[part.dynamic && !part.morphs.length ? Math.floor(this.moment) : 0];
  }

  private place(part: Part): void {
    const offset = new THREE.Vector3();
    if (part.direction) offset.copy(part.direction).multiplyScalar(this.explode * EXPLODE_MM);
    const moved = this.offsets.get(part.key);
    if (moved) offset.add(moved);
    const grow = new THREE.Vector3(1, 1, 1);
    if (this.breath > 0) {
      if (part.layer === "Heart" || part.layer === "Vessels") offset.z -= BREATH.drop * this.breath;
      else if (part.key === "lungs") grow.addScaledVector(new THREE.Vector3(...BREATH.lungs), this.breath);
      else if (part.key === "ribs") {
        grow.addScaledVector(new THREE.Vector3(...BREATH.ribs), this.breath);
        offset.z += BREATH.lift * this.breath;
      }
    }
    // Grown about the part's middle: the node's origin moves in by as much as the part grows out.
    for (const object of part.objects) {
      if (!object) continue;
      object.scale.copy(grow);
      object.position.copy(object.userData.base).sub(part.center).multiply(grow).add(part.center).add(offset);
    }
    part.anchor.position.copy(part.center).add(offset);
  }

  /**
   * Color the parts that carry blood by how much oxygen it has (see OXYGEN_COLORS), in the colored
   * look; null puts their teaching colors back.
   */
  setOxygen(colors: { rich: number; poor: number } | null): void {
    for (const part of this.parts.values()) {
      const oxygen = oxygenOf(part.key);
      if (!oxygen) continue;
      const material = part.materials.color;
      material.userData.teaching ??= material.color.getHex();
      material.color.setHex(colors ? colors[oxygen] : material.userData.teaching);
    }
  }

  /**
   * As an X-ray sees tissue: matte, with no gloss, wet coat or sheen (whose highlights the X-ray
   * view's inverted grey would show as dark blots), and soft tissue faint; or as made again.
   */
  setMatte(matte: boolean): void {
    this.matte = matte;
    for (const part of this.parts.values()) {
      for (const material of Object.values(part.materials)) {
        const made = (material.userData.made ??= {
          specularIntensity: material.specularIntensity,
          clearcoat: material.clearcoat,
          sheen: material.sheen,
          envMapIntensity: material.envMapIntensity,
        });
        material.specularIntensity = matte ? 0 : made.specularIntensity;
        material.clearcoat = matte ? 0 : made.clearcoat;
        material.sheen = matte ? 0 : made.sheen;
        material.envMapIntensity = matte ? 0.4 : made.envMapIntensity;
      }
    }
    this.setView(this.view);
  }

  /** Breathe: `amount` of the way in (0 out, 1 in). An illustration: the scan held its breath. */
  setBreath(amount: number): void {
    if (amount === this.breath) return;
    this.breath = amount;
    for (const part of this.parts.values()) this.place(part);
  }

  /** Pull the heart's parts apart; 0 is whole, 1 fully apart. */
  setExplode(amount: number): void {
    const surfaceWas = this.explode;
    this.explode = amount;
    for (const part of this.parts.values()) this.place(part);
    if (surfaceWas !== amount) this.setView(this.view); // the outer surface fades as the parts separate
  }

  /** The pieces of the "rebuild the heart" puzzle: the heart's parts and the vessels at it. */
  buildable(): string[] {
    return [...this.parts.values()].filter((part) => part.direction).map((part) => part.key);
  }

  /** Move a puzzle piece away from its place, in scene millimetres; zero puts it back. */
  setOffset(key: string, offset: THREE.Vector3): void {
    const part = this.parts.get(key);
    if (!part) return;
    const moved = this.offsets.get(key);
    if (moved) moved.copy(offset);
    else this.offsets.set(key, offset.clone());
    this.place(part);
  }

  /** While the heart is in pieces, its outer surface is hidden so the pieces' places show. */
  setBuilding(on: boolean): void {
    if (this.building === on) return;
    this.building = on;
    this.setView(this.view);
  }

  highlight({ selected, hovered, flash }: Highlight): void {
    for (const part of this.parts.values()) {
      for (const material of Object.values(part.materials)) {
        let glow = part.key === selected ? 0.3 : part.key === hovered ? 0.16 : 0;
        let color: THREE.Color = material.color;
        if (flash?.key === part.key) {
          glow = flash.strength ?? 0.7;
          color = new THREE.Color(flash.color);
        }
        material.emissive.copy(color).multiplyScalar(glow);
      }
    }
  }

  /** Aim the "Look inside" cut at the viewer: depth 0 is no cut, 1 cuts past the centre. */
  updateCut(camera: THREE.Camera, target: THREE.Vector3, depth: number): void {
    if (depth <= 0.005) {
      this.cutPlane.constant = 1e6;
      return;
    }
    const toCamera = camera.position.clone().sub(target).normalize();
    this.cutPlane.normal.copy(toCamera).negate();
    this.cutPlane.constant = this.radius * (1 - 1.15 * depth) + toCamera.dot(target);
  }

  /** The part a pointer is on: through translucent context (lungs, ribs, faded parts) to what is behind. */
  pick(intersections: THREE.Intersection[]): string | null {
    const hits = intersections.filter((hit) => {
      const material = (hit.object as THREE.Mesh).material as THREE.Material;
      return hit.object.userData.key && !material.clippingPlanes?.some((plane) => plane.distanceToPoint(hit.point) < 0);
    });
    const solid = hits.find((hit) => ((hit.object as THREE.Mesh).material as THREE.Material).opacity >= 0.5);
    return (solid ?? hits[0])?.object.userData.key ?? null;
  }

  /** The part's current bounding sphere, for framing the camera on it. */
  sphereOf(key: string): THREE.Sphere | null {
    return this.boxOf([key])?.getBoundingSphere(new THREE.Sphere()) ?? null;
  }

  /** The parts' current bounding box, for framing the camera on them; null if none is here. */
  boxOf(keys: string[]): THREE.Box3 | null {
    const box = new THREE.Box3();
    for (const key of keys) {
      const part = this.parts.get(key);
      if (part) objectBox(this.objectOf(part), box);
    }
    return box.isEmpty() ? null : box;
  }

  /**
   * Measure the moving parts' boxes for each scanned moment while the browser is idle, a little at a
   * time, so that framing a part or starting an operation never waits for it. Returns a stop.
   */
  measureWhenIdle(): () => void {
    const meshes = [...this.parts.values()].flatMap((part) => part.morphs);
    let stopped = false;
    let handle = 0;
    const idle = (globalThis as { requestIdleCallback?: (run: (deadline: IdleDeadline) => void) => number }).requestIdleCallback;
    const step = (deadline?: IdleDeadline) => {
      while (!stopped && meshes.length && (!deadline || deadline.timeRemaining() > 4)) {
        if (!measureAhead(meshes[0])) meshes.shift();
      }
      if (!stopped && meshes.length) handle = idle ? idle(step) : window.setTimeout(step, 50);
    };
    if (meshes.length && typeof window !== "undefined") handle = idle ? idle(step) : window.setTimeout(step, 50);
    return () => {
      stopped = true;
      (globalThis as { cancelIdleCallback?: (handle: number) => void }).cancelIdleCallback?.(handle);
      if (typeof window !== "undefined") window.clearTimeout(handle);
    };
  }

  /** Free the GPU memory of the model's geometry and materials. */
  dispose(): void {
    for (const part of this.parts.values()) {
      for (const mesh of part.meshes) mesh.geometry.dispose();
      for (const material of Object.values(part.materials)) material.dispose();
    }
  }

  /**
   * Whether a part's name can show in a view: its layer is on and it is not faded away. Takes
   * the view from the caller, so the answer does not depend on when the model was last updated.
   */
  labelVisible(key: string, view: ViewState, explode: number, building: boolean): boolean {
    const part = this.parts.get(key);
    return Boolean(part && view.layers.includes(part.layer) && this.opacityOf(part, view, explode, building) > 0.05);
  }
}
