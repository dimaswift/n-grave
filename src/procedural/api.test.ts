import { describe, expect, it } from "vitest";
import { executeProcedural } from "./runtime";
import { examples, validateProceduralOutput } from "./api";
import { worldPaths } from "../core/geometry";
describe("procedural geometry API", () => {
  it("runs each shipped example and preserves API coordinates", () => {
    for (const example of examples)
      expect(
        validateProceduralOutput(executeProcedural(example.code)).length,
      ).toBeGreaterThan(0);
    const shapes = validateProceduralOutput(
      executeProcedural(
        'rect(10, 20, 40, 30); path([[0, 0], [10, 10]], {name:"Diagonal"});',
      ),
    );
    expect(worldPaths(shapes[0])[0].points[0]).toEqual({ x: 10, y: 20 });
    expect(shapes[1].name).toBe("Diagonal");
  });
  it("rejects invalid generated coordinates, oversized output and empty programs", () => {
    expect(() => executeProcedural("path([[NaN,0],[1,1]])")).toThrow("finite");
    expect(() => executeProcedural("circle(0,0,-5)")).toThrow("positive");
    expect(() => executeProcedural("gear({teeth:3.5})")).toThrow("whole");
    expect(() => executeProcedural("path(Array(100001).fill([0,0]))")).toThrow(
      "100,000",
    );
    expect(() => executeProcedural("const a = 1;")).toThrow("No shapes");
    expect(() =>
      validateProceduralOutput([
        {
          name: "bad",
          paths: [
            {
              points: [
                { x: Infinity, y: 1 },
                { x: 0, y: 0 },
              ],
              closed: false,
            },
          ],
        },
      ]),
    ).toThrow("finite");
  });
});

it("includes circle extrema so requested diameters remain exact in the inspector", () => {
  const shape = validateProceduralOutput(
    executeProcedural("circle(40,40,12);"),
  )[0];
  const points = worldPaths(shape)[0].points;
  expect(
    Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x)),
  ).toBeCloseTo(24, 10);
  expect(
    Math.max(...points.map((p) => p.y)) - Math.min(...points.map((p) => p.y)),
  ).toBeCloseTo(24, 10);
});
