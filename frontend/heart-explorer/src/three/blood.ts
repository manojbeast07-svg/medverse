import * as THREE from "three";

import type { AnatomyModel } from "./anatomy";

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * The loop blood takes, through the parts where they are now (so it follows "Take apart"):
 * up from the body through the inferior vena cava, the right atrium and ventricle and the
 * pulmonary artery to the lungs (the half-way point), then back through the left atrium and
 * ventricle and out of the aorta to the body.
 */
export function bloodRoute(model: AnatomyModel): THREE.CatmullRomCurve3 | null {
  const at = (key: string) => model.parts.get(key)?.anchor.position.clone();
  const [ra, rv, pa, la, lv, aorta] = ["right_atrium", "right_ventricle", "pulmonary_artery", "left_atrium", "left_ventricle", "aorta"].map(at);
  if (!ra || !rv || !pa || !la || !lv || !aorta) return null;
  const r = model.radius;
  const lungs = model.parts.get("lungs");
  // The patient's left lung, out from the pulmonary artery (RAS: left is -x).
  const lung = lungs
    ? lungs.anchor.position.clone().add(new THREE.Vector3(-0.3 * lungs.size.x, 0, 0.15 * r))
    : pa.clone().add(new THREE.Vector3(-0.8 * r, 0, 0.3 * r));
  const arch = aorta.clone().add(new THREE.Vector3(0, 0, 0.4 * (model.parts.get("aorta")?.size.z ?? r)));
  const body = new THREE.Vector3(0, -0.1 * r, -1.6 * r);
  const ivc = at("inferior_vena_cava") ?? ra.clone().add(new THREE.Vector3(0, 0, -0.6 * r));
  return new THREE.CatmullRomCurve3([body, ivc, ra, rv, pa, lung, la, lv, arch, aorta], true, "centripetal");
}

/** 0 where blood is oxygen-poor (from the body to the lungs), 1 where it is oxygen-rich. */
export function oxygenAt(t: number): number {
  return smoothstep(0.47, 0.53, t) - smoothstep(0.95, 1, t);
}

const RESTING_FLOW = 0.3; // of the average speed, while the ventricles fill

/**
 * How fast blood moves at a point of the beat (0 at the fullest moment, when the squeeze starts),
 * against its average over the beat: it surges while the ventricles squeeze, the first `systole`
 * of the beat, and slows to a drift while they fill.
 */
export function surge(fraction: number, systole: number): number {
  if (fraction >= systole) return RESTING_FLOW;
  return RESTING_FLOW + ((1 - RESTING_FLOW) * Math.PI) / (2 * systole) * Math.sin((Math.PI * fraction) / systole);
}

/**
 * A red blood cell, of radius 1: a disc dimpled on both faces (the biconcave shape of Evans and
 * Fung), thickest near its rim. Its axis is Y.
 */
export function redCell(segments = 28): THREE.LatheGeometry {
  const half = (r: number) => 0.5 * Math.sqrt(Math.max(0, 1 - r * r)) * (0.207 + 2.003 * r * r - 1.123 * r ** 4);
  const profile: THREE.Vector2[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i += 1) {
    const r = Math.sin(((i / steps) * Math.PI) / 2); // closer together towards the rim, where it curves most
    profile.push(new THREE.Vector2(r, half(r)));
  }
  for (let i = steps - 1; i >= 0; i -= 1) {
    const r = Math.sin(((i / steps) * Math.PI) / 2);
    profile.push(new THREE.Vector2(r, -half(r)));
  }
  const geometry = new THREE.LatheGeometry(profile, segments);
  geometry.computeVertexNormals();
  return geometry;
}

/** Which stretch of the route, between two of its `count` points, a point `t` (0..1 around it) is on. */
export const stretchAt = (t: number, count: number): number => Math.floor((((t % 1) + 1) % 1) * count) % count;
