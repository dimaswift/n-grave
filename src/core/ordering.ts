import { boundsOfPoints } from "./geometry";
import type { Point, ShapePath } from "./types";

export interface OrderedPath {
  /** Index of the path in the input. */
  index: number;
  /** The path, rotated (closed) or reversed (open) to start nearest the head. */
  path: ShapePath;
}

const entry = (path: ShapePath) => path.points[0];
const exit = (path: ShapePath) =>
  path.closed ? path.points[0] : path.points[path.points.length - 1];
const area = (points: Point[]) => {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++)
    sum += (points[j].x - points[i].x) * (points[j].y + points[i].y);
  return Math.abs(sum / 2);
};
const inside = (p: Point, polygon: Point[]) => {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      result = !result;
  }
  return result;
};

/**
 * Greedy nearest-neighbour ordering for laser-off travel. From `start`, it
 * repeatedly cuts the path whose nearest entry point is closest: any vertex of
 * a closed path (the loop is rotated to begin there), or either end of an open
 * path (reversed when its far end is nearer).
 *
 * Inner shapes go first: a closed path is cut only after every path that
 * starts inside it, so a cut-out part cannot shift or drop before its holes
 * and details are done.
 *
 * Paths are bucketed in a uniform grid by bounding box, and each step searches
 * rings of cells outward from the head until no closer cell remains, so the
 * cost grows roughly linearly with the number of paths.
 */
export function orderPaths(paths: ShapePath[], start: Point): OrderedPath[] {
  const n = paths.length;
  if (!n) return [];
  const boxes = paths.map((path) => boundsOfPoints(path.points));
  const all = boundsOfPoints(
    boxes.flatMap((b) => [
      { x: b.minX, y: b.minY },
      { x: b.maxX, y: b.maxY },
    ]),
  );
  const size =
    Math.max(
      Math.sqrt((all.width * all.height) / n),
      all.width / 1024,
      all.height / 1024,
    ) || 1;
  const columns = Math.max(1, Math.ceil(all.width / size)),
    rows = Math.max(1, Math.ceil(all.height / size));
  const column = (x: number) =>
    Math.min(columns - 1, Math.max(0, Math.floor((x - all.minX) / size)));
  const row = (y: number) =>
    Math.min(rows - 1, Math.max(0, Math.floor((y - all.minY) / size)));
  const cells: number[][] = Array.from({ length: columns * rows }, () => []);
  boxes.forEach((b, i) => {
    for (let r = row(b.minY); r <= row(b.maxY); r++)
      for (let c = column(b.minX); c <= column(b.maxX); c++)
        cells[r * columns + c].push(i);
  });
  // containers[i]: closed paths enclosing path i; waiting[j]: paths inside j
  // not yet cut. Requiring a strictly larger area keeps this acyclic, even
  // for duplicate outlines.
  const areas = paths.map((path) => (path.closed ? area(path.points) : 0));
  const containers: number[][] = paths.map(() => []);
  const waiting = new Uint32Array(n);
  paths.forEach((path, i) => {
    const p = path.points[0],
      box = boxes[i];
    for (const j of cells[row(p.y) * columns + column(p.x)]) {
      const outer = boxes[j];
      if (
        j !== i &&
        paths[j].closed &&
        areas[j] > areas[i] &&
        outer.minX <= box.minX &&
        outer.minY <= box.minY &&
        outer.maxX >= box.maxX &&
        outer.maxY >= box.maxY &&
        inside(p, paths[j].points)
      ) {
        containers[i].push(j);
        waiting[j]++;
      }
    }
  });
  const used = new Uint8Array(n);
  const seen = new Uint32Array(n);
  const result: OrderedPath[] = [];
  let here = start;
  for (let step = 1; step <= n; step++) {
    let best = -1,
      bestVertex = 0,
      bestDistance = Infinity;
    const consider = (i: number) => {
      if (used[i] || waiting[i] || seen[i] === step) return;
      seen[i] = step;
      const box = boxes[i];
      const dx = Math.max(box.minX - here.x, 0, here.x - box.maxX),
        dy = Math.max(box.minY - here.y, 0, here.y - box.maxY);
      if (dx * dx + dy * dy >= bestDistance) return;
      const points = paths[i].points;
      const last = points.length - 1;
      for (let j = 0; j <= last; j += paths[i].closed ? 1 : Math.max(1, last)) {
        const d = (points[j].x - here.x) ** 2 + (points[j].y - here.y) ** 2;
        if (d < bestDistance) {
          bestDistance = d;
          best = i;
          bestVertex = j;
        }
      }
    };
    const c0 = column(here.x),
      r0 = row(here.y);
    const cellDistance = (c: number, r: number) => {
      const x0 = all.minX + c * size,
        y0 = all.minY + r * size;
      const dx = Math.max(x0 - here.x, 0, here.x - x0 - size),
        dy = Math.max(y0 - here.y, 0, here.y - y0 - size);
      return dx * dx + dy * dy;
    };
    const maxRing = Math.max(c0, columns - 1 - c0, r0, rows - 1 - r0);
    for (let ring = 0; ring <= maxRing; ring++) {
      let nearest = Infinity;
      for (let r = r0 - ring; r <= r0 + ring; r++) {
        if (r < 0 || r >= rows) continue;
        const edge = r === r0 - ring || r === r0 + ring;
        for (
          let c = c0 - ring;
          c <= c0 + ring;
          c += edge || ring === 0 ? 1 : 2 * ring
        ) {
          if (c < 0 || c >= columns) continue;
          const d = cellDistance(c, r);
          nearest = Math.min(nearest, d);
          if (d < bestDistance)
            for (const i of cells[r * columns + c]) consider(i);
        }
      }
      // Rings only get farther; stop once none of this ring could do better.
      if (best >= 0 && nearest >= bestDistance) break;
    }
    used[best] = 1;
    for (const j of containers[best]) waiting[j]--;
    const source = paths[best];
    const path =
      bestVertex === 0
        ? source
        : source.closed
          ? {
              ...source,
              points: [
                ...source.points.slice(bestVertex),
                ...source.points.slice(0, bestVertex),
              ],
            }
          : { ...source, points: [...source.points].reverse() };
    result.push({ index: best, path });
    here = exit(path);
  }
  return result;
}

/** Total laser-off distance to visit `paths` in the given order from `start`. */
export function travelDistance(paths: ShapePath[], start: Point): number {
  let here = start,
    total = 0;
  for (const path of paths) {
    total += Math.hypot(entry(path).x - here.x, entry(path).y - here.y);
    here = exit(path);
  }
  return total;
}
