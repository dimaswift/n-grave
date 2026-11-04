import type { Point, ShapePath } from "./types";

const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-8;
/** Clip individual laser-on segments, without adding cuts along the bed boundary. */
export function clipPathToBed(
  path: ShapePath,
  width: number,
  height: number,
): ShapePath[] {
  const inside = (p: Point) =>
    p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height;
  if (path.points.every(inside)) return [path];
  const result: ShapePath[] = [];
  let points: Point[] = [];
  const finish = () => {
    if (points.length > 1) result.push({ ...path, points, closed: false });
    points = [];
  };
  const count = path.points.length - (path.closed ? 0 : 1);
  for (let i = 0; i < count; i++) {
    const a = path.points[i],
      b = path.points[(i + 1) % path.points.length];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    let low = 0,
      high = 1,
      accepted = true;
    for (const [p, q] of [
      [-dx, a.x],
      [dx, width - a.x],
      [-dy, a.y],
      [dy, height - a.y],
    ]) {
      if (p === 0) {
        if (q < 0) accepted = false;
        continue;
      }
      const t = q / p;
      if (p < 0) low = Math.max(low, t);
      else high = Math.min(high, t);
    }
    if (!accepted || low >= high) {
      finish();
      continue;
    }
    const clamp = (t: number): Point => ({
      x: Math.max(0, Math.min(width, a.x + dx * t)),
      y: Math.max(0, Math.min(height, a.y + dy * t)),
    });
    const start = clamp(low),
      end = clamp(high);
    if (same(start, end)) {
      finish();
      continue;
    }
    if (points.length && !same(points.at(-1)!, start)) finish();
    if (!points.length) points.push(start);
    points.push(end);
    if (high < 1) finish();
  }
  finish();
  return result;
}
