import { boundsOfPoints, shapeId, worldPaths } from "./geometry";
import { validateShapes } from "./project";
import type { Bounds, MachineProfile, Shape, ShapePath } from "./types";

export interface SvgPlacementOptions {
  /** Uniform multiplier, where 1 preserves the imported physical size. */
  scale: number;
  /** Counterclockwise degrees in machine coordinates. */
  rotation: number;
  /** Lower-left of the final, rotated artwork bounds in millimeters. */
  x: number;
  y: number;
  combine: boolean;
  name: string;
  speed: number;
  power: number;
  passes: number;
}

function finiteBounds(paths: ShapePath[]): Bounds {
  for (const path of paths)
    for (const point of path.points)
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
        throw new Error(
          "SVG coordinates must remain finite. Reduce its size or position.",
        );
  const bounds = boundsOfPoints(paths.flatMap((path) => path.points));
  if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height))
    throw new Error(
      "SVG dimensions are too large. Reduce its size or position.",
    );
  return bounds;
}

function readSvg(shapes: Shape[]) {
  const entries = validateShapes(shapes).map((shape) => {
    if (shape.paths.length === 0)
      throw new Error("SVG objects must contain at least one path.");
    return { shape, paths: worldPaths(shape) };
  });
  if (entries.length === 0) throw new Error("SVG contains no drawable paths.");
  const paths = entries.flatMap((entry) => entry.paths);
  const bounds = finiteBounds(paths);
  if (bounds.width === 0 && bounds.height === 0)
    throw new Error("SVG contains no geometry with nonzero size.");
  return { entries, paths, bounds };
}

/** Measures source geometry in millimeters, including existing object transforms. */
export function measureSvg(shapes: Shape[]): {
  bounds: Bounds;
  pathCount: number;
  pointCount: number;
  closedPaths: number;
} {
  const { paths, bounds } = readSvg(shapes);
  return {
    bounds,
    pathCount: paths.length,
    pointCount: paths.reduce((sum, path) => sum + path.points.length, 0),
    closedPaths: paths.filter((path) => path.closed).length,
  };
}

function validateOptions(options: SvgPlacementOptions) {
  for (const key of ["scale", "rotation", "x", "y"] as const)
    if (!Number.isFinite(options[key]))
      throw new Error(`SVG ${key} must be a finite number.`);
  if (options.scale <= 0)
    throw new Error("SVG scale must be greater than zero.");
  if (typeof options.combine !== "boolean")
    throw new Error("Choose whether to combine the SVG objects.");
  if (
    typeof options.name !== "string" ||
    options.name.trim().length === 0 ||
    options.name.length > 500
  )
    throw new Error("SVG name must contain between 1 and 500 characters.");
  for (const [key, min, max] of [
    ["speed", 1, 60000],
    ["power", 0, 100],
    ["passes", 1, 100],
  ] as const)
    if (
      !Number.isFinite(options[key]) ||
      options[key] < min ||
      options[key] > max
    )
      throw new Error(`SVG ${key} must be between ${min} and ${max}.`);
  if (!Number.isInteger(options.passes))
    throw new Error("SVG passes must be a whole number.");
}

/**
 * Places all outlines as one piece of artwork. Scale and rotation share the
 * source bounds center; x/y then anchor the final bounds. Source objects and
 * points are never mutated, and output transforms are baked into fresh paths.
 */
export function placeSvg(
  shapes: Shape[],
  options: SvgPlacementOptions,
): Shape[] {
  validateOptions(options);
  const { entries, bounds } = readSvg(shapes);
  const centerX = bounds.minX + bounds.width / 2;
  const centerY = bounds.minY + bounds.height / 2;
  const angle = ((options.rotation % 360) * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const transformed = entries.map(({ shape, paths }) => ({
    shape,
    paths: paths.map((path) => ({
      closed: path.closed,
      points: path.points.map((point) => {
        const x = (point.x - centerX) * options.scale;
        const y = (point.y - centerY) * options.scale;
        return { x: x * cosine - y * sine, y: x * sine + y * cosine };
      }),
    })),
  }));
  const transformedBounds = finiteBounds(
    transformed.flatMap((entry) => entry.paths),
  );
  const placed = transformed.map(({ shape, paths }) => ({
    shape,
    paths: paths.map((path) => ({
      closed: path.closed,
      points: path.points.map((point) => ({
        x: point.x - transformedBounds.minX + options.x,
        y: point.y - transformedBounds.minY + options.y,
      })),
    })),
  }));
  const groups = options.combine
    ? [
        {
          shape: entries[0].shape,
          paths: placed.flatMap((entry) => entry.paths),
        },
      ]
    : placed;

  return groups.map(({ shape, paths }) => {
    const localBounds = finiteBounds(paths);
    const x = localBounds.minX + localBounds.width / 2;
    const y = localBounds.minY + localBounds.height / 2;
    return {
      ...shape,
      id: shapeId(),
      name: options.combine ? options.name.trim() : shape.name,
      kind: "svg",
      x,
      y,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      power: options.power,
      speed: options.speed,
      passes: options.passes,
      paths: paths.map((path) => ({
        closed: path.closed,
        points: path.points.map((point) => ({
          x: point.x - x,
          y: point.y - y,
        })),
      })),
    };
  });
}

/**
 * Enlarge or shrink unrotated source artwork to fit inside the padded machine,
 * preserving aspect ratio and centering it. A zero-width/height line fits using
 * its nonzero dimension. Pass already-rotated shapes to fit that orientation.
 */
export function fitSvgToMachine(
  shapes: Shape[],
  machine: MachineProfile,
  padding = 10,
): { scale: number; x: number; y: number } {
  if (
    !Number.isFinite(machine.width) ||
    !Number.isFinite(machine.height) ||
    machine.width <= 0 ||
    machine.height <= 0
  )
    throw new Error(
      "Machine width and height must be positive, finite numbers.",
    );
  if (!Number.isFinite(padding) || padding < 0)
    throw new Error("SVG padding must be a nonnegative, finite number.");
  const availableWidth = machine.width - 2 * padding;
  const availableHeight = machine.height - 2 * padding;
  if (availableWidth <= 0 || availableHeight <= 0)
    throw new Error("SVG padding must leave space inside the working area.");
  const { bounds } = readSvg(shapes);
  const scale = Math.min(
    bounds.width > 0 ? availableWidth / bounds.width : Infinity,
    bounds.height > 0 ? availableHeight / bounds.height : Infinity,
  );
  if (!Number.isFinite(scale) || scale <= 0)
    throw new Error("SVG size cannot be fitted to the working area.");
  return {
    scale,
    x: (machine.width - bounds.width * scale) / 2,
    y: (machine.height - bounds.height * scale) / 2,
  };
}
