import * as THREE from "three";

// The "rebuild the heart" puzzle: where its pieces wait, and when one counts as in place.

/** How near its place a piece must be let go to snap in, as a share of the heart's radius. */
export const SNAP = 0.22;

/** The part of the scene in view at the heart's depth: screen directions and half sizes in mm. */
export interface BuildFrame {
  right: THREE.Vector3;
  up: THREE.Vector3;
  halfWidth: number;
  halfHeight: number;
}

/**
 * How far the camera steps back from its puzzle view on a screen of this aspect: on portrait
 * screens until the heart fits across, as for every view, and on screens narrower than 3:2
 * until the pieces have room beside it.
 */
export function buildFit(aspect: number): number {
  return Math.max(1, (aspect < 1 ? 0.95 : 1.5) / aspect);
}

/** What a camera at `view` (a position in heart radii, as in the camera's views, Z up) sees around the heart. */
export function buildFrame(view: [number, number, number], radius: number, fovDegrees: number, aspect: number): BuildFrame {
  const back = new THREE.Vector3(...view).normalize();
  const right = new THREE.Vector3().crossVectors(back.clone().negate(), new THREE.Vector3(0, 0, 1)).normalize();
  const up = new THREE.Vector3().crossVectors(back, right);
  const distance = new THREE.Vector3(...view).length() * radius * buildFit(aspect);
  const halfHeight = distance * Math.tan(THREE.MathUtils.degToRad(fovDegrees / 2));
  return { right, up, halfWidth: halfHeight * aspect, halfHeight };
}

/** Screen pixels the top bar takes: the puzzle keeps the heart and its pieces below it. */
export const TOP_SPACE = 76;

/**
 * The frame cut down to the band of screen between the top bar and the `bottom` pixels the
 * puzzle's card takes; the camera centres the heart in that band.
 */
export function freeFrame(frame: BuildFrame, height: number, bottom: number): BuildFrame {
  return { ...frame, halfHeight: frame.halfHeight * Math.max(0.3, (height - TOP_SPACE - bottom) / height) };
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A puzzle piece: its centre in the whole heart, and the size of its box, in scene millimetres. */
export interface Piece {
  home: THREE.Vector3;
  size?: THREE.Vector3;
}

/**
 * Where the pieces wait at the start of a round: in a loose grid either side of the heart, or
 * above and below it on a tall screen, each piece on the side away from where it belongs. A
 * piece too tall for a cell, such as a long aorta, gets a column of its own at the height it
 * has in the heart. Takes the free part of the view and how far from the heart's centre the
 * pieces must stay clear; returns each piece's offset from its place, across the view, so a
 * piece keeps its depth.
 */
export function scatterOffsets(
  pieces: Map<string, Piece>,
  frame: BuildFrame,
  clear: number,
  random: () => number = Math.random,
): Map<string, THREE.Vector3> {
  const wide = frame.halfWidth >= frame.halfHeight;
  const across = wide ? frame.right : frame.up;
  const along = wide ? frame.up : frame.right;
  const inner = Math.min(clear, 0.5 * (wide ? frame.halfWidth : frame.halfHeight));
  const depth = 0.96 * (wide ? frame.halfWidth : frame.halfHeight) - inner;
  const span = 2 * 0.94 * (wide ? frame.halfHeight : frame.halfWidth);
  const reach = (size?: THREE.Vector3) => (size ? Math.abs(along.x) * size.x + Math.abs(along.y) * size.y + Math.abs(along.z) * size.z : 0);
  const home = (key: string) => pieces.get(key)!.home;
  const keys = [...pieces.keys()].sort((a, b) => home(a).dot(across) - home(b).dot(across));
  const half = Math.ceil(keys.length / 2);
  const offsets = new Map<string, THREE.Vector3>();
  const place = (key: string, side: number, a: number, b: number) => {
    const spot = across.clone().multiplyScalar(side * a).addScaledVector(along, b);
    const homeAcrossView = across.clone().multiplyScalar(home(key).dot(across)).addScaledVector(along, home(key).dot(along));
    offsets.set(key, spot.sub(homeAcrossView));
  };
  // The pieces from the low side of the heart wait on the high side, and the other way round.
  [
    { side: 1, group: keys.slice(0, half) },
    { side: -1, group: keys.slice(half) },
  ].forEach(({ side, group }) => {
    const tall = group.filter((key) => reach(pieces.get(key)!.size) > 0.6 * span);
    const rest = shuffled(group.filter((key) => !tall.includes(key)), random);
    const grid = Math.max(1, Math.round(Math.sqrt((rest.length * depth) / span)) - tall.length);
    const columns = grid + tall.length;
    const width = depth / columns;
    const rows = Math.ceil(rest.length / grid);
    const jitter = () => (random() - 0.5) * 0.24; // a loose grid looks scattered, not stacked
    rest.forEach((key, i) => {
      place(key, side, inner + ((i % grid) + 0.5 + jitter()) * width, span / 2 - (Math.floor(i / grid) + 0.5 + jitter()) * (span / rows));
    });
    tall.forEach((key, i) => {
      const height = Math.max(-span / 2, Math.min(span / 2, home(key).dot(along)));
      place(key, side, inner + (grid + i + 0.5) * width, height);
    });
  });
  return offsets;
}

/** How far a piece is from its place as seen along the view direction (a unit vector): depth does not count. */
export function apart(offset: THREE.Vector3, view: THREE.Vector3): number {
  return offset.clone().addScaledVector(view, -offset.dot(view)).length();
}
