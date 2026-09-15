import { describe, expect, it } from "vitest";
import { clipPathToBed } from "./clipping";
import { createPathShape, createShape } from "./geometry";
import { generateJob, frameJob } from "./gcode";
import { DEFAULT_MACHINE } from "./project";
import type { ShapePath } from "./types";
const path = (coordinates: number[][], closed = false): ShapePath => ({
  points: coordinates.map(([x, y]) => ({ x, y })),
  closed,
});
describe("bed clipping", () => {
  it("clips a crossing even when both endpoints are outside", () => {
    expect(
      clipPathToBed(
        path([
          [-10, 5],
          [20, 5],
        ]),
        10,
        10,
      ),
    ).toEqual([
      path([
        [0, 5],
        [10, 5],
      ]),
    ]);
  });
  it("keeps visible contour pieces apart without drawing a boundary edge", () => {
    const p = path([
      [5, 2],
      [15, 2],
      [15, 8],
      [5, 8],
    ]);
    expect(clipPathToBed(p, 10, 10)).toEqual([
      path([
        [5, 2],
        [10, 2],
      ]),
      path([
        [10, 8],
        [5, 8],
      ]),
    ]);
    const job = generateJob([createPathShape([p])], {
      ...DEFAULT_MACHINE,
      width: 10,
      height: 10,
    });
    expect(job.segmentCount).toBe(2);
    expect(job.moves.filter((m) => m.travel)).toHaveLength(2);
    expect(job.moves.filter((m) => !m.travel)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: { x: 5, y: 2 }, to: { x: 10, y: 2 } }),
        expect.objectContaining({ from: { x: 10, y: 8 }, to: { x: 5, y: 8 } }),
      ]),
    );
    job.lines.forEach((l, i) => {
      if (l.startsWith("G0 ")) expect(job.lines[i - 1]).toBe("M5");
    });
  });
  it("does not turn an enclosing outline into a bed-border engraving", () => {
    const p = path(
      [
        [-1, -1],
        [11, -1],
        [11, 11],
        [-1, 11],
      ],
      true,
    );
    expect(clipPathToBed(p, 10, 10)).toEqual([]);
    expect(() =>
      generateJob([createPathShape([p])], {
        ...DEFAULT_MACHINE,
        width: 10,
        height: 10,
      }),
    ).toThrow("inside the working area");
  });
  it("retains closed inside paths and rejects outside parallel/tangent segments", () => {
    const p = path(
      [
        [1, 1],
        [9, 1],
        [9, 9],
      ],
      true,
    );
    expect(clipPathToBed(p, 10, 10)).toEqual([p]);
    expect(
      clipPathToBed(
        path([
          [-1, -1],
          [-1, 11],
        ]),
        10,
        10,
      ),
    ).toEqual([]);
    expect(
      clipPathToBed(
        path([
          [-1, 1],
          [1, -1],
        ]),
        10,
        10,
      ),
    ).toEqual([]);
  });
  it("clips transformed geometry, frame bounds, repeated passes and rounded endpoints", () => {
    const shape = {
      ...createShape("rectangle", { width: 20, height: 20 }),
      x: 2,
      y: 4,
      rotation: 30,
      passes: 2,
    };
    const machine = { ...DEFAULT_MACHINE, width: 10.1236, height: 12.1236 };
    const job = generateJob([shape], machine);
    expect(job.clippedCount).toBe(1);
    expect(job.moves.some((m) => m.pass === 2)).toBe(true);
    for (const m of job.moves) {
      expect(m.to.x).toBeGreaterThanOrEqual(0);
      expect(m.to.x).toBeLessThanOrEqual(machine.width);
      expect(m.to.y).toBeGreaterThanOrEqual(0);
      expect(m.to.y).toBeLessThanOrEqual(machine.height);
    }
    const frame = frameJob([shape], machine);
    expect(frame.bounds.maxX).toBeLessThanOrEqual(machine.width);
    expect(frame.lines.some((l) => /^M[34]/.test(l))).toBe(false);
  });
  it("includes dimmed layers, omits disabled layers and guides, and previews the actual sequence", () => {
    const rectangle = {
      ...createShape("rectangle", { width: 10, height: 10 }),
      x: 10,
      y: 10,
      dimmed: true,
    };
    const job = generateJob(
      [
        rectangle,
        { ...createShape("guide"), x: 10000 },
        { ...rectangle, id: "off", visible: false },
      ],
      DEFAULT_MACHINE,
      { startPosition: { x: 3, y: 4 } },
    );
    expect(job.segmentCount).toBe(4);
    expect(job.previewShapes).toHaveLength(1);
    expect(job.moves[0].from).toEqual({ x: 3, y: 4 });
    expect(job.moves.filter((m) => !m.travel)).toHaveLength(4);
    expect(job.previewShapes[0].dimmed).toBe(false);
  });
});
