import { describe, expect, it } from "vitest";
import {
  createPathShape,
  documentBounds,
  getLocalBounds,
  worldPaths,
} from "./geometry";
import { DEFAULT_MACHINE } from "./project";
import {
  fitSvgToMachine,
  measureSvg,
  placeSvg,
  type SvgPlacementOptions,
} from "./svg-layout";
import type { Shape } from "./types";

const options: SvgPlacementOptions = {
  scale: 1,
  rotation: 0,
  x: 10,
  y: 20,
  combine: false,
  name: "Imported artwork",
  speed: 900,
  power: 12,
  passes: 2,
};

function artwork(): Shape[] {
  return [
    {
      ...createPathShape(
        [
          {
            points: [
              { x: 0, y: 0 },
              { x: 20, y: 0 },
              { x: 20, y: 10 },
              { x: 0, y: 10 },
            ],
            closed: true,
          },
          {
            points: [
              { x: 2, y: 2 },
              { x: 6, y: 2 },
              { x: 6, y: 6 },
            ],
            closed: true,
          },
        ],
        "Body",
        "svg",
      ),
      x: 100,
      y: 50,
    },
    {
      ...createPathShape(
        [
          {
            points: [
              { x: 0, y: 0 },
              { x: 10, y: 0 },
            ],
            closed: false,
          },
        ],
        "Mark",
        "svg",
      ),
      x: 140,
      y: 50,
      rotation: 90,
      scaleX: 2,
    },
  ];
}

function points(shapes: Shape[]) {
  return shapes
    .flatMap((shape) => worldPaths(shape))
    .flatMap((path) => path.points);
}

