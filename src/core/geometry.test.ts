import { describe, expect, it } from "vitest";
import {
  createPathShape,
  createShape,
  duplicateShape,
  shapeBounds,
  worldPaths,
} from "./geometry";
import { frameJob, generateJob } from "./gcode";
import type { MachineProfile } from "./types";
const machine: MachineProfile = {
  id: "test",
  name: "Test",
  width: 300,
  height: 200,
  baudRate: 115200,
  maxPower: 1000,
  jogSpeed: 3000,
};

describe("editable geometry", () => {
  it("scales, rotates, then translates local geometry", () => {
    const shape = {
      ...createPathShape([
        {
          points: [
            { x: 1, y: 2 },
            { x: 3, y: 4 },
          ],
          closed: false,
        },
      ]),
      x: 10,
      y: 20,
      scaleX: 2,
      scaleY: 3,
      rotation: 90,
    };
    expect(worldPaths(shape)[0].points[0].x).toBeCloseTo(4);
    expect(worldPaths(shape)[0].points[0].y).toBeCloseTo(22);
    expect(shapeBounds(shape).width).toBeCloseTo(6);
  });
  it("duplicates deeply without sharing editable points", () => {
    const shape = {
      ...createShape("gear"),
      source: "gear()",
      sourceGroup: "group-a",
    };
    const duplicate = duplicateShape(shape);
    duplicate.paths[0].points[0].x = 999;
    expect(shape.paths[0].points[0].x).not.toBe(999);
    expect(duplicate.id).not.toBe(shape.id);
    expect(duplicate.sourceGroup).not.toBe(shape.sourceGroup);
    expect(duplicate.source).toBe(shape.source);
  });
});
describe("GRBL job generation", () => {
  it("keeps every travel laser-off, explicitly sets units and positioning, and repeats passes", () => {
    const shape = {
      ...createShape("rectangle", { width: 20, height: 10 }),
      passes: 2,
    };
    const job = generateJob([shape], machine);
    expect(job.lines.slice(0, 6)).toEqual([
      "G21",
      "G90",
      "G17",
      "G54",
      "G94",
      "M5",
    ]);
    expect(job.segmentCount).toBe(8);
    expect(job.lines.filter((line) => line.startsWith("M4"))).toEqual([
      "M4 S200",
      "M4 S200",
    ]);
    job.lines.forEach((line, i) => {
      if (line.startsWith("G0 ")) expect(job.lines[i - 1]).toBe("M5");
    });
    expect(job.lines.slice(-2)).toEqual(["M5", "G4 P0.1"]);
    expect(job.bounds).toMatchObject({
      minX: 140,
      minY: 95,
      maxX: 160,
      maxY: 105,
    });
  });
  it("frames and dry runs without any laser-enable command", () => {
    const shapes = [createShape("ellipse")];
    for (const job of [
      frameJob(shapes, machine),
      generateJob(shapes, machine, { dryRun: true }),
    ]) {
      expect(job.lines.some((line) => /^M[34]\b/.test(line))).toBe(false);
      // S is modal: it appears on a row's first move and must always be zero.
      const g1 = job.lines.filter((line) => line.startsWith("G1 "));
      expect(g1.some((line) => /\bS0$/.test(line))).toBe(true);
      expect(g1.some((line) => /\bS(?!0$)/.test(line))).toBe(false);
    }
  });
  it("rejects invalid numeric values, invalid passes and empty jobs", () => {
    const shape = createShape("rectangle");
    expect(generateJob([{ ...shape, x: 1 }], machine).clippedCount).toBe(1);
    expect(() => generateJob([{ ...shape, speed: NaN }], machine)).toThrow(
      "speed",
    );
    expect(() => generateJob([{ ...shape, passes: 1.5 }], machine)).toThrow(
      "whole",
    );
    expect(() => generateJob([shape], { ...machine, maxPower: 0 })).toThrow(
      "$30",
    );
    expect(() => generateJob([{ ...shape, visible: false }], machine)).toThrow(
      "enabled",
    );
    expect(() =>
      generateJob(
        [
          {
            ...shape,
            paths: [
              {
                closed: false,
                points: [
                  { x: NaN, y: 1 },
                  { x: 1, y: 2 },
                ],
              },
            ],
          },
        ],
        machine,
      ),
    ).toThrow("finite");
  });
  it("excludes hidden objects from bounds and output", () => {
    const shape = createShape("rectangle");
    expect(
      generateJob([shape, { ...shape, x: 1000, visible: false }], machine)
        .segmentCount,
    ).toBe(4);
  });
});
