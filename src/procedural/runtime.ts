/** Self-contained because it is serialized into an isolated worker. */
export function executeProcedural(code: string): unknown[] {
  type P = { x: number; y: number };
  type Entry = { name: string; paths: { points: P[]; closed: boolean }[] };
  const output: Entry[] = [];
  let pointCount = 0;
  const finite = (value: unknown, label: string) => {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      Math.abs(value) > 100000
    )
      throw new Error(
        `${label} must be a finite number between -100,000 and 100,000.`,
      );
    return value;
  };
  const positive = (value: unknown, label: string) => {
    const result = finite(value, label);
    if (result <= 0) throw new Error(`${label} must be positive.`);
    return result;
  };
  const point = (value: unknown): P => {
    if (Array.isArray(value) && value.length === 2)
      return { x: finite(value[0], "Point x"), y: finite(value[1], "Point y") };
    if (value && typeof value === "object" && "x" in value && "y" in value)
      return { x: finite(value.x, "Point x"), y: finite(value.y, "Point y") };
    throw new Error("Points must be [x, y] pairs or { x, y } objects.");
  };
  const path = (
    values: unknown[],
    options: { closed?: boolean; name?: string } = {},
  ) => {
    if (!Array.isArray(values) || values.length < 2)
      throw new Error("path(points) needs at least two points.");
    if (pointCount + values.length > 100000)
      throw new Error("Procedural output is limited to 100,000 points.");
    if (output.length >= 2000)
      throw new Error("Procedural output is limited to 2,000 shapes.");
    if (options.closed !== undefined && typeof options.closed !== "boolean")
      throw new Error("closed must be true or false.");
    if (
      options.name !== undefined &&
      (typeof options.name !== "string" || options.name.length > 100)
    )
      throw new Error("Shape names must be text of at most 100 characters.");
    const points = values.map(point);
    pointCount += points.length;
    const entry: Entry = {
      name: options.name || `Path ${output.length + 1}`,
      paths: [{ points, closed: options.closed ?? false }],
    };
    output.push(entry);
    return entry;
  };
  const rect = (
    x: number,
    y: number,
    width: number,
    height: number,
    options: { name?: string } = {},
  ) => {
    finite(x, "Rectangle x");
    finite(y, "Rectangle y");
    positive(width, "Width");
    positive(height, "Height");
    return path(
      [
        [x, y],
        [x + width, y],
        [x + width, y + height],
        [x, y + height],
      ],
      { ...options, closed: true, name: options.name || "Rectangle" },
    );
  };
  const circle = (
    cx: number,
    cy: number,
    radius: number,
    options: { name?: string; segments?: number } = {},
  ) => {
    finite(cx, "Circle x");
    finite(cy, "Circle y");
    positive(radius, "Radius");
    const segments =
      options.segments ??
      Math.min(
        10000,
        Math.max(32, Math.ceil((Math.PI * 2 * radius) / 0.5 / 4) * 4),
      );
    if (!Number.isInteger(segments) || segments < 8 || segments > 10000)
      throw new Error(
        "Circle segments must be a whole number from 8 to 10,000.",
      );
    return path(
      Array.from({ length: segments }, (_, i) => {
        const a = (i * Math.PI * 2) / segments;
        return [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius];
      }),
      { ...options, closed: true, name: options.name || "Circle" },
    );
  };
  const spiral = (
    options: {
      cx?: number;
      cy?: number;
      radius?: number;
      turns?: number;
      startRadius?: number;
      phase?: number;
      name?: string;
    } = {},
  ) => {
    const cx = finite(options.cx ?? 150, "Spiral x"),
      cy = finite(options.cy ?? 100, "Spiral y"),
      radius = positive(options.radius ?? 50, "Radius"),
      turns = positive(options.turns ?? 5, "Turns"),
      start = finite(options.startRadius ?? 0, "Start radius"),
      phase = finite(options.phase ?? 0, "Phase");
    if (turns > 100 || start < 0 || start > radius)
      throw new Error(
        "Spiral turns must be at most 100; startRadius must be between 0 and radius.",
      );
    const segments = Math.min(20000, Math.max(64, Math.ceil(turns * 160)));
    return path(
      Array.from({ length: segments + 1 }, (_, i) => {
        const t = i / segments,
          a = t * turns * Math.PI * 2 + phase,
          r = start + (radius - start) * t;
        return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      }),
      { name: options.name || "Spiral" },
    );
  };
  const gear = (
    options: {
      cx?: number;
      cy?: number;
      radius?: number;
      teeth?: number;
      depth?: number;
      phase?: number;
      name?: string;
    } = {},
  ) => {
    const cx = finite(options.cx ?? 150, "Gear x"),
      cy = finite(options.cy ?? 100, "Gear y"),
      radius = positive(options.radius ?? 30, "Radius"),
      teeth = finite(options.teeth ?? 16, "Teeth"),
      depth = finite(options.depth ?? 0.21, "Tooth depth"),
      phase = finite(options.phase ?? 0, "Phase");
    if (!Number.isInteger(teeth) || teeth < 3 || teeth > 500)
      throw new Error("Teeth must be a whole number from 3 to 500.");
    if (depth <= 0 || depth >= 1)
      throw new Error("Gear depth must be greater than 0 and less than 1.");
    return path(
      Array.from({ length: teeth * 4 }, (_, i) => {
        const a = (i * Math.PI * 2) / (teeth * 4) + phase,
          r = i % 4 === 1 || i % 4 === 2 ? radius : radius * (1 - depth);
        return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      }),
      { closed: true, name: options.name || "Gear outline" },
    );
  };
  const api = Object.freeze({ path, rect, circle, spiral, gear });
  const run = new Function(
    "api",
    "path",
    "rect",
    "circle",
    "spiral",
    "gear",
    `"use strict";\n${code}\n`,
  );
  run(api, path, rect, circle, spiral, gear);
  if (!output.length)
    throw new Error(
      "No shapes generated. Call path(), rect(), circle(), spiral(), or gear().",
    );
  return output;
}
