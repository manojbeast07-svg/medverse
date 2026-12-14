// The front coronary artery (the left anterior descending artery, LAD), which the scan does not
// show: it runs down the heart's front in the groove over the wall between the two ventricles, the
// line on the surface as close to the left ventricle as to the right. Found once from the
// presentation's own meshes, and carried along with the surface as the heart beats.

const STEP_MM = 4; // between the points of the course, top to tip
const FRONT = 0.25; // a surface point faces forwards this much, at least, to be on the heart's front
const EVEN_MM = 3; // as close to one ventricle as to the other, give or take
const NEAR_MM = 18; // and this close to them, so not on the atria or vessels
const SAMPLE = 3; // every third ventricle point is plenty for distances

/** The smallest distance from (x, y, z) to the points `cloud` (xyz, flat), sampled. */
function nearest(x: number, y: number, z: number, cloud: Float32Array): number {
  let best = Infinity;
  for (let i = 0; i < cloud.length; i += 3 * SAMPLE) {
    const dx = cloud[i] - x;
    const dy = cloud[i + 1] - y;
    const dz = cloud[i + 2] - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/**
 * The LAD's course: indices of the heart surface's points `surface` (xyz in scene mm, flat), with
 * how far each faces forwards `forwards` (+y), from the top of the front wall to the heart's tip:
 * at each height the point most evenly between the ventricles (`left`, `right`: their points, flat).
 */
export function anteriorCourse(surface: Float32Array, forwards: Float32Array, left: Float32Array, right: Float32Array): number[] {
  const between: number[] = [];
  const uneven = new Map<number, number>(); // how much nearer one ventricle is than the other
  for (let i = 0; i < forwards.length; i += 1) {
    if (forwards[i] < FRONT) continue;
    const x = surface[3 * i];
    const y = surface[3 * i + 1];
    const z = surface[3 * i + 2];
    const l = nearest(x, y, z, left);
    const r = nearest(x, y, z, right);
    if (Math.abs(l - r) < EVEN_MM && Math.min(l, r) < NEAR_MM) {
      between.push(i);
      uneven.set(i, Math.abs(l - r));
    }
  }
  if (between.length < 2) return [];
  const heights = between.map((i) => surface[3 * i + 2]);
  const top = Math.max(...heights);
  const bottom = Math.min(...heights);
  const course: number[] = [];
  for (let level = top; level > bottom; level -= STEP_MM) {
    let best = -1;
    for (const i of between) {
      const z = surface[3 * i + 2];
      if (z <= level && z > level - STEP_MM && (best < 0 || uneven.get(i)! < uneven.get(best)!)) best = i;
    }
    if (best >= 0) course.push(best);
  }
  return course;
}

/** Points smoothed by averaging each with its neighbours, ends kept: the course without the mesh's steps. */
export function smoothed(points: number[][], passes = 2): number[][] {
  let out = points.map((point) => [...point]);
  for (let pass = 0; pass < passes; pass += 1) {
    out = out.map((point, i) =>
      i === 0 || i === out.length - 1 ? point : point.map((value, axis) => (out[i - 1][axis] + 2 * value + out[i + 1][axis]) / 4),
    );
  }
  return out;
}
