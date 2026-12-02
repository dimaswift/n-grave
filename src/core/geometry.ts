import type {
  Bounds,
  Point,
  Shape,
  ShapeKind,
  ShapePath,
  ShapeParameters,
} from "./types";

export const DEFAULT_SHAPE_SETTINGS = {
  visible: true,
  power: 20,
  speed: 1200,
  passes: 1,
};
let sequence = 0;
export function shapeId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `shape-${Date.now()}-${++sequence}`
  );
}
export function createPathShape(
  paths: ShapePath[],
  name = "Custom path",
  kind: ShapeKind = "procedural",
): Shape {
  return {
    id: shapeId(),
    name,
    kind,
    paths,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    ...DEFAULT_SHAPE_SETTINGS,
  };
}

function positive(
  value: number | undefined,
  fallback: number,
  name: string,
): number {
  const result = value ?? fallback;
  if (!Number.isFinite(result) || result <= 0 || result > 100000)
    throw new Error(`${name} must be a positive, finite number below 100,000.`);
  return result;
}
export function ellipsePoints(rx: number, ry: number, count = 128): Point[] {
  return Array.from({ length: count }, (_, i) => ({
    x: Math.cos((i * Math.PI * 2) / count) * rx,
    y: Math.sin((i * Math.PI * 2) / count) * ry,
  }));
}
export function spiralPoints(radius: number, turns: number): Point[] {
  const count = Math.min(20000, Math.max(64, Math.ceil(turns * 160)));
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count,
      angle = t * turns * Math.PI * 2;
    return { x: Math.cos(angle) * radius * t, y: Math.sin(angle) * radius * t };
  });
}
/** Decorative tooth outline, not a mechanical involute gear specification. */
export function gearPoints(
  radius: number,
  teeth: number,
  toothDepth = radius * 0.21,
): Point[] {
  return Array.from({ length: teeth * 4 }, (_, i) => {
    const angle = (i * Math.PI * 2) / (teeth * 4),
      r = i % 4 === 1 || i % 4 === 2 ? radius : radius - toothDepth;
    return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
  });
}
export function createShape(
  kind: ShapeKind,
  options: ShapeParameters = {},
): Shape {
  const width = positive(options.width, 40, "Width"),
    height = positive(options.height, 30, "Height");
  const radius = positive(options.radius, 30, "Radius");
  let points: Point[],
    closed = true;
  switch (kind) {
    case "guide":
    case "rectangle":
      points = [
        { x: -width / 2, y: -height / 2 },
        { x: width / 2, y: -height / 2 },
        { x: width / 2, y: height / 2 },
        { x: -width / 2, y: height / 2 },
      ];
      break;
    case "ellipse":
      points = ellipsePoints(width / 2, height / 2);
      break;
    case "line":
      points = [
        { x: -width / 2, y: -height / 2 },
        { x: width / 2, y: height / 2 },
      ];
      closed = false;
      break;
    case "polygon":
      points = ellipsePoints(radius, radius, 6);
      break;
    case "spiral": {
      const turns = positive(options.turns, 4, "Turns");
      if (turns > 100) throw new Error("Spirals support at most 100 turns.");
      points = spiralPoints(radius, turns);
      closed = false;
      break;
    }
    case "gear": {
      const teeth = positive(options.teeth, 16, "Teeth");
      if (!Number.isInteger(teeth) || teeth < 3 || teeth > 500)
        throw new Error("Teeth must be a whole number from 3 to 500.");
      const depth = positive(options.toothDepth, radius * 0.21, "Tooth depth");
      if (depth >= radius)
        throw new Error("Tooth depth must be smaller than the radius.");
      const hole = options.holeDiameter ?? 0;
      if (!Number.isFinite(hole) || hole < 0 || hole >= 2 * (radius - depth))
        throw new Error("Center hole must fit inside the gear root diameter.");
      points = gearPoints(radius, teeth, depth);
      break;
    }
    default:
      points = [];
  }
  const shape = createPathShape(
    points.length ? [{ points, closed }] : [],
    kind === "svg"
      ? "Imported SVG"
      : kind.charAt(0).toUpperCase() + kind.slice(1),
    kind,
  );
  const parameters: ShapeParameters | undefined =
    kind === "rectangle" || kind === "ellipse" || kind === "guide"
      ? { width, height }
      : kind === "gear"
        ? {
            radius,
            teeth: options.teeth ?? 16,
            toothDepth: options.toothDepth ?? radius * 0.21,
            holeDiameter: options.holeDiameter ?? 0,
          }
        : kind === "spiral"
          ? { radius, turns: options.turns ?? 4 }
          : undefined;
  if (kind === "gear" && options.holeDiameter)
    shape.paths.push({
      points: ellipsePoints(options.holeDiameter / 2, options.holeDiameter / 2),
      closed: true,
    });
  return { ...shape, x: 150, y: 100, parameters };
}
export function worldPaths(shape: Shape): ShapePath[] {
  const angle = (shape.rotation * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  return shape.paths.map((path) => ({
    ...path,
    points: path.points.map((p) => ({
      x: shape.x + p.x * shape.scaleX * c - p.y * shape.scaleY * s,
      y: shape.y + p.x * shape.scaleX * s + p.y * shape.scaleY * c,
    })),
  }));
}
export function boundsOfPoints(points: Iterable<Point>): Bounds {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  if (minX === Infinity)
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
export function getLocalBounds(shape: Shape): Bounds {
  return boundsOfPoints(shape.paths.flatMap((path) => path.points));
}
export function shapeBounds(shape: Shape): Bounds {
  return boundsOfPoints(worldPaths(shape).flatMap((path) => path.points));
}
export function documentBounds(shapes: Shape[]): Bounds {
  return boundsOfPoints(
    shapes
      .filter((shape) => shape.visible)
      .flatMap((shape) => worldPaths(shape).flatMap((path) => path.points)),
  );
}
export function duplicateShape(shape: Shape): Shape {
  return {
    ...structuredClone(shape),
    id: shapeId(),
    name: `${shape.name} copy`,
    x: shape.x + 10,
    y: shape.y + 10,
    ...(shape.sourceGroup ? { sourceGroup: shapeId() } : {}),
  };
}

/** Physical parameters, including legacy shapes saved before parameter metadata existed. */
export function getShapeParameters(shape: Shape): ShapeParameters {
  const bounds = getLocalBounds(shape),
    stored = shape.parameters ?? {};
  const points = shape.paths[0]?.points ?? [];
  const radius = points.reduce(
    (max, p) => Math.max(max, Math.hypot(p.x, p.y)),
    0,
  );
  const scale = Math.max(Math.abs(shape.scaleX), Math.abs(shape.scaleY));
  if (shape.kind === "gear")
    return {
      radius: (stored.radius ?? radius) * scale,
      teeth: stored.teeth ?? Math.max(3, Math.round(points.length / 4)),
      toothDepth: (stored.toothDepth ?? radius * 0.21) * scale,
      holeDiameter: (stored.holeDiameter ?? 0) * scale,
    };
  if (shape.kind === "spiral") {
    let angle = 0;
    for (let i = 1; i < points.length; i++) {
      const a = Math.atan2(points[i - 1].y, points[i - 1].x),
        b = Math.atan2(points[i].y, points[i].x);
      angle += Math.atan2(Math.sin(b - a), Math.cos(b - a));
    }
    return {
      radius: (stored.radius ?? radius) * scale,
      turns: stored.turns ?? Math.max(0.01, Math.abs(angle) / (2 * Math.PI)),
    };
  }
  return {
    width: bounds.width * Math.abs(shape.scaleX),
    height: bounds.height * Math.abs(shape.scaleY),
  };
}
export function regenerateShape(shape: Shape, patch: ShapeParameters): Shape {
  const next = createShape(shape.kind, {
    ...getShapeParameters(shape),
    ...patch,
  });
  return {
    ...shape,
    paths: next.paths,
    parameters: next.parameters,
    scaleX: 1,
    scaleY: 1,
  };
}

/**
 * Drops points that lie within `tolerance` mm of the line through their
 * neighbours (Ramer–Douglas–Peucker, iterative so long paths cannot overflow
 * the stack). Endpoints are always kept; closed paths keep their start point.
 */
export function simplifyPath(path: ShapePath, tolerance: number): ShapePath {
  const source = path.closed ? [...path.points, path.points[0]] : path.points;
  if (source.length < 3 || tolerance <= 0) return path;
  const keep = new Uint8Array(source.length);
  keep[0] = keep[source.length - 1] = 1;
  const stack: [number, number][] = [[0, source.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    const a = source[start],
      b = source[end];
    const dx = b.x - a.x,
      dy = b.y - a.y,
      length = Math.hypot(dx, dy);
    let max = -1,
      index = -1;
    for (let i = start + 1; i < end; i++) {
      const p = source[i];
      const d = length
        ? Math.abs(dx * (a.y - p.y) - dy * (a.x - p.x)) / length
        : Math.hypot(p.x - a.x, p.y - a.y);
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (index >= 0 && max > tolerance) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  const points = source.filter((_, i) => keep[i]);
  if (path.closed) points.pop();
  // A closed outline needs at least a triangle; keep the original otherwise.
  if (path.closed && points.length < 3) return path;
  return { ...path, points };
}
