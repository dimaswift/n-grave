/// <reference types="node" />
// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { documentBounds, worldPaths } from "./geometry";
import { importSvg, parseSvg } from "./svg";
const svg = (
  body: string,
  attrs = 'width="100mm" height="80mm" viewBox="0 0 100 80"',
) => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const expectBounds = (
  shapes: ReturnType<typeof importSvg>,
  expected: Record<string, number>,
) => {
  const actual = documentBounds(shapes);
  for (const [key, value] of Object.entries(expected))
    expect(actual[key as keyof typeof actual]).toBeCloseTo(value, 7);
};
describe("SVG outline import", () => {
  it.each([
    ["public/samples/rosette-plate.svg", 120, 80, 11, 13],
    ["examples/curves.svg", 100, 80, 2, 2],
  ])("imports the actual %s fixture", (file, width, height, count, paths) => {
    const result = parseSvg(
      readFileSync(`${process.cwd()}/${file}`, "utf8"),
    );
    expect(result.width).toBeCloseTo(Number(width));
    expect(result.height).toBeCloseTo(Number(height));
    expect(result.shapes).toHaveLength(Number(count));
    expect(result.pathCount).toBe(Number(paths));
    expect(result.warnings).toEqual([]);
    expect(
      result.shapes
        .flatMap((shape) => worldPaths(shape))
        .flatMap((path) => path.points)
        .every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
    ).toBe(true);
  });
  it("bounds C/S/Q/T flattening error under a nonuniform, skewed transform", () => {
    const result = parseSvg(
      svg(
        '<path fill="none" stroke="black" transform="matrix(0.3 0.1 0.2 0.8 10 20)" d="M0 0 C0 80 80 -80 80 0 S160 80 160 0 Q200 -60 240 0 T320 0"/>',
        'width="160mm" height="160mm" viewBox="0 0 160 160"',
      ),
    );
    const points = worldPaths(result.shapes[0])[0].points;
    const distanceToPath = (point: { x: number; y: number }) =>
      Math.min(
        ...points.slice(1).map((end, i) => {
          const start = points[i],
            dx = end.x - start.x,
            dy = end.y - start.y;
          const t = Math.max(
            0,
            Math.min(
              1,
              ((point.x - start.x) * dx + (point.y - start.y) * dy) /
                (dx * dx + dy * dy),
            ),
          );
          return Math.hypot(
            point.x - start.x - t * dx,
            point.y - start.y - t * dy,
          );
        }),
      );
    const controls = [
      [
        [0, 0],
        [0, 80],
        [80, -80],
        [80, 0],
      ],
      [
        [80, 0],
        [80, 80],
        [160, 80],
        [160, 0],
      ],
      [
        [160, 0],
        [200, -60],
        [240, 0],
      ],
      [
        [240, 0],
        [280, 60],
        [320, 0],
      ],
    ];
    for (const curve of controls)
      for (let i = 0; i <= 100; i++) {
        const t = i / 100,
          u = 1 - t;
        const weights =
          curve.length === 4
            ? [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3]
            : [u * u, 2 * u * t, t * t];
        const x = curve.reduce(
          (sum, p, index) => sum + p[0] * weights[index],
          0,
        );
        const y = curve.reduce(
          (sum, p, index) => sum + p[1] * weights[index],
          0,
        );
        expect(
          distanceToPath({
            x: 0.3 * x + 0.2 * y + 10,
            y: 160 - (0.1 * x + 0.8 * y + 20),
          }),
        ).toBeLessThanOrEqual(0.080001);
      }
    for (let i = 1; i < points.length; i++)
      expect(
        Math.hypot(
          points[i].x - points[i - 1].x,
          points[i].y - points[i - 1].y,
        ),
      ).toBeLessThanOrEqual(1.000001);
    expect(result.pathCount).toBe(1);
    expect(points[0].x).toBeCloseTo(10);
    expect(points.at(-1)?.x).toBeCloseTo(106);
  });
  it("preserves a collinear cubic that reverses twice and ends at its starting point", () => {
    const result = parseSvg(
      svg('<path fill="none" stroke="black" d="M0 0C1000 0 -1000 0 0 0Z"/>'),
    );
    const bounds = documentBounds(result.shapes);
    expect(bounds.minX).toBeCloseTo((-1000 * Math.sqrt(3)) / 6, 1);
    expect(bounds.maxX).toBeCloseTo((1000 * Math.sqrt(3)) / 6, 1);
    expect(result.shapes[0].paths[0].closed).toBe(true);
    expect(result.pointCount).toBeGreaterThan(1000);
  });
  it("preserves physical units, nested transforms and a bottom-left machine origin", () => {
    const shapes = importSvg(
      svg(
        '<g transform="translate(10 20)"><g transform="scale(2)"><rect x="0" y="0" width="10" height="5"/></g></g>',
      ),
    );
    const b = documentBounds(shapes);
    expect(b.minX).toBeCloseTo(10);
    expect(b.minY).toBeCloseTo(50);
    expect(b.width).toBeCloseTo(20);
    expect(b.height).toBeCloseTo(10);
  });
  it("scales px at 96 DPI and applies default viewBox meet alignment", () => {
    expect(
      documentBounds(
        importSvg(
          svg('<rect width="96" height="96"/>', 'width="96" height="96"'),
        ),
      ).width,
    ).toBeCloseTo(25.4);
    const b = documentBounds(
      importSvg(
        svg(
          '<rect width="10" height="10"/>',
          'width="100mm" height="80mm" viewBox="0 0 10 10"',
        ),
      ),
    );
    expect(b.minX).toBeCloseTo(10);
    expect(b.width).toBeCloseTo(80);
  });
  it("separates disjoint subpaths and retains explicit close commands", () => {
    const paths = worldPaths(
      importSvg(svg('<path d="M10 10 L20 10 L20 20 Z M40 40 L50 40"/>'))[0],
    );
    expect(paths).toHaveLength(2);
    expect(paths[0].closed).toBe(true);
    expect(paths[1].closed).toBe(false);
    expect(paths[1].points[0].x).toBeCloseTo(40);
  });
  it("flattens arcs, curves and rounded rectangles without losing endpoints", () => {
    const shapes = importSvg(
      svg(
        '<circle cx="25" cy="25" r="10"/><path d="M10 50 C20 20 50 80 60 50"/><rect x="70" y="10" width="20" height="20" rx="3"/>',
      ),
    );
    expect(shapes).toHaveLength(3);
    expect(shapes[0].paths[0].points.length).toBeGreaterThan(60);
    const circle = documentBounds([shapes[0]]);
    expect(circle.width).toBeCloseTo(20, 1);
    expect(circle.height).toBeCloseTo(20, 1);
    const curve = worldPaths(shapes[1])[0];
    expect(curve.points[0].x).toBeCloseTo(10);
    expect(curve.points.at(-1)?.x).toBeCloseTo(60);
  });
  it("rejects unsupported visible features with actionable errors and never injects markup", () => {
    for (const body of [
      "<text>Hello</text>",
      '<image href="https://example.com/x.png"/>',
      '<use href="#a"/>',
      '<path clip-path="url(#clip)" d="M0 0L10 10"/>',
      "<style>path{transform:scale(2)}</style>",
    ])
      expect(() => importSvg(svg(body))).toThrow("supported");
    expect(() =>
      importSvg(svg('<path d="M0 0L10 10"/>', 'width="100%" height="80mm"')),
    ).toThrow("percentage");
    expect(document.querySelector("svg")).toBeNull();
  });
  it("ignores hidden shapes and nonrendered definitions", () => {
    expect(
      importSvg(
        svg(
          '<defs><path id="unused" d="M0 0L100 100"/></defs><rect display="none" width="20" height="20"/><line stroke="black" x1="10" y1="10" x2="20" y2="20"/>',
        ),
      ),
    ).toHaveLength(1);
  });
  it("reports document dimensions, title and actual imported path/point counts", () => {
    const result = parseSvg(
      svg(
        '<title>Gear plate</title><rect width="10" height="20"/><path d="M20 20L30 20M40 20L50 20"/>',
      ),
    );
    expect(result).toMatchObject({
      width: 100,
      height: 80,
      title: "Gear plate",
      pathCount: 3,
      pointCount: 8,
      warnings: [],
    });
    expect(result.shapes).toHaveLength(2);
  });
  it("keeps explicit move boundaries even when consecutive subpaths touch", () => {
    const paths = worldPaths(
      importSvg(svg('<path d="M10 10L20 20M20 20L30 10m0 0l10 10"/>'))[0],
    );
    expect(paths).toHaveLength(3);
    expect(
      paths.every((path) => path.points.length === 2 && !path.closed),
    ).toBe(true);
    expect(paths[1].points[0]).toEqual(paths[0].points[1]);
    expect(paths[2].points[1].x).toBeCloseTo(40);
  });
  it("preserves implicit line commands and relative moves after closing", () => {
    const paths = worldPaths(
      importSvg(svg('<path d="m10 10 10 0 0 10z m30 20 5 0"/>'))[0],
    );
    expect(paths).toHaveLength(2);
    expect(paths[0].closed).toBe(true);
    expect(paths[0].points).toHaveLength(3);
    expect(paths[1].points[0]).toMatchObject({ x: 40, y: 50 });
    expect(paths[1].points[1]).toMatchObject({ x: 45, y: 50 });
  });
  it("handles compact arc flags, degenerate arcs and smooth relative curves", () => {
    const paths = worldPaths(
      importSvg(
        svg(
          '<path d="M10 20a10 10 0 0110 10A0 5 0 0 0 30 30a5 5 0 0 0 0 0q5 0 5 5t5 5c0 1 1 2 2 2s2 1 3 2"/>',
        ),
      )[0],
    );
    expect(paths).toHaveLength(1);
    expect(paths[0].points.at(-1)?.x).toBeCloseTo(45);
    expect(paths[0].points.at(-1)?.y).toBeCloseTo(36);
    expect(
      paths[0].points.every(
        (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
      ),
    ).toBe(true);
  });
  it("applies inherited paint and distinguishes hidden visibility from display suppression", () => {
    const result = parseSvg(
      svg(
        '<g fill="none"><rect width="10" height="10"/><rect id="stroke" x="20" width="10" height="10" stroke="black"/><g visibility="hidden"><rect width="5" height="5"/><rect id="visible" width="3" height="3" visibility="visible"/></g></g><g display="none"><rect width="20" height="20" display="inline"/></g><g opacity="0"><rect width="20" height="20" opacity="1"/></g>',
      ),
    );
    expect(result.shapes.map((shape) => shape.name)).toEqual(["stroke"]);
    const visible = parseSvg(
      svg(
        '<g visibility="hidden"><rect width="5" height="5"/><rect id="visible" width="3" height="3" visibility="visible"/></g>',
      ),
    );
    expect(visible.shapes.map((shape) => shape.name)).toEqual(["visible"]);
  });
  it("applies class, ID, tag and inline styles with specificity and important", () => {
    const result = parseSvg(
      svg(
        '<style>rect { fill:none } .cut {stroke:black} #hidden {display:none !important} g > .inherited {fill:black} .off {stroke:none !important}</style><rect class="cut" id="cut" width="5" height="5"/><rect id="hidden" width="5" height="5" style="display:inline;fill:black"/><g><rect class="inherited" width="5" height="5"/></g><rect class="cut off" width="5" height="5" style="stroke:red"/>',
      ),
    );
    expect(result.shapes).toHaveLength(2);
    expect(result.shapes[0].name).toBe("cut");
    expect(result.warnings).toEqual([]);
  });
  it("does not import transparent/no-paint shapes or unstroked lines", () => {
    const result = parseSvg(
      svg(
        '<rect width="2" height="2"/><rect width="2" height="2" fill="none" stroke="none"/><rect width="2" height="2" fill="transparent"/><rect width="2" height="2" fill-opacity="0%"/><rect width="2" height="2" style="fill:rgba(0,0,0,0)"/><line x2="10" y2="10"/><line x2="10" y2="10" stroke="red" stroke-width="0"/>',
      ),
    );
    expect(result.shapes).toHaveLength(1);
  });
  it("resolves local use references with nested transforms and instance styles", () => {
    const result = parseSvg(
      svg(
        '<defs><g id="piece"><rect width="10" height="5"/></g></defs><use href="#piece" id="copy" x="5" y="10" transform="translate(10 0) scale(2)"/><use href="#piece" x="60" fill="none"/>',
      ),
    );
    expect(result.shapes).toHaveLength(1);
    expect(result.shapes[0].name).toBe("copy");
    expectBounds(result.shapes, { minX: 20, minY: 50, width: 20, height: 10 });
  });
  it("supports xlink references and symbol viewBoxes with per-instance dimensions", () => {
    const result = parseSvg(
      svg(
        '<defs><symbol id="tile" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol></defs><use xlink:href="#tile" x="10" y="20" width="30" height="20"/>',
        'xmlns:xlink="http://www.w3.org/1999/xlink" width="100mm" height="80mm" viewBox="0 0 100 80"',
      ),
    );
    expect(result.shapes).toHaveLength(1);
    expectBounds(result.shapes, { minX: 15, minY: 40, width: 20, height: 20 });
  });
  it("returns supported geometry alongside actionable warnings for skipped artwork", () => {
    const result = parseSvg(
      svg(
        '<rect id="kept" width="10" height="10"/><text>Label</text><image href="https://example.test/image.png"/><g clip-path="url(#clip)"><rect width="50" height="50"/></g><rect width="20" height="20" style="transform:scale(2)"/>',
      ),
    );
    expect(result.shapes.map((shape) => shape.name)).toEqual(["kept"]);
    expect(result.warnings).toHaveLength(4);
    expect(result.warnings.join(" ")).toMatch(/text.*image.*clip-path.*CSS/s);
    expect(document.querySelector("svg, image, style")).toBeNull();
  });
  it("skips elements affected by CSS geometry while importing unaffected classes", () => {
    const result = parseSvg(
      svg(
        '<style>.shifted {transform:translateX(10px)}</style><rect id="kept" width="5" height="5"/><rect class="shifted" width="5" height="5"/>',
      ),
    );
    expect(result.shapes.map((shape) => shape.name)).toEqual(["kept"]);
    expect(result.warnings[0]).toContain("CSS geometry");
  });
  it("skips legacy clipping, mask-image and marker effects", () => {
    const result = parseSvg(
      svg(
        '<rect width="2" height="2"/><svg width="10" height="10" clip="rect(0,5,5,0)"><rect width="10" height="10"/></svg><rect width="5" height="5" style="mask-image:url(#mask)"/><path d="M0 0L5 5" style="marker:url(#dot)"/>',
      ),
    );
    expect(result.shapes).toHaveLength(1);
    expect(result.warnings).toHaveLength(3);
  });
  it("skips missing, external and circular use references without fetching resources", () => {
    const result = parseSvg(
      svg(
        '<rect width="2" height="2"/><defs><g id="loop"><use href="#loop"/></g></defs><use href="#missing"/><use href="https://example.test/path.svg#art"/><use href="#loop"/>',
      ),
    );
    expect(result.shapes).toHaveLength(1);
    expect(result.warnings.join(" ")).toMatch(/not found.*external.*circular/s);
  });
  it("skips geometry crossing an implicit nested viewport instead of engraving unclipped artwork", () => {
    const result = parseSvg(
      svg(
        '<svg x="10" y="20" width="20" height="20" viewBox="0 0 10 10"><rect id="inside" width="5" height="5"/><rect id="clipped" x="8" width="5" height="5"/></svg>',
      ),
    );
    expect(result.shapes.map((shape) => shape.name)).toEqual(["inside"]);
    expectBounds(result.shapes, { minX: 10, minY: 50, width: 10, height: 10 });
    expect(result.warnings[0]).toContain("clipped SVG/symbol viewport");
  });
  it("allows an explicitly visible nested viewport overflow", () => {
    const result = parseSvg(
      svg(
        '<svg width="10" height="10" overflow="visible"><rect x="8" width="10" height="5"/></svg>',
      ),
    );
    expect(result.shapes).toHaveLength(1);
    expect(result.warnings).toHaveLength(0);
  });
  it("clips an explicitly hidden root viewport and keeps ordinary page overflow visible", () => {
    const body =
      '<rect id="inside" width="5" height="5"/><rect id="outside" x="-5" width="10" height="10"/>';
    expect(parseSvg(svg(body)).shapes).toHaveLength(2);
    const clipped = parseSvg(
      svg(
        body,
        'width="100mm" height="80mm" viewBox="0 0 100 80" overflow="hidden"',
      ),
    );
    expect(clipped.shapes.map((shape) => shape.name)).toEqual(["inside"]);
    expect(clipped.warnings).toHaveLength(1);
  });
  it("matches use styles within each reference scope without inheriting source ancestors", () => {
    const result = parseSvg(
      svg(
        '<style>defs .edge{display:none} g > .edge{stroke:black;fill:none}</style><defs><g id="tile"><path class="edge" d="M0 0L5 5"/></g></defs><use href="#tile"/>',
      ),
    );
    expect(result.shapes).toHaveLength(1);
    expect(result.warnings).toHaveLength(0);
  });
  it("skips unresolved CSS paint variables and continues with supported shapes", () => {
    const result = parseSvg(
      svg(
        '<rect width="2" height="2"/><rect width="2" height="2" style="fill:var(--ink)"/>',
      ),
    );
    expect(result.shapes).toHaveLength(1);
    expect(result.warnings[0]).toContain("CSS variables");
  });
  it("warns that stroke dashes become continuous outlines", () => {
    const result = parseSvg(
      svg(
        '<path fill="none" stroke="black" stroke-dasharray="2 3" d="M0 0L10 10"/>',
      ),
    );
    expect(result.pathCount).toBe(1);
    expect(result.warnings[0]).toContain("continuous centerline");
  });
  it("bounds expanded shape and command counts", () => {
    expect(() =>
      parseSvg(svg('<rect width="1" height="1"/>'.repeat(2001))),
    ).toThrow("2,000 shapes");
    expect(() =>
      parseSvg(svg(`<path d="M0 0${"L1 1".repeat(100001)}"/>`)),
    ).toThrow("100,000 commands");
  });
  it("rejects move-only and zero-length geometry as empty artwork", () => {
    for (const body of [
      '<path d="M0 0"/>',
      '<path d="M0 0L0 0"/>',
      '<g transform="scale(0)"><rect width="10" height="10"/></g>',
    ])
      expect(() => parseSvg(svg(body))).toThrow(
        "No supported visible vector paths",
      );
  });
  it("infers a missing physical dimension from viewBox proportions", () => {
    const result = parseSvg(
      svg('<rect width="20" height="10"/>', 'width="4cm" viewBox="0 0 20 10"'),
    );
    expect(result.width).toBeCloseTo(40);
    expect(result.height).toBeCloseTo(20);
    expect(documentBounds(result.shapes).width).toBeCloseTo(40);
  });
  it("honors none alignment, nonzero viewBox origin and SVG transform order", () => {
    const result = parseSvg(
      svg(
        '<rect x="10" y="20" width="10" height="10"/>',
        'width="100mm" height="80mm" viewBox="10 20 20 20" preserveAspectRatio="none"',
      ),
    );
    expectBounds(result.shapes, { minX: 0, minY: 40, width: 50, height: 40 });
  });
  it("rejects malformed paths, unsupported CSS and excessive nested references", () => {
    for (const data of [
      "L0 0L1 1",
      "M0 0L",
      "M0 0A1 1 0 2 0 2 2",
      "M0 0L1 1x2 2",
      "M0 0L1e309 1",
    ])
      expect(() => parseSvg(svg(`<path d="${data}"/>`))).toThrow();
    expect(() =>
      parseSvg(
        svg(
          '<style>@import url(https://example.test/style.css);</style><rect width="1" height="1"/>',
        ),
      ),
    ).toThrow("not supported");
    expect(() =>
      parseSvg(
        svg(
          `${"<g>".repeat(66)}<rect width="1" height="1"/>${"</g>".repeat(66)}`,
        ),
      ),
    ).toThrow("nesting");
  });
});
