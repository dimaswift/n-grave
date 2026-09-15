import { describe, it, expect } from "vitest";
import {
  createShape,
  getShapeParameters,
  regenerateShape,
  shapeBounds,
} from "./geometry";
import { validateShapes } from "./project";
describe("dynamic shape parameters", () => {
  it("regenerates gear teeth while retaining physical dimensions, position, settings and ID", () => {
    const s = {
      ...createShape("gear", {
        radius: 25,
        teeth: 16,
        toothDepth: 4,
        holeDiameter: 8,
      }),
      scaleX: 2,
      scaleY: 2,
      x: 80,
      y: 40,
      rotation: 25,
      power: 13,
    };
    const next = regenerateShape(s, { teeth: 32 });
    expect(next.id).toBe(s.id);
    expect(next.x).toBe(80);
    expect(next.y).toBe(40);
    expect(next.rotation).toBe(25);
    expect(next.power).toBe(13);
    expect(next.paths[0].points).toHaveLength(128);
    expect(next.paths).toHaveLength(2);
    expect(getShapeParameters(next)).toEqual({
      radius: 50,
      teeth: 32,
      toothDepth: 8,
      holeDiameter: 16,
    });
    expect(getShapeParameters(s).teeth).toBe(16);
  });
  it("supports exact ellipse dimensions and a circular diameter", () => {
    const s = createShape("ellipse");
    const next = regenerateShape(s, { width: 45, height: 20 });
    expect(shapeBounds(next).width).toBeCloseTo(45);
    expect(shapeBounds(next).height).toBeCloseTo(20);
    const circle = regenerateShape(next, { width: 32, height: 32 });
    expect(shapeBounds(circle).width).toBeCloseTo(32);
    expect(shapeBounds(circle).height).toBeCloseTo(32);
  });
  it("infers legacy gear and spiral parameters and preserves saved metadata", () => {
    const gear = {
      ...createShape("gear", { teeth: 24 }),
      parameters: undefined,
    };
    expect(getShapeParameters(gear).teeth).toBe(24);
    const spiral = {
      ...createShape("spiral", { turns: 7 }),
      parameters: undefined,
    };
    expect(getShapeParameters(spiral).turns).toBeCloseTo(7, 1);
    const guide = {
      ...createShape("guide", { width: 100, height: 60 }),
      machineId: "default",
      locked: true,
      dimmed: true,
    };
    expect(validateShapes(JSON.parse(JSON.stringify([guide])))[0]).toEqual(
      guide,
    );
  });
  it("rejects impossible tooth roots and center holes", () => {
    expect(() => createShape("gear", { radius: 10, toothDepth: 11 })).toThrow(
      "Tooth depth",
    );
    expect(() =>
      createShape("gear", { radius: 10, toothDepth: 2, holeDiameter: 17 }),
    ).toThrow("Center hole");
  });
});
