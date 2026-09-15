import type { Layer, MachineProfile, Point, ShapePath } from "./types";
import { clipPathToBed } from "./clipping";
const LIMIT = 100000;
/** Even-odd scan conversion: multiple closed subpaths form holes. Open paths cannot be filled. */
export function fillPaths(
  paths: ShapePath[],
  settings: Layer,
  machine: MachineProfile,
): ShapePath[] {
  const rings = paths.filter((p) => p.closed && p.points.length >= 3);
  if (!rings.length)
    throw new Error(
      "Fill and dot work require closed shapes. Use Line trace for open paths.",
    );
  if (paths.some((p) => !p.closed))
    throw new Error(
      "This object includes open paths. Separate them onto a Line trace layer before filling.",
    );
  const output: ShapePath[] = [];
  let work = 0;
  const orientations = settings.mode === "dots" ? 1 : settings.orientations;
  const spacing =
    settings.mode === "dots" ? settings.dotSpacing : settings.spacing;
  if (
    !(spacing >= 0.01) ||
    !Number.isFinite(spacing) ||
    !Number.isInteger(orientations) ||
    orientations < 1 ||
    orientations > 8
  )
    throw new Error("Invalid fill spacing or orientations.");
  if (
    settings.mode === "dots" &&
    (!(settings.dotLength >= 0.01) || settings.dotLength > spacing)
  )
    throw new Error("Dot length must be between 0.01 mm and dot spacing.");
  for (let orientation = 0; orientation < orientations; orientation++) {
    const a =
      ((settings.angle + (orientation * 180) / orientations) * Math.PI) / 180;
    const c = Math.cos(a),
      s = Math.sin(a);
    const to = (p: Point): Point => ({
      x: p.x * c + p.y * s,
      y: -p.x * s + p.y * c,
    });
    const from = (x: number, y: number): Point => ({
      x: x * c - y * s,
      y: x * s + y * c,
    });
    const bed = [
      { x: 0, y: 0 },
      { x: machine.width, y: 0 },
      { x: 0, y: machine.height },
      { x: machine.width, y: machine.height },
    ].map(to);
    const bedX0 = Math.min(...bed.map((p) => p.x)),
      bedX1 = Math.max(...bed.map((p) => p.x));
    type Edge = { low: number; high: number; x: number; slope: number };
    const edges: Edge[] = [];
    for (const ring of rings) {
      const points = ring.points.map(to);
      for (let i = 0; i < points.length; i++) {
        let p = points[i],
          q = points[(i + 1) % points.length];
        if (Math.abs(p.y - q.y) < 1e-10) continue;
        if (p.y > q.y) [p, q] = [q, p];
        edges.push({
          low: p.y,
          high: q.y,
          x: p.x,
          slope: (q.x - p.x) / (q.y - p.y),
        });
      }
    }
    if (!edges.length) continue;
    edges.sort((a, b) => a.low - b.low);
    const minY = Math.max(edges[0].low, Math.min(...bed.map((p) => p.y)));
    const maxY = Math.min(
      edges.reduce((v, e) => Math.max(v, e.high), -Infinity),
      Math.max(...bed.map((p) => p.y)),
    );
    const first = Math.ceil(minY / spacing - 0.5),
      last = Math.floor(maxY / spacing - 0.5);
    if (last - first > LIMIT)
      throw new Error("Fill is too dense. Increase spacing.");
    let active: Edge[] = [],
      cursor = 0;
    for (let row = first; row <= last; row++) {
      const y = (row + 0.5) * spacing;
      while (cursor < edges.length && edges[cursor].low <= y)
        active.push(edges[cursor++]);
      active = active.filter((e) => e.high > y);
      work += active.length;
      if (work > 5000000)
        throw new Error(
          "Fill is too complex. Simplify geometry or increase spacing.",
        );
      const xs = active
        .map((e) => e.x + (y - e.low) * e.slope)
        .sort((a, b) => a - b);
      const rowPaths: ShapePath[] = [];
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const left = Math.max(xs[i], bedX0),
          right = Math.min(xs[i + 1], bedX1);
        if (right - left < 0.001) continue;
        if (settings.mode === "dots") {
          const begin = Math.ceil(left / spacing - 0.5),
            end = Math.floor(right / spacing - 0.5);
          if (end - begin + output.length + rowPaths.length > LIMIT)
            throw new Error("Too many dots. Increase spacing.");
          for (let col = begin; col <= end; col++) {
            const x = (col + 0.5) * spacing;
            rowPaths.push({
              closed: false,
              points: [
                from(Math.max(left, x - settings.dotLength / 2), y),
                from(Math.min(right, x + settings.dotLength / 2), y),
              ],
            });
          }
        } else
          rowPaths.push({
            closed: false,
            points: [from(left, y), from(right, y)],
          });
      }
      if (Math.abs(row) % 2) {
        rowPaths.reverse();
        rowPaths.forEach((p) => p.points.reverse());
      }
      for (const path of rowPaths) {
        output.push(...clipPathToBed(path, machine.width, machine.height));
        if (output.length > LIMIT)
          throw new Error("Fill exceeds 100,000 strokes. Increase spacing.");
      }
    }
  }
  return output;
}