describe("SVG artwork placement", () => {
  it("measures physical source coordinates, paths, holes and object transforms", () => {
    const result = measureSvg(artwork());
    expect(result.bounds).toEqual({
      minX: 100,
      minY: 50,
      maxX: 140,
      maxY: 70,
      width: 40,
      height: 20,
    });
    expect(result.pathCount).toBe(3);
    expect(result.pointCount).toBe(9);
    expect(result.closedPaths).toBe(2);
  });

  it("preserves units and relative positions at original size", () => {
    const source = artwork();
    const result = placeSvg(source, options);
    expect(documentBounds(result)).toEqual({
      minX: 10,
      minY: 20,
      maxX: 50,
      maxY: 40,
      width: 40,
      height: 20,
    });
    expect(result.map((shape) => shape.name)).toEqual(["Body", "Mark"]);
    points(source).forEach((point, index) => {
      expect(points(result)[index].x).toBeCloseTo(point.x - 90);
      expect(points(result)[index].y).toBeCloseTo(point.y - 30);
    });
    for (const shape of result) {
      expect(shape).toMatchObject({
        kind: "svg",
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        speed: 900,
        power: 12,
        passes: 2,
      });
      const local = getLocalBounds(shape);
      expect(local.minX + local.maxX).toBeCloseTo(0);
      expect(local.minY + local.maxY).toBeCloseTo(0);
    }
  });

  it("combines outlines without joining paths or changing their world positions", () => {
    const separate = placeSvg(artwork(), {
      ...options,
      scale: 1.5,
      rotation: 37,
    });
    const combined = placeSvg(artwork(), {
      ...options,
      scale: 1.5,
      rotation: 37,
      combine: true,
    });
    expect(combined).toHaveLength(1);
    expect(combined[0].name).toBe("Imported artwork");
    expect(combined[0].paths.map((path) => path.closed)).toEqual([
      true,
      true,
      false,
    ]);
    points(separate).forEach((point, index) => {
      expect(points(combined)[index].x).toBeCloseTo(point.x, 10);
      expect(points(combined)[index].y).toBeCloseTo(point.y, 10);
    });
  });

  it("uniformly scales and rotates the whole artwork around a shared pivot", () => {
    const source = artwork();
    const result = placeSvg(source, {
      ...options,
      scale: 2,
      rotation: 90,
      x: 7,
      y: 11,
    });
    const bounds = documentBounds(result);
    expect(bounds.minX).toBeCloseTo(7);
    expect(bounds.minY).toBeCloseTo(11);
    expect(bounds.width).toBeCloseTo(40);
    expect(bounds.height).toBeCloseTo(80);
    points(source).forEach((point, index) => {
      expect(points(result)[index].x).toBeCloseTo(7 + 2 * (70 - point.y));
      expect(points(result)[index].y).toBeCloseTo(11 + 2 * (point.x - 100));
    });
  });

  it("returns independent objects and points with fresh identities", () => {
    const source = artwork();
    const original = structuredClone(source);
    const result = placeSvg(source, options);
    const repeated = placeSvg(source, options);
    expect(
      new Set([...source, ...result, ...repeated].map((shape) => shape.id))
        .size,
    ).toBe(6);
    result[0].paths[0].points[0].x = -1000;
    result[0].paths[0].closed = false;
    result[0].name = "Changed";
    expect(source).toEqual(original);
    expect(repeated[0].paths[0].points[0].x).not.toBe(-1000);
  });

  it("fits artwork by enlarging or shrinking and centers it inside machine padding", () => {
    const fit = fitSvgToMachine(artwork(), DEFAULT_MACHINE);
    expect(fit).toEqual({ scale: 7, x: 10, y: 30 });
    expect(documentBounds(placeSvg(artwork(), { ...options, ...fit }))).toEqual(
      { minX: 10, minY: 30, maxX: 290, maxY: 170, width: 280, height: 140 },
    );
    expect(
      fitSvgToMachine(artwork(), { ...DEFAULT_MACHINE, width: 30, height: 30 }),
    ).toEqual({ scale: 0.25, x: 10, y: 12.5 });
  });

  it("places and fits horizontal and vertical paths with a zero-size axis", () => {
    for (const vertical of [false, true]) {
      const source = [
        createPathShape(
          [
            {
              points: [
                { x: 5, y: 5 },
                { x: vertical ? 5 : 25, y: vertical ? 25 : 5 },
              ],
              closed: false,
            },
          ],
          "Line",
          "svg",
        ),
      ];
      const fit = fitSvgToMachine(source, DEFAULT_MACHINE);
      expect(fit.scale).toBe(vertical ? 9 : 14);
      const bounds = documentBounds(placeSvg(source, { ...options, ...fit }));
      expect(bounds.width).toBeCloseTo(vertical ? 0 : 280);
      expect(bounds.height).toBeCloseTo(vertical ? 180 : 0);
      expect(bounds.minX).toBeCloseTo(vertical ? 150 : 10);
      expect(bounds.minY).toBeCloseTo(vertical ? 10 : 100);
    }
  });

  it("rejects empty, invalid and oversized source geometry", () => {
    expect(() => measureSvg([])).toThrow("no drawable");
    expect(() => placeSvg([], options)).toThrow("no drawable");
    expect(() => measureSvg([createPathShape([])])).toThrow(
      "at least one path",
    );
    expect(() =>
      measureSvg([
        createPathShape([
          {
            points: [
              { x: 1, y: 1 },
              { x: 1, y: 1 },
            ],
            closed: false,
          },
        ]),
      ]),
    ).toThrow("nonzero");
    expect(() =>
      measureSvg([
        createPathShape([
          {
            points: [
              { x: 0, y: 0 },
              { x: NaN, y: 1 },
            ],
            closed: false,
          },
        ]),
      ]),
    ).toThrow("coordinate");
    expect(() =>
      measureSvg(Array.from({ length: 2001 }, () => artwork()[0])),
    ).toThrow("2,000");
    expect(() =>
      measureSvg([
        createPathShape([
          {
            points: Array.from({ length: 200001 }, (_, i) => ({ x: i, y: 0 })),
            closed: false,
          },
        ]),
      ]),
    ).toThrow("200,000");
  });

  it.each([
    { scale: 0 },
    { scale: -1 },
    { scale: Infinity },
    { rotation: NaN },
    { x: Infinity },
    { y: NaN },
    { name: " " },
    { name: "x".repeat(501) },
    { speed: 0 },
    { speed: 60001 },
    { power: -1 },
    { power: 101 },
    { passes: 0 },
    { passes: 101 },
    { passes: 1.5 },
  ])("rejects invalid placement options %j", (invalid) => {
    expect(() => placeSvg(artwork(), { ...options, ...invalid })).toThrow();
  });

  it("rejects transformations whose otherwise finite values overflow", () => {
    expect(() =>
      placeSvg(artwork(), { ...options, scale: Number.MAX_VALUE }),
    ).toThrow("finite");
    expect(() =>
      measureSvg([{ ...artwork()[0], scaleX: Number.MAX_VALUE }]),
    ).toThrow("finite");
  });

  it("rejects invalid working areas and padding", () => {
    expect(() =>
      fitSvgToMachine(artwork(), { ...DEFAULT_MACHINE, width: 0 }),
    ).toThrow("Machine");
    expect(() =>
      fitSvgToMachine(artwork(), { ...DEFAULT_MACHINE, height: Infinity }),
    ).toThrow("Machine");
    expect(() => fitSvgToMachine(artwork(), DEFAULT_MACHINE, -1)).toThrow(
      "padding",
    );
    expect(() => fitSvgToMachine(artwork(), DEFAULT_MACHINE, NaN)).toThrow(
      "padding",
    );
    expect(() => fitSvgToMachine(artwork(), DEFAULT_MACHINE, 100)).toThrow(
      "padding",
    );
  });
});
