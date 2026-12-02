import { describe, it, expect } from "vitest";
import {
  DEFAULT_IMAGE,
  IMAGE_MODES,
  encodePixels,
  processRaster,
  rasterDimensions,
  rasterPaths,
} from "./raster";
import { createShape } from "./geometry";
import { createLayer, applyLayers, validateLayers } from "./layers";
import { generateJob } from "./gcode";
import { DEFAULT_MACHINE, validateShapes } from "./project";
import type { RasterImage, Shape } from "./types";
const image = (values: number[], width = values.length): RasterImage => ({
  id: "pixels",
  dataUrl: "data:image/png;base64,AAAA",
  width,
  height: values.length / width,
  gray: encodePixels(Uint8Array.from(values)),
});
function fixture(values = [0, 128, 255], width = values.length, height = 1) {
  const layer = {
    ...createLayer(),
    image: { ...DEFAULT_IMAGE, mode: "grayscale", dpi: 254 },
    power: 50,
    overscan: 1,
  };
  const shape: Shape = {
    ...createShape("rectangle", { width: width / 10, height: height / 10 }),
    kind: "image",
    x: 10,
    y: 10,
    image: image(values, width),
    layerId: layer.id,
  };
  return {
    shape,
    layer,
    job: () => generateJob(applyLayers([shape], [layer]), DEFAULT_MACHINE),
  };
}
describe("image pipeline", () => {
  it.each(IMAGE_MODES)(
    "%s preserves solid black and white and produces repeatable pixels",
    (mode) => {
      const s = { ...DEFAULT_IMAGE, mode };
      expect([...processRaster(image(Array(64).fill(0), 8), 8, 8, s)]).toEqual(
        Array(64).fill(0),
      );
      expect([
        ...processRaster(image(Array(64).fill(255), 8), 8, 8, s),
      ]).toEqual(Array(64).fill(255));
      const gradient = image(
          Array.from({ length: 256 }, (_, i) => i),
          16,
        ),
        a = processRaster(gradient, 16, 16, s),
        b = processRaster(gradient, 16, 16, s);
      expect(a).toEqual(b);
      if (mode !== "grayscale")
        expect([...a].every((v) => v === 0 || v === 255)).toBe(true);
    },
  );
  it("neutral grayscale is unchanged at native resolution; gamma, brightness, contrast and inversion have predictable direction", () => {
    const source = image([0, 64, 128, 192, 255]),
      s = { ...DEFAULT_IMAGE, mode: "grayscale" };
    expect([...processRaster(source, 5, 1, s)]).toEqual([0, 64, 128, 192, 255]);
    expect(processRaster(source, 5, 1, { ...s, gamma: 2 })[2]).toBeGreaterThan(
      128,
    );
    expect(
      processRaster(source, 5, 1, { ...s, brightness: 20 })[2],
    ).toBeGreaterThan(128);
    expect(processRaster(source, 5, 1, { ...s, contrast: 40 })[1]).toBeLessThan(
      64,
    );
    expect([...processRaster(source, 5, 1, { ...s, invert: true })]).toEqual([
      255, 191, 127, 63, 0,
    ]);
  });
  it("DPI resamples at physical size, including scale, without changing the shape", () => {
    const { shape, layer } = fixture();
    shape.scaleX = 2;
    shape.scaleY = 3;
    expect(rasterDimensions(shape, layer.image)).toEqual({
      width: 6,
      height: 3,
    });
    expect(rasterPaths(shape, layer.image).length).toBeGreaterThan(3);
    expect(() =>
      rasterDimensions({ ...shape, scaleX: 1e8 }, layer.image),
    ).toThrow("4 million");
  });
  it("validates image assets and output settings on import", () => {
    const { shape } = fixture();
    expect(validateShapes([shape])).toHaveLength(1);
    expect(() =>
      validateShapes([{ ...shape, image: { ...shape.image!, gray: "bad" } }]),
    ).toThrow("image");
    expect(() =>
      processRaster(shape.image!, 3, 1, { ...DEFAULT_IMAGE, gamma: 0 }),
    ).toThrow("gamma");
  });
  it("Floyd diffusion uses its weighted neighboring pixels", () => {
    expect([
      ...processRaster(image([100, 100, 100, 100], 2), 2, 2, {
        ...DEFAULT_IMAGE,
        serpentine: false,
      }),
    ]).toEqual([0, 255, 0, 0]);
  });
  it("removes dot mode safely when restoring old layers", () => {
    const restored = validateLayers([
      { ...createLayer(), mode: "dots", dotSpacing: 1, dotLength: 0.2 },
    ])[0];
    expect(restored.mode).toBe("trace");
    expect(restored.enabled).toBe(false);
    expect("dotLength" in restored).toBe(false);
  });
});
describe("raster and overscan G-code", () => {
  it("uses layer-scaled grayscale power and laser-off lead-in/out at engraving feed", () => {
    const { job } = fixture();
    const result = job();
    expect(result.lines.some((l) => l.includes(" S500"))).toBe(true);
    expect(result.lines.some((l) => / S249\.0/.test(l))).toBe(true);
    expect(
      result.lines.filter((l) => l.startsWith("G1 ") && l.endsWith(" S0")),
    ).toHaveLength(2);
    expect(result.bounds.width).toBeCloseTo(2.2, 3);
    expect(result.moves.filter((m) => m.travel).length).toBe(3);
  });
  it("keeps interior white pixels off without breaking the scanline", () => {
    const result = fixture([0, 255, 0]).job();
    expect(result.lines.filter((l) => l.startsWith("G0 "))).toHaveLength(1);
    expect(
      result.lines.filter((l) => l.startsWith("G1 ") && l.endsWith(" S0")),
    ).toHaveLength(3);
    expect(result.segmentCount).toBe(2);
  });
  it("alternates raster row direction, keeps image top at +Y and honors rotation", () => {
    const { shape, layer } = fixture([0, 0, 0, 0], 2, 2);
    const paths = rasterPaths(shape, layer.image);
    expect(paths[0].points[0].y).toBeGreaterThan(paths[1].points[0].y);
    expect(paths[0].points[0].x).toBeLessThan(paths[0].points[1].x);
    expect(paths[1].points[0].x).toBeGreaterThan(paths[1].points[1].x);
    const rotated = rasterPaths({ ...shape, rotation: 90 }, layer.image);
    expect(rotated[0].points[0].x).toBeCloseTo(rotated[0].points[1].x);
    expect(rotated[0].points[0].y).toBeLessThan(rotated[0].points[1].y);
  });
  it("rejects overscan outside bed, and preserves grayscale power when clipped", () => {
    const { shape, layer } = fixture([128, 128, 128]);
    shape.x = 0.05;
    expect(() =>
      generateJob(applyLayers([shape], [layer]), DEFAULT_MACHINE),
    ).toThrow("overscan");
    layer.overscan = 0;
    const result = generateJob(applyLayers([shape], [layer]), DEFAULT_MACHINE);
    expect(result.clippedCount).toBe(1);
    expect(result.lines.some((l) => / S249\.0/.test(l))).toBe(true);
    expect(result.moves.every((m) => m.to.x >= 0 && m.to.y >= 0)).toBe(true);
  });
  it("dry-run images contain no laser-on commands and all feed moves have S0", () => {
    const { shape, layer } = fixture();
    const result = generateJob(applyLayers([shape], [layer]), DEFAULT_MACHINE, {
      dryRun: true,
    });
    expect(result.lines.some((l) => /^M[34]/.test(l))).toBe(false);
    const g1 = result.lines.filter((l) => l.startsWith("G1 "));
    expect(g1.some((l) => l.endsWith(" S0"))).toBe(true);
    expect(g1.some((l) => /\bS(?!0$)/.test(l))).toBe(false);
  });
  it("adds overscan to hatch rows but never to simple line tracing", () => {
    const layer = {
      ...createLayer(),
      mode: "fill" as const,
      overscan: 2,
      spacing: 1,
    };
    const shape = {
      ...createShape("rectangle", { width: 10, height: 2 }),
      x: 20,
      y: 20,
      layerId: layer.id,
    };
    const fill = generateJob(applyLayers([shape], [layer]), DEFAULT_MACHINE);
    expect(fill.bounds.width).toBe(14);
    const trace = generateJob(
      applyLayers([shape], [{ ...layer, mode: "trace" }]),
      DEFAULT_MACHINE,
    );
    expect(trace.bounds.width).toBe(10);
  });
  it("white images produce no engraving instead of an accidental outline", () => {
    expect(() => fixture([255, 255]).job()).toThrow(
      "No enabled engraving paths",
    );
  });
});
