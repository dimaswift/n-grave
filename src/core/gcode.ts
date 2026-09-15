import { validateLayers } from "./layers";
import { fillPaths } from "./fill";
import { clipPathToBed } from "./clipping";
import { boundsOfPoints, createPathShape, worldPaths } from "./geometry";
import type {
  Job,
  MachineProfile,
  Point,
  Shape,
  ShapePath,
  JobMove,
} from "./types";

const MAX_SEGMENTS = 200000;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const number = (n: number) =>
  (Object.is(n, -0) ? 0 : n).toFixed(3).replace(/\.?0+$/, "") || "0";
function finiteRange(value: number, min: number, max: number, name: string) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new Error(`${name} must be between ${min} and ${max}.`);
}
function validateMachine(machine: MachineProfile) {
  finiteRange(machine.width, 1, 100000, "Machine width");
  finiteRange(machine.height, 1, 100000, "Machine height");
  finiteRange(machine.maxPower, 1, 1000000, "Maximum laser power ($30)");
  finiteRange(machine.jogSpeed, 1, 60000, "Travel speed");
}
function preparedShapes(shapes: Shape[], machine: MachineProfile) {
  validateMachine(machine);
  let points = 0;
  const result = shapes
    .filter((shape) => shape.visible && shape.kind !== "guide")
    .map((shape) => {
      const label = shape.name || "Shape";
      if (shape.operation) validateLayers([shape.operation]);
      finiteRange(shape.power, 0, 100, `${label}: power (%)`);
      finiteRange(shape.speed, 1, 60000, `${label}: speed (mm/min)`);
      finiteRange(shape.passes, 1, 100, `${label}: passes`);
      if (!Number.isInteger(shape.passes))
        throw new Error(`${label}: passes must be a whole number.`);
      for (const key of ["x", "y", "rotation", "scaleX", "scaleY"] as const)
        if (!Number.isFinite(shape[key]))
          throw new Error(`${label}: invalid ${key}.`);
      if (!shape.scaleX || !shape.scaleY)
        throw new Error(`${label}: scale must not be zero.`);
      let paths = worldPaths(shape).filter((path) => path.points.length >= 2);
      let clipped = false;
      for (const path of paths)
        for (const p of path.points) {
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
            throw new Error(`${label}: coordinates must be finite numbers.`);
          if (Math.abs(p.x) > 1_000_000 || Math.abs(p.y) > 1_000_000)
            throw new Error(
              `${label}: coordinates exceed the supported range.`,
            );
          if (p.x < 0 || p.y < 0 || p.x > machine.width || p.y > machine.height)
            clipped = true;
          if (++points > MAX_SEGMENTS)
            throw new Error(
              "Job exceeds 200,000 points. Simplify the geometry first.",
            );
        }
      if (shape.operation && shape.operation.mode !== "trace")
        paths = fillPaths(paths, shape.operation, machine);
      paths = paths.flatMap((path) =>
        clipPathToBed(path, machine.width, machine.height),
      );
      // GRBL output uses 0.001 mm resolution. Keep rounded boundary points inside the bed.
      paths = paths
        .map((path) => ({
          ...path,
          points: path.points.map((p) => ({
            x: Math.max(
              0,
              Math.min(
                Math.floor(machine.width * 1000) / 1000,
                Math.round(p.x * 1000) / 1000,
              ),
            ),
            y: Math.max(
              0,
              Math.min(
                Math.floor(machine.height * 1000) / 1000,
                Math.round(p.y * 1000) / 1000,
              ),
            ),
          })),
        }))
        .filter((path) =>
          path.points.some((p) => distance(p, path.points[0]) >= 0.0005),
        );
      return { shape, paths, clipped };
    });
  if (
    !result.some(({ paths }) =>
      paths.some((path) =>
        path.points.some((p) => distance(p, path.points[0]) > 0.0005),
      ),
    )
  )
    throw new Error(
      "No enabled engraving paths remain inside the working area. Enable a layer or move artwork onto the bed.",
    );
  const repeated = result.reduce(
    (sum, { shape, paths }) =>
      sum +
      shape.passes *
        paths.reduce(
          (n, path) => n + path.points.length + (path.closed ? 1 : 0),
          0,
        ),
    0,
  );
  if (repeated > MAX_SEGMENTS)
    throw new Error(
      "The number of points and passes exceeds 200,000 moves. Reduce the passes or simplify the geometry.",
    );
  return result;
}

