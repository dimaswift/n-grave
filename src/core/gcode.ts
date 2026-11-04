import { rasterPaths, DEFAULT_IMAGE } from "./raster";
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

const MAX_SEGMENTS = 1000000;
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
      for (const path of paths)
        if (path.power !== undefined)
          finiteRange(path.power, 0, 1, `${label}: path power`);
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
              "Job exceeds 1,000,000 points. Simplify the geometry first.",
            );
        }
      if (shape.kind === "image")
        paths = rasterPaths(shape, shape.operation?.image ?? DEFAULT_IMAGE);
      else if (shape.operation && shape.operation.mode !== "trace")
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
      "The number of points and passes exceeds 1,000,000 moves. Reduce DPI, passes or geometry complexity.",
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
  const footprint: Point[] = [];
  for (const { shape, paths } of prepared) {
    const scanning = shape.kind === "image" || shape.operation?.mode === "fill";
    const rows: ShapePath[][] = [];
    for (const path of paths) {
      const previous = rows.at(-1);
      if (
        scanning &&
        previous &&
        path.scan !== undefined &&
        previous[0].scan === path.scan
      )
        previous.push(path);
      else rows.push([path]);
    }
    for (let pass = 0; pass < shape.passes; pass++)
      for (const row of rows) {
        activeId = shape.id;
        activePass = pass + 1;
        const first = row[0].points[0],
          last = row.at(-1)!.points.at(-1)!;
        const overscan = scanning ? (shape.operation?.overscan ?? 0) : 0;
        const vector = {
            x: row[0].points[1].x - first.x,
            y: row[0].points[1].y - first.y,
          },
          length = Math.hypot(vector.x, vector.y) || 1;
        const lead = {
          x: first.x - (vector.x / length) * overscan,
          y: first.y - (vector.y / length) * overscan,
        };
        const tail = {
          x: last.x + (vector.x / length) * overscan,
          y: last.y + (vector.y / length) * overscan,
        };
        for (const p of [lead, tail]) {
          if (
            p.x < -0.00001 ||
            p.y < -0.00001 ||
            p.x > machine.width + 0.00001 ||
            p.y > machine.height + 0.00001
          )
            throw new Error(
              `${shape.name}: overscan leaves the working area. Move the artwork inward or reduce overscan.`,
            );
          p.x = Math.max(
            0,
            Math.min(
              Math.floor(machine.width * 1000) / 1000,
              Math.round(p.x * 1000) / 1000,
            ),
          );
          p.y = Math.max(
            0,
            Math.min(
              Math.floor(machine.height * 1000) / 1000,
              Math.round(p.y * 1000) / 1000,
            ),
          );
        }
        footprint.push(lead, tail);
        lines.push("M5", `G0 X${number(lead.x)} Y${number(lead.y)}`);
        addMove(lead, machine.jogSpeed, false);
        lines.push(
          options.dryRun || shape.power === 0
            ? "M5"
            : scanning
              ? "M4 S0"
              : `M4 S${number((machine.maxPower * shape.power) / 100)}`,
        );
        const feed = (p: Point, power: number, burn: boolean) => {
          if (distance(current, p) < 0.0005) return;
          lines.push(
            `G1 X${number(p.x)} Y${number(p.y)} F${number(shape.speed)} S${number(options.dryRun ? 0 : ((machine.maxPower * shape.power) / 100) * power)}`,
          );
          addMove(p, shape.speed, burn);
        };
        feed(first, 0, false);
        for (const path of row) {
          feed(path.points[0], 0, false);
          const targets = path.closed
            ? [...path.points.slice(1), path.points[0]]
            : path.points.slice(1);
          for (const p of targets)
            feed(p, path.power ?? 1, (path.power ?? 1) > 0);
        }
        if (scanning) feed(tail, 0, false);
        lines.push("M5");
        if (lines.length > 1500000)
          throw new Error(
            "Job exceeds 1.5 million commands. Reduce DPI or passes.",
          );
      }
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
        kind: shape.kind === "image" ? "procedural" : shape.kind,
        image: undefined,
        paths: paths.filter((p) => (p.power ?? 1) > 0),
        dimmed: false,
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      })),
    bounds: boundsOfPoints([
      ...footprint,
      ...prepared.flatMap(({ paths }) => paths.flatMap((path) => path.points)),
    ]),
  };
}

export function frameJob(shapes: Shape[], machine: MachineProfile): Job {
  const bounds = generateJob(shapes, machine, { dryRun: true }).bounds;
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

/** A filesystem-safe name for SD cards and offline controllers. */
export function gcodeFileName(name: string, dryRun = false): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "job";
  return `${base}${dryRun ? "-dryrun" : ""}.nc`;
}

/**
 * A standalone program for running from an SD card or another sender. The
 * streamed job relies on this app to home and to verify GRBL settings; a file
 * cannot verify settings, so the header states those preconditions. With the
 * profile's auto-home enabled, the file homes before and after the job, like a
 * streamed job does.
 */
export function gcodeFile(
  job: Job,
  info: { name: string; machine: MachineProfile; dryRun: boolean },
): string {
  const { bounds } = job;
  const minutes = Math.ceil(job.estimatedSeconds / 60);
  const home = info.machine.autoHome !== false;
  const header = [
    `N-GRAVE job ${gcodeFileName(info.name).replace(/\.nc$/, "")}`,
    `Machine ${number(info.machine.width)} x ${number(info.machine.height)} mm, max power S${number(info.machine.maxPower)}`,
    `Job bounds X${number(bounds.minX)}-${number(bounds.maxX)} Y${number(bounds.minY)}-${number(bounds.maxY)} mm, about ${minutes} min`,
    ...(info.dryRun ? ["DRY RUN - laser stays off"] : []),
    home
      ? "Homes before and after the job. Set G54 work zero once beforehand"
      : "Before running: home the machine and set G54 work zero",
    home
      ? "Requires GRBL laser mode 32 = 1 and homing 22 = 1"
      : "Requires GRBL laser mode, setting 32 = 1",
  ].map((text) => `(${text.replace(/[()]/g, "").slice(0, 77)})`);
  // GRBL rejects $H while motion is buffered (error:8). A dwell empties the
  // planner first, so the final homing runs only after the last move ends.
  const synced = /^G4\b/.test(job.lines.at(-1) ?? "");
  const before = home ? ["M5", "$H"] : [];
  const after = home ? [...(synced ? [] : ["M5", "G4 P0.1"]), "$H"] : [];
  return [...header, ...before, ...job.lines, ...after, "M2", ""].join("\n");
}
