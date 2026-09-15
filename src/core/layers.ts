import type { Layer, Shape } from "./types";
export const PALETTE = [
  "#557345",
  "#c06436",
  "#437cb0",
  "#9867a7",
  "#b79628",
  "#bd5472",
];
export function createLayer(index = 0): Layer {
  return {
    id: crypto.randomUUID(),
    name: `Layer ${index + 1}`,
    color: PALETTE[index % PALETTE.length],
    order: index + 1,
    enabled: true,
    dimmed: false,
    mode: "trace",
    speed: 1200,
    power: 10,
    passes: 1,
    spacing: 0.5,
    angle: 0,
    orientations: 1,
    dotSpacing: 1,
    dotLength: 0.15,
  };
}
export function validateLayers(value: unknown): Layer[] {
  if (!Array.isArray(value) || !value.length || value.length > 128)
    throw new Error("Use between 1 and 128 layers.");
  const ids = new Set<string>();
  for (const l of value) {
    if (
      !l ||
      typeof l.id !== "string" ||
      !l.id ||
      ids.has(l.id) ||
      typeof l.name !== "string" ||
      !l.name.trim() ||
      l.name.length > 100 ||
      !/^#[0-9a-f]{6}$/i.test(l.color) ||
      !["trace", "fill", "dots"].includes(l.mode) ||
      typeof l.enabled !== "boolean" ||
      typeof l.dimmed !== "boolean"
    )
      throw new Error("Invalid layer metadata.");
    ids.add(l.id);
    for (const [key, min, max] of [
      ["order", 0, 9999],
      ["speed", 1, 60000],
      ["power", 0, 100],
      ["passes", 1, 100],
      ["spacing", 0.01, 1000],
      ["angle", -360, 360],
      ["orientations", 1, 8],
      ["dotSpacing", 0.02, 1000],
      ["dotLength", 0.01, 1000],
    ] as const) {
      if (!Number.isFinite(l[key]) || l[key] < min || l[key] > max)
        throw new Error(`Layer ${l.name}: invalid ${key}.`);
    }
    if (
      ![l.order, l.passes, l.orientations].every(Number.isInteger) ||
      l.dotLength > l.dotSpacing
    )
      throw new Error(
        "Use whole-number order, passes and orientations; dot length must not exceed dot spacing.",
      );
  }
  return value;
}
/** Retain legacy per-object settings by creating a layer for each distinct operation. */
export function migrateLayers(shapes: Shape[], existing: Layer[] = []) {
  const layers = [...existing];
  const next = shapes.map((s) => {
    if (s.kind === "guide" || layers.some((l) => l.id === s.layerId)) return s;
    let layer = layers.find(
      (l) =>
        l.mode === "trace" &&
        l.speed === s.speed &&
        l.power === s.power &&
        l.passes === s.passes,
    );
    if (!layer) {
      layer = {
        ...createLayer(layers.length),
        speed: s.speed,
        power: s.power,
        passes: s.passes,
      };
      layers.push(layer);
    }
    return { ...s, layerId: layer.id };
  });
  if (!layers.length) layers.push(createLayer());
  validateLayers(layers);
  return { shapes: next, layers };
}
export function applyLayers(shapes: Shape[], layers: Layer[]): Shape[] {
  validateLayers(layers);
  const sorted = [...layers].sort((a, b) => a.order - b.order);
  return sorted.flatMap((layer) =>
    shapes
      .filter((s) => s.layerId === layer.id)
      .map((s) => ({
        ...s,
        power: layer.power,
        speed: layer.speed,
        passes: layer.passes,
        visible: s.visible && layer.enabled,
        dimmed: Boolean(s.dimmed || layer.dimmed),
        color: layer.color,
        operation: layer,
      })),
  );
}
