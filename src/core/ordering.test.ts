import { describe, expect, it } from "vitest";
import { orderPaths, travelDistance } from "./ordering";
import { generateJob } from "./gcode";
import { applyLayers, createLayer } from "./layers";
import { createPathShape } from "./geometry";
import { DEFAULT_MACHINE } from "./project";
import type { Point, ShapePath } from "./types";

const square = (x: number, y: number, size = 2): ShapePath => ({
  closed: true,
  points: [
    { x, y },
    { x: x + size, y },
    { x: x + size, y: y + size },
    { x, y: y + size },
  ],
});
const travel = (moves: { travel: boolean; from: Point; to: Point }[]) =>
  moves
    .filter((m) => m.travel)
    .reduce(
      (sum, m) => sum + Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y),
      0,
    );

describe("travel ordering", () => {
  it("visits islands nearest-first instead of in file order", () => {
    // File order zig-zags across the bed: 0, 100, 10, 90, 20, 80 ...
    const xs = [0, 100, 10, 90, 20, 80, 30, 70, 40, 60, 50];
    const paths = xs.map((x) => square(x, 0));
    const ordered = orderPaths(paths, { x: 0, y: 0 });
    expect(ordered.map(({ index }) => xs[index])).toEqual(
      [...xs].sort((a, b) => a - b),
    );
    expect(ordered.map((o) => o.index).sort((a, b) => a - b)).toEqual(
      xs.map((_, i) => i),
    );
    expect(
      travelDistance(
        ordered.map((o) => o.path),
        { x: 0, y: 0 },
      ),
    ).toBeLessThan(travelDistance(paths, { x: 0, y: 0 }) / 5);
  });

  it("starts a closed loop at its nearest vertex and keeps its shape", () => {
    const [{ path }] = orderPaths([square(10, 10)], { x: 13, y: 13 });
    expect(path.points[0]).toEqual({ x: 12, y: 12 });
    expect(path.closed).toBe(true);
    expect(new Set(path.points.map((p) => `${p.x},${p.y}`))).toEqual(
      new Set(square(10, 10).points.map((p) => `${p.x},${p.y}`)),
    );
    // Cyclic order is preserved: rotation, not reflection.
    expect(path.points[1]).toEqual({ x: 10, y: 12 });
  });

  it("reverses an open path when its far end is nearer", () => {
    const line: ShapePath = {
      closed: false,
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 10, y: 0 },
      ],
    };
    const [{ path }] = orderPaths([line], { x: 11, y: 0 });
    expect(path.points.map((p) => p.x)).toEqual([10, 5, 0]);
    // The next path is chosen from where the reversed path ends.
    const next = orderPaths([square(20, 0), line, square(-5, 0)], {
      x: 11,
      y: 0,
    });
    expect(next.map((o) => o.index)).toEqual([1, 2, 0]);
  });

  it("orders traced paths across objects of one layer and cuts less air", () => {
    const layer = { ...createLayer(), power: 50 };
    const xs = [10, 150, 20, 140, 30, 130, 40, 120];
    const scattered = xs.map((x) => ({
      ...createPathShape([square(x, 50)]),
      layerId: layer.id,
    }));
    const job = generateJob(applyLayers(scattered, [layer]), DEFAULT_MACHINE);
    const burnStarts = job.moves
      .filter((m, i) => !m.travel && (i === 0 || job.moves[i - 1].travel))
      .map((m) => Math.round(m.from.x / 10) * 10);
    expect(burnStarts).toEqual([...xs].sort((a, b) => a - b));
    // Every square is still cut completely.
    expect(job.moves.filter((m) => !m.travel)).toHaveLength(xs.length * 4);
    expect(travel(job.moves)).toBeLessThan(200);
  });

  it("runs each pass over the whole layer, and keeps layers in their order", () => {
    const first = { ...createLayer(0), passes: 2, order: 1 };
    const second = { ...createLayer(1), order: 2 };
    const shapes = [
      { ...createPathShape([square(100, 50)]), layerId: second.id },
      { ...createPathShape([square(10, 50)]), layerId: first.id },
      { ...createPathShape([square(20, 50)]), layerId: first.id },
    ];
    const job = generateJob(
      applyLayers(shapes, [first, second]),
      DEFAULT_MACHINE,
    );
    const cuts = job.moves
      .filter((m, i) => !m.travel && (i === 0 || job.moves[i - 1].travel))
      .map((m) => [Math.round(m.from.x / 10) * 10, m.pass]);
    expect(cuts).toEqual([
      [10, 1],
      [20, 1],
      [10, 2],
      [20, 2],
      [100, 1],
    ]);
  });
  it("cuts holes and details before the outline that encloses them", () => {
    const outline = square(0, 0, 50);
    const holes = [square(40, 40, 5), square(5, 5, 5), square(25, 25, 5)];
    const apart = square(60, 0, 5);
    // The head starts right on the outline's corner, nearest of all.
    const ordered = orderPaths([outline, ...holes, apart], { x: 0, y: 0 });
    const position = (index: number) =>
      ordered.findIndex((o) => o.index === index);
    for (const hole of [1, 2, 3])
      expect(position(hole)).toBeLessThan(position(0));
    expect(ordered.map((o) => o.index).sort()).toEqual([0, 1, 2, 3, 4]);
    // Nesting is transitive: a part inside a hole inside a plate.
    const nested = orderPaths(
      [square(0, 0, 30), square(5, 5, 20), square(10, 10, 5)],
      { x: 0, y: 0 },
    );
    expect(nested.map((o) => o.index)).toEqual([2, 1, 0]);
  });

  it("does not deadlock on duplicate or overlapping outlines", () => {
    const ordered = orderPaths(
      [square(0, 0, 10), square(0, 0, 10), square(5, 5, 10)],
      { x: 0, y: 0 },
    );
    expect(ordered.map((o) => o.index).sort()).toEqual([0, 1, 2]);
  });
});
