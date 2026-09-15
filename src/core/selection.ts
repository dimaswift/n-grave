import { boundsOfPoints, worldPaths } from "./geometry";
import type { Shape, Point } from "./types";
export function selectionCorners(shapes: Shape[]) {
  const b = boundsOfPoints(
    shapes.flatMap((s) => worldPaths(s).flatMap((p) => p.points)),
  );
  return [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
  ];
}
export function scaleSelection(
  shapes: Shape[],
  factor: number,
  anchor?: Point,
): Shape[] {
  if (!Number.isFinite(factor) || factor <= 0)
    throw new Error("Scale must be positive.");
  const corners = selectionCorners(shapes);
  const a = anchor ?? {
    x: (corners[0].x + corners[2].x) / 2,
    y: (corners[0].y + corners[2].y) / 2,
  };
  return shapes.map((s) => ({
    ...s,
    x: a.x + (s.x - a.x) * factor,
    y: a.y + (s.y - a.y) * factor,
    scaleX: s.scaleX * factor,
    scaleY: s.scaleY * factor,
  }));
}
export function guideAnchors(guide: Shape): Point[] {
  const points = worldPaths(guide)[0].points.slice(0, 4);
  return [
    ...points,
    {
      x: points.reduce((n, p) => n + p.x, 0) / points.length,
      y: points.reduce((n, p) => n + p.y, 0) / points.length,
    },
  ];
}
export function snapSelection(
  shapes: Shape[],
  guides: Shape[],
  delta: Point,
  tolerance: number,
) {
  const corners = selectionCorners(shapes);
  const anchors = [
    ...corners,
    {
      x: (corners[0].x + corners[2].x) / 2,
      y: (corners[0].y + corners[2].y) / 2,
    },
  ];
  let best = tolerance,
    result = { ...delta },
    target: Point | null = null;
  for (const g of guides.filter(
    (g) => g.visible && !shapes.some((s) => s.id === g.id),
  ))
    for (const to of guideAnchors(g))
      for (const p of anchors) {
        const dx = to.x - p.x - delta.x,
          dy = to.y - p.y - delta.y,
          d = Math.hypot(dx, dy);
        if (d < best) {
          best = d;
          result = { x: delta.x + dx, y: delta.y + dy };
          target = to;
        }
      }
  return { delta: result, target };
}
export function fitSelectionToGuide(shapes: Shape[], guide: Shape): Shape[] {
  if (!shapes.length) return shapes;
  const angle = (guide.rotation * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const project = (p: Point) => ({
    x: p.x * c + p.y * s,
    y: -p.x * s + p.y * c,
  });
  const b = boundsOfPoints(
    shapes.flatMap((s) => worldPaths(s).flatMap((p) => p.points)).map(project),
  );
  const g = boundsOfPoints(
    worldPaths(guide)
      .flatMap((p) => p.points)
      .map(project),
  );
  const factor = Math.min(
    b.width > 1e-9 ? g.width / b.width : Infinity,
    b.height > 1e-9 ? g.height / b.height : Infinity,
  );
  if (!Number.isFinite(factor) || factor <= 0)
    throw new Error("The selection or guide has no area.");
  const center = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const dest = { x: (g.minX + g.maxX) / 2, y: (g.minY + g.maxY) / 2 };
  const anchor = {
    x: center.x * c - center.y * s,
    y: center.x * s + center.y * c,
  };
  const dx = (dest.x - center.x) * c - (dest.y - center.y) * s,
    dy = (dest.x - center.x) * s + (dest.y - center.y) * c;
  return scaleSelection(shapes, factor, anchor).map((s) => ({
    ...s,
    x: s.x + dx,
    y: s.y + dy,
  }));
}
