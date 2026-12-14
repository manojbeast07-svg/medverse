import { describe, expect, it } from "vitest";

import { anteriorCourse, smoothed } from "./coronary";

describe("the front coronary artery's course", () => {
  // A front wall (y = 10) between a left ventricle at x < 0 and a right one at x > 0, 60 mm tall.
  const wall: number[] = [];
  for (let z = -30; z <= 30; z += 2) for (let x = -20; x <= 20; x += 2) wall.push(x, 10, z);
  const ventricle = (side: number) => {
    const points: number[] = [];
    for (let z = -30; z <= 30; z += 3) for (let x = 4; x <= 20; x += 3) points.push(side * x, 0, z);
    return new Float32Array(points);
  };
  const surface = new Float32Array(wall);
  const forwards = new Float32Array(wall.length / 3).fill(1);

  it("runs down the line between the ventricles, top to bottom", () => {
    const course = anteriorCourse(surface, forwards, ventricle(-1), ventricle(1));
    expect(course.length).toBeGreaterThan(10);
    for (const i of course) expect(Math.abs(surface[3 * i])).toBeLessThanOrEqual(2);
    const heights = course.map((i) => surface[3 * i + 2]);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
  });

  it("is not found on a surface facing away", () => {
    expect(anteriorCourse(surface, new Float32Array(forwards.length), ventricle(-1), ventricle(1))).toEqual([]);
  });

  it("is smoothed without moving its ends", () => {
    const zigzag = [[0, 0, 0], [2, 0, 1], [0, 0, 2], [2, 0, 3], [0, 0, 4]];
    const smooth = smoothed(zigzag);
    expect(smooth[0]).toEqual([0, 0, 0]);
    expect(smooth[4]).toEqual([0, 0, 4]);
    expect(Math.abs(smooth[2][0] - 1)).toBeLessThan(Math.abs(zigzag[2][0] - 1));
  });
});