/** Deterministic, millimeter GRBL 1.1 vector program. Never changes controller settings. */
export function generateJob(
  shapes: Shape[],
  machine: MachineProfile,
  options: { dryRun?: boolean; startPosition?: Point } = {},
): Job {
  const prepared = preparedShapes(shapes, machine);
  const lines = ["G21", "G90", "G17", "G54", "G94", "M5"];
  let totalDistance = 0,
    estimatedSeconds = 0,
    segmentCount = 0;
  let current: Point = options.startPosition ?? { x: 0, y: 0 };
  const moves: JobMove[] = [];
  let activeId = "",
    activePass = 1;
  const addMove = (p: Point, speed: number, engraving: boolean) => {
    const length = distance(current, p);
    if (length >= 0.0005)
      moves.push({
        from: current,
        to: p,
        travel: !engraving,
        shapeId: activeId,
        pass: activePass,
      });
    totalDistance += length;
    estimatedSeconds += (length / speed) * 60;
    if (engraving) segmentCount++;
    current = p;
  };
  for (const { shape, paths } of prepared)
    for (let pass = 0; pass < shape.passes; pass++)
      for (const [pathIndex, path] of paths.entries()) {
        activeId = shape.id;
        activePass = pass + 1;
        const start = path.points[0];
        const dots = shape.operation?.mode === "dots";
        if (dots && pathIndex > 0) {
          lines.push(
            `G1 X${number(start.x)} Y${number(start.y)} F${number(shape.speed)} S0`,
          );
          addMove(start, shape.speed, false);
        } else {
          lines.push("M5", `G0 X${number(start.x)} Y${number(start.y)}`);
          addMove(start, machine.jogSpeed, false);
        }
        if (dots && pathIndex === 0)
          lines.push(options.dryRun ? "M5" : "M4 S0");
        if (!dots && !options.dryRun && shape.power > 0)
          lines.push(`M4 S${number((machine.maxPower * shape.power) / 100)}`);
        else if (!dots) lines.push("M5");
        const targets = path.closed
          ? [...path.points.slice(1), start]
          : path.points.slice(1);
        for (const target of targets) {
          if (distance(current, target) < 0.0005) continue;
          lines.push(
            `G1 X${number(target.x)} Y${number(target.y)} F${number(shape.speed)}${options.dryRun ? " S0" : dots ? ` S${number((machine.maxPower * shape.power) / 100)}` : ""}`,
          );
          addMove(target, shape.speed, true);
        }
        if (!dots || pathIndex === paths.length - 1) lines.push("M5");
      }
  // A dwell synchronizes GRBL's planner; stream completion still waits for controller Idle.
  lines.push("M5", "G4 P0.1");
  return {
    lines,
    totalDistance,
    estimatedSeconds: estimatedSeconds + 0.1,
    segmentCount,
    moves,
    clippedCount: prepared.filter((item) => item.clipped).length,
    previewShapes: prepared
      .filter((item) => item.paths.length)
      .map(({ shape, paths }) => ({
        ...shape,
        paths,
        dimmed: false,
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      })),
    bounds: boundsOfPoints(
      prepared.flatMap(({ paths }) => paths.flatMap((path) => path.points)),
    ),
  };
}

export function frameJob(shapes: Shape[], machine: MachineProfile): Job {
  const prepared = preparedShapes(shapes, machine);
  const bounds = boundsOfPoints(
    prepared.flatMap(({ paths }) => paths.flatMap((path) => path.points)),
  );
  const path: ShapePath = {
    closed: true,
    points: [
      { x: bounds.minX, y: bounds.minY },
      { x: bounds.maxX, y: bounds.minY },
      { x: bounds.maxX, y: bounds.maxY },
      { x: bounds.minX, y: bounds.maxY },
    ],
  };
  const frame = {
    ...createPathShape([path], "Frame"),
    speed: machine.jogSpeed,
    power: 0,
  };
  return generateJob([frame], machine, { dryRun: true });
}
