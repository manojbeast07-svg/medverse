import * as THREE from "three";

// A tube around a curve, rewritten into the same geometry each frame: the vertices TubeGeometry
// makes, without a new geometry, new GPU buffers and the garbage of one every frame.

export interface TubeTurns {
  sin: number[];
  cos: number[];
}

/** The angles round the tube, once for a number of sides (TubeGeometry's, last side = first). */
export function tubeTurns(sides: number): TubeTurns {
  const angles = Array.from({ length: sides + 1 }, (_, side) => (side / sides) * Math.PI * 2);
  return { sin: angles.map(Math.sin), cos: angles.map((angle) => -Math.cos(angle)) };
}

/** A TubeGeometry to rewrite: its index and UVs stay; positions and normals come from writeTube. */
export function tubeGeometry(segments: number, sides: number, radius: number): THREE.TubeGeometry {
  const placeholder = new THREE.LineCurve3(new THREE.Vector3(), new THREE.Vector3(0, 0, 1));
  return new THREE.TubeGeometry(placeholder, segments, radius, sides, false);
}

const spot = new THREE.Vector3();

/** Lay the tube round `curve` into `geometry`, vertex for vertex as TubeGeometry would. */
export function writeTube(curve: THREE.Curve<THREE.Vector3>, geometry: THREE.BufferGeometry, segments: number, radius: number, turns: TubeTurns) {
  const sides = turns.sin.length - 1;
  const frames = curve.computeFrenetFrames(segments, false);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute;
  for (let ring = 0; ring <= segments; ring += 1) {
    curve.getPointAt(ring / segments, spot);
    const n = frames.normals[ring];
    const b = frames.binormals[ring];
    for (let side = 0; side <= sides; side += 1) {
      const sin = turns.sin[side];
      const cos = turns.cos[side];
      let x = cos * n.x + sin * b.x;
      let y = cos * n.y + sin * b.y;
      let z = cos * n.z + sin * b.z;
      const length = Math.hypot(x, y, z) || 1;
      x /= length;
      y /= length;
      z /= length;
      const i = ring * (sides + 1) + side;
      normal.setXYZ(i, x, y, z);
      position.setXYZ(i, spot.x + radius * x, spot.y + radius * y, spot.z + radius * z);
    }
  }
  position.needsUpdate = true;
  normal.needsUpdate = true;
  geometry.computeBoundingSphere();
}
