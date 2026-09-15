import { describe, it, expect } from "vitest";
import {
  createLayer,
  migrateLayers,
  applyLayers,
  validateLayers,
} from "./layers";
import { generateJob } from "./gcode";
import {
  createShape,
  createPathShape,
  worldPaths,
  shapeBounds,
} from "./geometry";
import { DEFAULT_MACHINE } from "./project";
import {
  fitSelectionToGuide,
  scaleSelection,
  snapSelection,
  guideAnchors,
} from "./selection";
import { validateSettings } from "./settings";
import type { ShapePath } from "./types";
const machine = { ...DEFAULT_MACHINE, width: 10, height: 10 };
const ring = (x0: number, y0: number, x1: number, y1: number): ShapePath => ({
  closed: true,
  points: [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ],
});
const setup = (
  mode: "trace" | "fill" | "dots",
  paths = [ring(0, 0, 10, 10)],
) => {
  const layer = {
    ...createLayer(),
    mode,
    spacing: 1,
    dotSpacing: 1,
    dotLength: 0.2,
    power: 20,
  };
  const shape = { ...createPathShape(paths), layerId: layer.id };
  return {
    layer,
    shape,
    job: () => generateJob(applyLayers([shape], [layer]), machine),
  };
};
describe("layer operations", () => {
  it("migrates legacy artwork without losing power, speed or passes", () => {
    const a = createShape("rectangle"),
      b = { ...createShape("ellipse"), power: 63, speed: 543, passes: 3 };
    const migrated = migrateLayers([a, b]);
    const output = applyLayers(migrated.shapes, migrated.layers);
    expect(output.map((s) => [s.power, s.speed, s.passes])).toEqual([
      [a.power, a.speed, a.passes],
      [63, 543, 3],
    ]);
  });
  it("orders layers, retains object order inside each layer, and omits disabled operations", () => {
    const a = { ...createLayer(), order: 20 },
      b = { ...createLayer(1), order: 5 };
    const shapes = [
      { ...createShape("rectangle"), layerId: a.id },
      { ...createShape("ellipse"), layerId: b.id },
      { ...createShape("gear"), layerId: a.id },
    ];
    expect(applyLayers(shapes, [a, b]).map((s) => s.id)).toEqual([
      shapes[1].id,
      shapes[0].id,
      shapes[2].id,
    ]);
    const output = applyLayers(shapes, [
      { ...a, enabled: false },
      { ...b, dimmed: true },
    ]);
    expect(output[0]).toMatchObject({ visible: true, dimmed: true });
    expect(output[1].visible).toBe(false);
  });
  it("fills across an enclosing off-bed outline, with no synthetic boundary cuts", () => {
    const { job } = setup("fill", [ring(-10, -10, 20, 20)]);
    const result = job();
    expect(result.segmentCount).toBe(10);
    expect(result.clippedCount).toBe(1);
    for (const m of result.moves.filter((m) => !m.travel)) {
      expect(m.from.y).toBe(m.to.y);
      expect(Math.abs(m.from.x - m.to.x)).toBe(10);
    }
  });
  it("keeps holes empty, including reversed hole winding", () => {
    for (const reverse of [false, true]) {
      const hole = ring(3, 3, 7, 7);
      if (reverse) hole.points.reverse();
      const result = setup("fill", [ring(0, 0, 10, 10), hole]).job();
      expect(result.segmentCount).toBe(14);
      for (const m of result.moves.filter(
        (m) => !m.travel && m.from.y > 3 && m.from.y < 7,
      ))
        expect(
          Math.max(m.from.x, m.to.x) <= 3 || Math.min(m.from.x, m.to.x) >= 7,
        ).toBe(true);
    }
  });
  it("generates horizontal and vertical passes and clips rotated fills", () => {
    const { shape, layer } = setup("fill");
    layer.orientations = 2;
    let job = generateJob(applyLayers([shape], [layer]), machine);
    expect(job.segmentCount).toBe(20);
    expect(job.moves.some((m) => !m.travel && m.from.x === m.to.x)).toBe(true);
    layer.angle = 37;
    job = generateJob(applyLayers([shape], [layer]), machine);
    for (const m of job.moves)
      for (const p of [m.from, m.to]) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(10);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(10);
      }
  });
  it("rejects open paths and excessive fill density before preparing a job", () => {
    expect(() =>
      setup("fill", [{ ...ring(0, 0, 10, 10), closed: false }]).job(),
    ).toThrow("closed shapes");
    const { shape, layer } = setup("dots", [ring(0, 0, 300, 200)]);
    layer.dotSpacing = 0.02;
    layer.dotLength = 0.01;
    expect(() =>
      generateJob(applyLayers([shape], [layer]), DEFAULT_MACHINE),
    ).toThrow(/many dots|100,000|200,000/);
  });
  it("dots switch S between short motion pulses and laser-off gaps without stop/start per dot", () => {
    const { job } = setup("dots");
    const result = job();
    expect(result.segmentCount).toBe(100);
    expect(result.lines.filter((l) => l === "M4 S0")).toHaveLength(1);
    expect(result.lines.filter((l) => l.startsWith("G0 "))).toHaveLength(1);
    expect(
      result.lines.filter((l) => l.startsWith("G1 ") && l.endsWith(" S200")),
    ).toHaveLength(100);
    expect(
      result.lines.filter((l) => l.startsWith("G1 ") && l.endsWith(" S0")),
    ).toHaveLength(99);
    expect(result.lines.at(-2)).toBe("M5");
    for (const m of result.moves.filter((m) => !m.travel))
      expect(Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y)).toBeCloseTo(
        0.2,
        3,
      );
  });
  it("dry run removes all powered commands, and multiple passes retain dot separation", () => {
    const { shape, layer } = setup("dots");
    layer.passes = 2;
    const result = generateJob(applyLayers([shape], [layer]), machine, {
      dryRun: true,
    });
    expect(
      result.lines.some((l) => l.startsWith("M4") || l.startsWith("M3")),
    ).toBe(false);
    expect(
      result.lines
        .filter((l) => l.startsWith("G1 "))
        .every((l) => l.endsWith(" S0")),
    ).toBe(true);
    expect(result.segmentCount).toBe(200);
  });
  it("rejects invalid layer metadata and pulse lengths", () => {
    const layer = createLayer();
    expect(() => validateLayers([{ ...layer, power: 101 }])).toThrow();
    expect(() =>
      validateLayers([{ ...layer, dotLength: 2, dotSpacing: 1 }]),
    ).toThrow();
    expect(() => validateLayers([layer, layer])).toThrow();
  });
});
describe("fixture placement and settings", () => {
  it("uniformly scales groups around their center without changing rotation", () => {
    const a = {
      ...createShape("rectangle", { width: 10, height: 10 }),
      x: 10,
      y: 10,
      rotation: 20,
    };
    const b = {
      ...createShape("ellipse", { width: 5, height: 10 }),
      x: 30,
      y: 10,
    };
    const next = scaleSelection([a, b], 2);
    expect(next[1].x - next[0].x).toBe(40);
    expect(next[0].rotation).toBe(20);
    expect(next[1].scaleY).toBe(2);
  });
  it("fits an aspect-locked group centered in a rotated guide", () => {
    const guide = {
      ...createShape("guide", { width: 40, height: 20 }),
      x: 55,
      y: 70,
      rotation: 30,
    };
    const artwork = [
      { ...createShape("rectangle", { width: 10, height: 8 }), x: 1, y: 1 },
      { ...createShape("rectangle", { width: 4, height: 8 }), x: 12, y: 1 },
    ];
    const fitted = fitSelectionToGuide(artwork, guide),
      angle = (-guide.rotation * Math.PI) / 180;
    const projected = fitted
      .flatMap((s) => worldPaths(s).flatMap((p) => p.points))
      .map((p) => ({
        x:
          (p.x - guide.x) * Math.cos(angle) - (p.y - guide.y) * Math.sin(angle),
        y:
          (p.x - guide.x) * Math.sin(angle) + (p.y - guide.y) * Math.cos(angle),
      }));
    expect(fitted[0].scaleX).toBe(fitted[0].scaleY);
    const xs = projected.map((p) => p.x),
      ys = projected.map((p) => p.y);
    expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(0);
    expect(Math.max(...ys) + Math.min(...ys)).toBeCloseTo(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(20.000001);
    expect(Math.max(...ys)).toBeLessThanOrEqual(10.000001);
  });
  it("snaps corners and center within threshold and ignores disabled guides", () => {
    const guide = {
      ...createShape("guide", { width: 40, height: 20 }),
      x: 50,
      y: 50,
    };
    const shape = {
      ...createShape("rectangle", { width: 10, height: 10 }),
      x: 10,
      y: 10,
    };
    const result = snapSelection([shape], [guide], { x: 39.8, y: 40.2 }, 1);
    expect(result.delta).toEqual({ x: 40, y: 40 });
    expect(result.target).toEqual({ x: 50, y: 50 });
    expect(
      snapSelection(
        [shape],
        [{ ...guide, visible: false }],
        { x: 39.8, y: 40.2 },
        1,
      ).target,
    ).toBeNull();
    expect(guideAnchors(guide)).toHaveLength(5);
    const fit = fitSelectionToGuide([shape], guide);
    expect(shapeBounds(fit[0]).width).toBe(20);
  });
  it("validates a settings round trip, rejects bad machine references and preserves fixture metadata", () => {
    const layer = createLayer(),
      guide = { ...createShape("guide"), machineId: machine.id, locked: true };
    const settings = {
      type: "ngrave-settings",
      version: 1,
      machines: [machine],
      layers: [layer],
      guides: [guide],
      activeMachineId: machine.id,
      activeLayerId: layer.id,
      preferences: { showGrid: true, showTravel: false },
    };
    expect(
      validateSettings(JSON.parse(JSON.stringify(settings))).guides[0].locked,
    ).toBe(true);
    expect(() =>
      validateSettings({
        ...settings,
        guides: [{ ...guide, machineId: "missing" }],
      }),
    ).toThrow();
    expect(() =>
      validateSettings({ ...settings, machines: [machine, machine] }),
    ).toThrow();
  });
});
