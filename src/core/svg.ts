import { svgPathProperties } from "svg-path-properties";
import { boundsOfPoints, createPathShape } from "./geometry";
import type { Point, Shape, ShapePath } from "./types";

type Matrix = [number, number, number, number, number, number];
const identity: Matrix = [1, 0, 0, 1, 0, 0];
const PX = 25.4 / 96,
  MAX_POINTS = 100000,
  TOLERANCE_MM = 0.08;
export interface SvgImportResult {
  shapes: Shape[];
  /** SVG document dimensions in millimeters, before placement or resizing. */
  width: number;
  height: number;
  title: string | null;
  warnings: string[];
  pointCount: number;
  pathCount: number;
}

type Style = Record<string, string>;
type CssDeclaration = { name: string; value: string; important: boolean };
type CssRule = {
  selector: string;
  specificity: number;
  declarations: CssDeclaration[];
};
const inheritedProperties = new Set([
  "fill",
  "stroke",
  "visibility",
  "fill-opacity",
  "stroke-opacity",
  "stroke-width",
  "stroke-dasharray",
  "marker-start",
  "marker-mid",
  "marker-end",
  "marker",
]);
const defaults: Style = {
  fill: "black",
  stroke: "none",
  visibility: "visible",
  opacity: "1",
  display: "inline",
  "fill-opacity": "1",
  "stroke-opacity": "1",
  "stroke-width": "1",
  "stroke-dasharray": "none",
  "clip-path": "none",
  clip: "auto",
  mask: "none",
  "mask-image": "none",
  filter: "none",
  "marker-start": "none",
  "marker-mid": "none",
  "marker-end": "none",
  marker: "none",
  overflow: "visible",
};
const unsupportedCssGeometry =
  /^(?:all|transform(?:-.+)?|translate|rotate|scale|x|y|width|height|d|cx|cy|r|rx|ry|offset(?:-.+)?|animation(?:-.+)?)$/;
const effectProperties = [
  "clip-path",
  "clip",
  "mask",
  "mask-image",
  "filter",
  "marker-start",
  "marker-mid",
  "marker-end",
  "marker",
];

function declarations(text: string): CssDeclaration[] {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(";")
    .flatMap((part) => {
      const colon = part.indexOf(":");
      if (colon < 0) return [];
      const name = part.slice(0, colon).trim().toLowerCase();
      const raw = part.slice(colon + 1).trim();
      const important = /\s*!important\s*$/i.test(raw);
      return [
        {
          name,
          value: raw.replace(/\s*!important\s*$/i, "").trim(),
          important,
        },
      ];
    });
}

/** Read a deliberately small, inert CSS subset used by common SVG exporters. */
function styleRules(root: Element): CssRule[] {
  const rules: CssRule[] = [];
  for (const element of root.querySelectorAll("style")) {
    if (
      element.getAttribute("media") &&
      element.getAttribute("media") !== "all"
    )
      throw new Error(
        "SVG conditional CSS is not supported. Export presentation attributes or plain paths.",
      );
    const css = (element.textContent || "").replace(/\/\*[\s\S]*?\*\//g, "");
    let consumed = 0;
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (css.slice(consumed, match.index).trim())
        throw new Error(
          "SVG nested CSS and external style rules are not supported.",
        );
      const values = declarations(match[2]);
      for (const selector of match[1].split(",").map((item) => item.trim())) {
        // Tag, class, ID, compound, descendant and direct-child selectors.
        if (
          !/^(?:\*|[a-zA-Z_][\w-]*)?(?:[.#][\w-]+)*(?:\s*(?:>|\s)\s*(?:\*|[a-zA-Z_][\w-]*)?(?:[.#][\w-]+)*)*$/.test(
            selector,
          ) ||
          !selector ||
          selector.includes("@") ||
          /^>|>$|>\s*>/.test(selector)
        )
          throw new Error(
            "This SVG uses CSS selectors or rules that are not supported. Export simple class/ID styles or presentation attributes.",
          );
        rules.push({
          selector,
          declarations: values,
          specificity:
            (selector.match(/#/g)?.length || 0) * 10000 +
            (selector.match(/\./g)?.length || 0) * 100 +
            (selector.match(/(?:^|[\s>])[a-zA-Z_][\w-]*/g)?.length || 0),
        });
        if (rules.length > 2000)
          throw new Error(
            "SVG contains too many CSS rules. Simplify it before importing.",
          );
      }
      consumed = match.index! + match[0].length;
    }
    if (css.slice(consumed).trim())
      throw new Error(
        "SVG nested CSS and external style rules are not supported.",
      );
  }
  return rules;
}

function computedStyle(
  element: Element,
  parent: Style,
  rules: CssRule[],
  ancestors: Element[],
  nestedViewport: boolean,
): Style {
  const selected = new Map<string, { value: string; priority: number }>();
  const set = (name: string, value: string, priority: number) => {
    if (priority >= (selected.get(name)?.priority ?? -1))
      selected.set(name, { value, priority });
  };
  for (const name of Object.keys(defaults)) {
    const value = element.getAttribute(name);
    if (value !== null) set(name, value.trim(), 0);
  }
  for (const rule of rules) {
    const tokens = rule.selector.match(/[^\s>]+|>/g) || [];
    if (!element.matches(tokens.pop()!)) continue;
    let ancestorIndex = ancestors.length - 1,
      matches = true;
    while (tokens.length) {
      const direct = tokens[tokens.length - 1] === ">";
      if (direct) tokens.pop();
      const selector = tokens.pop()!;
      if (!direct)
        while (
          ancestorIndex >= 0 &&
          !ancestors[ancestorIndex].matches(selector)
        )
          ancestorIndex--;
      if (ancestorIndex < 0 || !ancestors[ancestorIndex--].matches(selector)) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;
    for (const declaration of rule.declarations)
      set(
        declaration.name,
        declaration.value,
        1 + rule.specificity + (declaration.important ? 1e9 : 0),
      );
  }
  for (const declaration of declarations(element.getAttribute("style") || ""))
    set(
      declaration.name,
      declaration.value,
      1e8 + (declaration.important ? 1e9 : 0),
    );
  const result: Style = {
    ...defaults,
    overflow:
      element.localName === "symbol" ||
      (element.localName === "svg" && nestedViewport)
        ? "hidden"
        : defaults.overflow,
  };
  for (const name of inheritedProperties)
    result[name] = parent[name] ?? defaults[name];
  for (const [name, entry] of selected) {
    const value = entry.value.toLowerCase();
    result[name] =
      value === "inherit" ||
      (value === "unset" && inheritedProperties.has(name))
        ? (parent[name] ?? defaults[name])
        : value === "initial" || value === "unset"
          ? (defaults[name] ?? "")
          : entry.value;
  }
  return result;
}

/** Normalize relative moves before splitting: equal-coordinate M commands still lift the laser. */
function pathSubpaths(data: string): string[] {
  const chunks: string[] = [];
  let index = 0,
    command = "",
    current: Point = { x: 0, y: 0 },
    start = current;
  let chunk: string[] = [];
  let count = 0;
  const skip = () => {
    while (/[\s,]/.test(data[index] ?? "") && index < data.length) index++;
  };
  const read = (flag = false) => {
    skip();
    const match = data
      .slice(index)
      .match(flag ? /^[01]/ : /^[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][+-]?\d+)?/);
    if (!match)
      throw new Error("An SVG path has malformed commands or arc flags.");
    index += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value) || Math.abs(value) > 1e8)
      throw new Error("An SVG path has invalid or excessive coordinates.");
    return value;
  };
  while (true) {
    skip();
    if (index >= data.length) break;
    if (/[a-zA-Z]/.test(data[index])) command = data[index++];
    else if (!command) throw new Error("An SVG path has malformed commands.");
    const upper = command.toUpperCase(),
      relative = command !== upper;
    const arity: Record<string, number> = {
      M: 2,
      L: 2,
      H: 1,
      V: 1,
      C: 6,
      S: 4,
      Q: 4,
      T: 2,
      A: 7,
      Z: 0,
    };
    if (!(upper in arity) || (!chunk.length && upper !== "M"))
      throw new Error(
        "An SVG path must begin with a move command and use supported path commands.",
      );
    if (++count > MAX_POINTS)
      throw new Error(
        "SVG path exceeds 100,000 commands. Simplify it before importing.",
      );
    if (upper === "Z") {
      chunk.push("Z");
      current = { ...start };
      command = "";
      continue;
    }
    const args = Array.from({ length: arity[upper] }, (_, i) =>
      read(upper === "A" && (i === 3 || i === 4)),
    );
    if (upper === "H") {
      current = { x: args[0] + (relative ? current.x : 0), y: current.y };
      chunk.push(`L${current.x} ${current.y}`);
      continue;
    }
    if (upper === "V") {
      current = { x: current.x, y: args[0] + (relative ? current.y : 0) };
      chunk.push(`L${current.x} ${current.y}`);
      continue;
    }
    if (relative)
      for (let i = upper === "A" ? 5 : 0; i < args.length; i += 2) {
        args[i] += current.x;
        args[i + 1] += current.y;
      }
    const end = { x: args[args.length - 2], y: args[args.length - 1] };
    if (upper === "M") {
      if (chunk.length) chunks.push(chunk.join(" "));
      chunk = [];
      start = end;
      command = relative ? "l" : "L";
    }
    // svg-path-properties does not implement the SVG zero-radius arc fallback.
    if (upper === "A" && (args[0] === 0 || args[1] === 0))
      chunk.push(`L${end.x} ${end.y}`);
    else if (upper !== "A" || end.x !== current.x || end.y !== current.y)
      chunk.push(`${upper}${args.join(" ")}`);
    current = end;
  }
  if (chunk.length) chunks.push(chunk.join(" "));
  return chunks;
}
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
const transformPoint = (m: Matrix, p: Point): Point => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});
function numbers(value: string): number[] {
  const tokens =
    value.match(/[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][+-]?\d+)?/g) ?? [];
  if (
    value
      .replace(/[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][+-]?\d+)?/g, "")
      .replace(/[\s,]/g, "")
  )
    throw new Error(`Invalid SVG number list: ${value.slice(0, 60)}`);
  const result = tokens.map(Number);
  if (!result.every(Number.isFinite))
    throw new Error("SVG contains nonfinite coordinates.");
  return result;
}
function length(value: string | null, fallback: number, unit = 1): number {
  if (value === null || value === "") return fallback;
  const match = value
    .trim()
    .match(
      /^([+-]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][+-]?\d+)?)(mm|cm|in|pt|pc|px|q)?$/i,
    );
  if (!match)
    throw new Error(
      `Unsupported SVG length “${value}”. Use mm, px, cm, in, pt, pc, q, or unitless values; percentage dimensions are not supported.`,
    );
  const units: Record<string, number> = {
    mm: 1,
    cm: 10,
    in: 25.4,
    pt: 25.4 / 72,
    pc: 25.4 / 6,
    px: PX,
    q: 0.25,
  };
  const amount =
    Number(match[1]) * (match[2] ? units[match[2].toLowerCase()] / PX : unit);
  if (!Number.isFinite(amount) || Math.abs(amount) > 1e8)
    throw new Error("SVG dimension is too large or invalid.");
  return amount;
}
function transform(value: string | null): Matrix {
  if (!value?.trim()) return identity;
  let result = identity;
  let last = 0;
  const pattern = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  for (const match of value.matchAll(pattern)) {
    if (value.slice(last, match.index).replace(/[\s,]/g, ""))
      throw new Error("Invalid SVG transform syntax.");
    const args = numbers(match[2]);
    let next: Matrix;
    switch (match[1]) {
      case "matrix":
        if (args.length !== 6)
          throw new Error("SVG matrix requires six values.");
        next = args as Matrix;
        break;
      case "translate":
        if (args.length < 1 || args.length > 2)
          throw new Error("SVG translate requires one or two values.");
        next = [1, 0, 0, 1, args[0], args[1] ?? 0];
        break;
      case "scale":
        if (args.length < 1 || args.length > 2)
          throw new Error("SVG scale requires one or two values.");
        next = [args[0], 0, 0, args[1] ?? args[0], 0, 0];
        break;
      case "rotate": {
        if (args.length !== 1 && args.length !== 3)
          throw new Error("SVG rotate requires an angle and optional center.");
        const a = (args[0] * Math.PI) / 180,
          c = Math.cos(a),
          s = Math.sin(a),
          x = args[1] ?? 0,
          y = args[2] ?? 0;
        next = [c, s, -s, c, x - c * x + s * y, y - s * x - c * y];
        break;
      }
      case "skewX":
        if (args.length !== 1) throw new Error("SVG skewX requires one value.");
        next = [1, 0, Math.tan((args[0] * Math.PI) / 180), 1, 0, 0];
        break;
      case "skewY":
        if (args.length !== 1) throw new Error("SVG skewY requires one value.");
        next = [1, Math.tan((args[0] * Math.PI) / 180), 0, 1, 0, 0];
        break;
      default:
        throw new Error(`Unsupported SVG transform: ${match[1]}.`);
    }
    result = multiply(result, next);
    last = match.index! + match[0].length;
  }
  if (value.slice(last).replace(/[\s,]/g, ""))
    throw new Error("Invalid SVG transform syntax.");
  return result;
}
function viewboxMatrix(
  element: Element,
  width: number,
  height: number,
): Matrix {
  const attribute = element.getAttribute("viewBox");
  if (!attribute) return identity;
  const box = numbers(attribute);
  if (box.length !== 4 || box[2] <= 0 || box[3] <= 0)
    throw new Error(
      "SVG viewBox must have four numbers and a positive width and height.",
    );
  const sx = width / box[2],
    sy = height / box[3];
  const aspect = (
    element.getAttribute("preserveAspectRatio") || "xMidYMid meet"
  ).trim();
  if (aspect === "none") return [sx, 0, 0, sy, -box[0] * sx, -box[1] * sy];
  const match = aspect.match(
    /^(xMin|xMid|xMax)(YMin|YMid|YMax)(?:\s+(meet))?$/,
  );
  if (!match)
    throw new Error(
      "SVG preserveAspectRatio supports none or meet. Convert clipped/slice artwork to paths first.",
    );
  const scale = Math.min(sx, sy),
    offsetX =
      (width - box[2] * scale) *
      ({ xMin: 0, xMid: 0.5, xMax: 1 }[match[1]] ?? 0),
    offsetY =
      (height - box[3] * scale) *
      ({ YMin: 0, YMid: 0.5, YMax: 1 }[match[2]] ?? 0);
  return [
    scale,
    0,
    0,
    scale,
    offsetX - box[0] * scale,
    offsetY - box[1] * scale,
  ];
}

/** Parses vector outlines in millimeters. Source SVG is never attached to the document.
 * Curves are flattened at <= 0.08 mm chord error (sampled adaptively) and <= 1 mm steps.
 * Fills and stroke widths are not expanded: every supported element becomes its centerline outline.
 */
export function parseSvg(text: string): SvgImportResult {
  if (text.length > 2_000_000)
    throw new Error("SVG is larger than 2 MB. Simplify it before importing.");
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("SVG document types and entities are not supported.");
  const document = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = document.documentElement;
  if (document.querySelector("parsererror") || root.localName !== "svg")
    throw new Error("This file is not valid SVG XML.");
  const box = root.hasAttribute("viewBox")
    ? numbers(root.getAttribute("viewBox")!)
    : [];
  let width = length(root.getAttribute("width"), box[2] || 300),
    height = length(root.getAttribute("height"), box[3] || 150);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) {
    if (!root.hasAttribute("width") && root.hasAttribute("height"))
      width = (height * box[2]) / box[3];
    if (!root.hasAttribute("height") && root.hasAttribute("width"))
      height = (width * box[3]) / box[2];
  }
  if (width <= 0 || height <= 0)
    throw new Error("SVG width and height must be positive.");
  if (width * PX > 100000 || height * PX > 100000)
    throw new Error("SVG document dimensions exceed the supported range.");
  // One root y-axis flip converts SVG's downward y to machine coordinates.
  const rootMatrix: Matrix = [PX, 0, 0, -PX, 0, height * PX];
  const rules = styleRules(root);
  const warnings = new Set<string>();
  const ids = new Map<string, Element>();
  for (const element of [root, ...root.querySelectorAll("[id]")])
    if (element.id && !ids.has(element.id)) ids.set(element.id, element);
  const shapes: Shape[] = [];
  let pointCount = 0,
    visited = 0;
  type Clip = { inverse: Matrix; width: number; height: number };
  type Viewport = { width: number; height: number };
  const inverse = (m: Matrix): Matrix | null => {
    const determinant = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(determinant) < 1e-15) return null;
    return [
      m[3] / determinant,
      -m[1] / determinant,
      -m[2] / determinant,
      m[0] / determinant,
      (m[2] * m[5] - m[3] * m[4]) / determinant,
      (m[1] * m[4] - m[0] * m[5]) / determinant,
    ];
  };
  const warn = (feature: string) => warnings.add(feature);
  const opacity = (value: string): number => {
    const number = value
      .trim()
      .match(/^([+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?)(%)?$/i);
    if (!number)
      throw new Error(
        `Unsupported SVG opacity “${value}”. Use a numeric opacity.`,
      );
    return Math.max(0, Math.min(1, Number(number[1]) / (number[2] ? 100 : 1)));
  };
  const hasPaint = (value: string) => {
    const normalized = value.trim().toLowerCase();
    return (
      normalized !== "none" &&
      normalized !== "transparent" &&
      !/^(?:rgba|hsla)\([^)]*,\s*0(?:\.0*)?\s*\)$/.test(normalized) &&
      !/^(?:rgb|hsl)a?\([^)]*\/\s*0(?:\.0*)?%?\s*\)$/.test(normalized)
    );
  };
  function pushPoint(points: Point[], p: Point) {
    if (
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      Math.abs(p.x) > 100000 ||
      Math.abs(p.y) > 100000
    )
      throw new Error("SVG produces coordinates outside the supported range.");
    if (++pointCount > MAX_POINTS)
      throw new Error(
        "SVG exceeds 100,000 flattened points. Simplify it before importing.",
      );
    points.push(p);
  }
  function flattenPath(data: string, matrix: Matrix): ShapePath[] {
    if (!data.trim()) return [];
    const paths: ShapePath[] = [];
    let points: Point[] = [];
    const same = (a: Point, b: Point) =>
      Math.hypot(a.x - b.x, a.y - b.y) < 1e-8;
    function finish(closed = false) {
      if (points.length > 1) {
        if (closed && same(points[0], points[points.length - 1])) points.pop();
        paths.push({ points, closed });
      }
      points = [];
    }
    function bezier(controls: Point[], depth = 0) {
      const first = controls[0],
        last = controls[controls.length - 1];
      const dx = last.x - first.x,
        dy = last.y - first.y;
      const chordSquared = dx * dx + dy * dy;
      const error = Math.max(
        ...controls.slice(1, -1).map((control) => {
          const t =
            chordSquared === 0
              ? 0
              : Math.max(
                  0,
                  Math.min(
                    1,
                    ((control.x - first.x) * dx + (control.y - first.y) * dy) /
                      chordSquared,
                  ),
                );
          return Math.hypot(
            control.x - first.x - t * dx,
            control.y - first.y - t * dy,
          );
        }),
      );
      // A Bézier curve stays inside its control polygon. Bounding every control
      // point's distance to the finite chord bounds the entire curve's error,
      // including loops and collinear curves that double back on themselves.
      if (error <= TOLERANCE_MM && chordSquared <= 1) {
        pushPoint(points, last);
        return;
      }
      if (depth >= 20)
        throw new Error(
          "SVG curve cannot be flattened accurately. Simplify this path.",
        );
      const left = [first],
        right = [last];
      let level = controls;
      while (level.length > 1) {
        level = level.slice(1).map((point, i) => ({
          x: (point.x + level[i].x) / 2,
          y: (point.y + level[i].y) / 2,
        }));
        left.push(level[0]);
        right.unshift(level[level.length - 1]);
      }
      bezier(left, depth + 1);
      bezier(right, depth + 1);
    }
    for (const subpath of pathSubpaths(data)) {
      finish();
      let parts;
      try {
        parts = new svgPathProperties(subpath).getParts();
      } catch {
        throw new Error("An SVG path has malformed commands.");
      }
      for (const part of parts) {
        const start = transformPoint(matrix, part.start),
          end = transformPoint(matrix, part.end);
        if (points.length && !same(points[points.length - 1], start)) finish();
        if (!points.length) pushPoint(points, start);
        const command = part.details[0];
        if (
          command === "L" ||
          command === "H" ||
          command === "V" ||
          command === "Z"
        )
          pushPoint(points, end);
        else if (command === "C" || command === "Q") {
          // Use the actual polynomial controls. The library's approximate
          // inverse arc-length solver has discontinuities on ordinary cubics,
          // so recursively calling getPointAtLength cannot bound their error.
          const values = part.details.slice(1) as number[];
          const controls = [start];
          for (let i = 0; i < values.length; i += 2)
            controls.push(
              transformPoint(matrix, { x: values[i], y: values[i + 1] }),
            );
          if (
            controls.some(
              (point) => !Number.isFinite(point.x) || !Number.isFinite(point.y),
            )
          )
            throw new Error(
              "SVG produces coordinates outside the supported range.",
            );
          bezier(controls);
        } else {
          if (!Number.isFinite(part.length) || part.length > 1e8)
            throw new Error("An SVG curve has an invalid or excessive length.");
          const sample = (distance: number) =>
            transformPoint(matrix, part.getPointAtLength(distance));
          const segment = (
            a: number,
            b: number,
            p: Point,
            q: Point,
            depth: number,
          ) => {
            const midpoint = sample((a + b) / 2),
              quarter = sample((3 * a + b) / 4),
              threeQuarter = sample((a + 3 * b) / 4);
            const error = Math.max(
              Math.hypot(
                midpoint.x - (p.x + q.x) / 2,
                midpoint.y - (p.y + q.y) / 2,
              ),
              Math.hypot(
                quarter.x - (3 * p.x + q.x) / 4,
                quarter.y - (3 * p.y + q.y) / 4,
              ),
              Math.hypot(
                threeQuarter.x - (p.x + 3 * q.x) / 4,
                threeQuarter.y - (p.y + 3 * q.y) / 4,
              ),
            );
            if (
              depth < 20 &&
              (error > TOLERANCE_MM || Math.hypot(q.x - p.x, q.y - p.y) > 1)
            ) {
              segment(a, (a + b) / 2, p, midpoint, depth + 1);
              segment((a + b) / 2, b, midpoint, q, depth + 1);
            } else {
              if (error > TOLERANCE_MM)
                throw new Error(
                  "SVG curve cannot be flattened accurately. Simplify this path.",
                );
              pushPoint(points, q);
            }
          };
          segment(0, part.length, start, end, 0);
        }
        if (command === "Z") finish(true);
      }
    }
    finish();
    return paths;
  }
  function visit(
    element: Element,
    parent: Matrix,
    parentStyle: Style,
    viewport: Viewport,
    clips: Clip[] = [],
    depth = 0,
    useTrail = new Set<Element>(),
    instance?: { width?: number; height?: number; label?: string },
    groupLabel?: string,
    ancestors: Element[] = [],
  ) {
    if (++visited > 20000 || depth > 64)
      throw new Error(
        "SVG nesting or reference expansion is too large. Simplify it before importing.",
      );
    const isRoot = element === root && depth === 0;
    const tag = element.localName;
    if (
      [
        "defs",
        "metadata",
        "title",
        "desc",
        "namedview",
        "style",
        "mask",
        "clipPath",
        "filter",
        "marker",
        "linearGradient",
        "radialGradient",
        "pattern",
      ].includes(tag)
    )
      return;
    if (tag === "symbol" && !instance) return;
    if (
      element.namespaceURI &&
      element.namespaceURI !== "http://www.w3.org/2000/svg"
    ) {
      warn(`Skipped <${tag}>: non-SVG namespace content is not supported.`);
      return;
    }
    const style = computedStyle(
      element,
      parentStyle,
      rules,
      ancestors,
      !isRoot,
    );
    if (style.display.toLowerCase() === "none" || opacity(style.opacity) === 0)
      return;
    const label =
      instance?.label ||
      element.getAttribute("inkscape:label") ||
      element.id ||
      groupLabel;
    const description = label ? `“${label}”` : `<${tag}>`;
    for (const [name, value] of Object.entries(style)) {
      if (
        (name in defaults || unsupportedCssGeometry.test(name)) &&
        /\b(?:var|env)\s*\(/i.test(value)
      ) {
        warn(
          `Skipped ${description}: CSS variables are not supported. Export resolved presentation attributes.`,
        );
        return;
      }
      if (
        unsupportedCssGeometry.test(name) &&
        value &&
        value.toLowerCase() !== "none"
      ) {
        warn(
          `Skipped ${description}: CSS geometry or transforms are not supported. Export SVG transform attributes or plain paths.`,
        );
        return;
      }
    }
    for (const name of effectProperties)
      if (
        style[name]?.toLowerCase() !== "none" &&
        !(name === "clip" && style[name]?.toLowerCase() === "auto")
      ) {
        warn(
          `Skipped ${description}: SVG ${name} is not supported. Convert the visible result to plain paths first.`,
        );
        return;
      }
    if (
      Array.from(element.children).some((child) =>
        ["animate", "animateTransform", "animateMotion", "set"].includes(
          child.localName,
        ),
      )
    ) {
      warn(
        `Skipped ${description}: animated artwork is not supported. Export a static version as paths.`,
      );
      return;
    }
    let matrix = multiply(parent, transform(element.getAttribute("transform")));
    if (tag === "use") {
      const href =
        element.getAttribute("href") ??
        element.getAttribute("xlink:href") ??
        "";
      if (!/^#[^\s#]+$/.test(href)) {
        warn(
          `Skipped ${description}: only local SVG <use> references are supported; external resources are never loaded.`,
        );
        return;
      }
      const target = ids.get(href.slice(1));
      if (!target) {
        warn(`Skipped ${description}: SVG reference ${href} was not found.`);
        return;
      }
      if (useTrail.has(target) || target === element) {
        warn(`Skipped ${description}: circular SVG <use> reference ${href}.`);
        return;
      }
      const trail = new Set(useTrail);
      trail.add(target);
      matrix = multiply(matrix, [
        1,
        0,
        0,
        1,
        length(element.getAttribute("x"), 0),
        length(element.getAttribute("y"), 0),
      ]);
      visit(
        target,
        matrix,
        style,
        viewport,
        clips,
        depth + 1,
        trail,
        {
          width: element.hasAttribute("width")
            ? length(element.getAttribute("width"), viewport.width)
            : undefined,
          height: element.hasAttribute("height")
            ? length(element.getAttribute("height"), viewport.height)
            : undefined,
          label,
        },
        groupLabel,
      );
      return;
    }
    if (tag === "svg" || tag === "symbol") {
      const x = isRoot ? 0 : length(element.getAttribute("x"), 0),
        y = isRoot ? 0 : length(element.getAttribute("y"), 0);
      const nestedBox = element.hasAttribute("viewBox")
        ? numbers(element.getAttribute("viewBox")!)
        : [];
      const w = isRoot
          ? width
          : (instance?.width ??
            length(element.getAttribute("width"), viewport.width)),
        h = isRoot
          ? height
          : (instance?.height ??
            length(element.getAttribute("height"), viewport.height));
      if (w < 0 || h < 0)
        throw new Error("SVG viewport dimensions cannot be negative.");
      if (w === 0 || h === 0) return;
      matrix = multiply(matrix, [1, 0, 0, 1, x, y]);
      if (style.overflow.toLowerCase() !== "visible") {
        const inverted = inverse(matrix);
        if (!inverted) return;
        clips = [...clips, { inverse: inverted, width: w, height: h }];
      }
      try {
        matrix = multiply(matrix, viewboxMatrix(element, w, h));
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes("preserveAspectRatio")
        ) {
          warn(`Skipped ${description}: ${error.message}`);
          return;
        }
        throw error;
      }
      viewport = { width: nestedBox[2] || w, height: nestedBox[3] || h };
    }
    if (tag === "g" || tag === "svg" || tag === "a" || tag === "symbol") {
      for (const child of element.children)
        visit(
          child,
          matrix,
          style,
          viewport,
          clips,
          depth + 1,
          useTrail,
          undefined,
          label,
          [...ancestors, element],
        );
      return;
    }
    if (["hidden", "collapse"].includes(style.visibility.toLowerCase())) return;
    if (
      ![
        "path",
        "rect",
        "circle",
        "ellipse",
        "line",
        "polygon",
        "polyline",
      ].includes(tag)
    ) {
      warn(
        `Skipped ${description}: SVG <${tag}> is not supported. Convert text to paths; raster images are not imported.`,
      );
      return;
    }
    const stroke =
      hasPaint(style.stroke) &&
      opacity(style["stroke-opacity"]) > 0 &&
      length(style["stroke-width"], 1) > 0;
    const fill =
      tag !== "line" &&
      hasPaint(style.fill) &&
      opacity(style["fill-opacity"]) > 0;
    if (!stroke && !fill) return;
    if (stroke && style["stroke-dasharray"].toLowerCase() !== "none")
      warn(
        "Dashed strokes are imported as continuous centerline paths; stroke dashes are not expanded.",
      );
    const attr = (name: string, fallback = 0) =>
      length(element.getAttribute(name), fallback);
    let paths: ShapePath[] = [];
    const rawPath = (points: Point[], closed: boolean) => {
      const transformed: Point[] = [];
      for (const p of points) pushPoint(transformed, transformPoint(matrix, p));
      return [{ points: transformed, closed }];
    };
    switch (tag) {
      case "path":
        paths = flattenPath(element.getAttribute("d") || "", matrix);
        break;
      case "rect": {
        const x = attr("x"),
          y = attr("y"),
          w = attr("width"),
          h = attr("height");
        if (w < 0 || h < 0)
          throw new Error("SVG rectangles cannot have negative dimensions.");
        if (!w || !h) return;
        let rx = attr("rx", attr("ry")),
          ry = attr("ry", rx);
        if (rx < 0 || ry < 0)
          throw new Error("SVG corner radii cannot be negative.");
        rx = Math.min(rx, w / 2);
        ry = Math.min(ry, h / 2);
        if (rx && ry)
          paths = flattenPath(
            `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`,
            matrix,
          );
        else
          paths = rawPath(
            [
              { x, y },
              { x: x + w, y },
              { x: x + w, y: y + h },
              { x, y: y + h },
            ],
            true,
          );
        break;
      }
      case "circle":
      case "ellipse": {
        const x = attr("cx"),
          y = attr("cy"),
          rx = tag === "circle" ? attr("r") : attr("rx"),
          ry = tag === "circle" ? rx : attr("ry");
        if (rx < 0 || ry < 0) throw new Error("SVG radii cannot be negative.");
        if (!rx || !ry) return;
        paths = flattenPath(
          `M${x - rx} ${y}A${rx} ${ry} 0 1 0 ${x + rx} ${y}A${rx} ${ry} 0 1 0 ${x - rx} ${y}Z`,
          matrix,
        );
        break;
      }
      case "line":
        paths = rawPath(
          [
            { x: attr("x1"), y: attr("y1") },
            { x: attr("x2"), y: attr("y2") },
          ],
          false,
        );
        break;
      case "polygon":
      case "polyline": {
        const values = numbers(element.getAttribute("points") || "");
        if (values.length % 2)
          throw new Error("SVG point lists need x, y pairs.");
        paths = rawPath(
          Array.from({ length: values.length / 2 }, (_, i) => ({
            x: values[i * 2],
            y: values[i * 2 + 1],
          })),
          tag === "polygon",
        );
        break;
      }
      default:
        throw new Error(
          `SVG <${tag}> is not supported. Export plain SVG paths, rectangles, circles, ellipses, lines, polygons, or polylines.`,
        );
    }
    paths = paths.filter(
      (path) =>
        path.points.length >= 2 &&
        path.points.some(
          (point) =>
            Math.hypot(point.x - path.points[0].x, point.y - path.points[0].y) >
            1e-10,
        ),
    );
    if (paths.length) {
      if (
        clips.some((clip) =>
          paths.some((path) =>
            path.points.some((point) => {
              const p = transformPoint(clip.inverse, point);
              return (
                p.x < -1e-7 ||
                p.y < -1e-7 ||
                p.x > clip.width + 1e-7 ||
                p.y > clip.height + 1e-7
              );
            }),
          ),
        )
      ) {
        warn(
          `Skipped ${description}: artwork crosses a clipped SVG/symbol viewport. Convert its visible result to plain paths first.`,
        );
        return;
      }
      if (shapes.length >= 2000)
        throw new Error("SVG contains more than 2,000 shapes.");
      const bounds = boundsOfPoints(paths.flatMap((path) => path.points)),
        cx = (bounds.minX + bounds.maxX) / 2,
        cy = (bounds.minY + bounds.maxY) / 2;
      const shape = createPathShape(
        paths.map((path) => ({
          ...path,
          points: path.points.map((p) => ({ x: p.x - cx, y: p.y - cy })),
        })),
        label || `SVG ${tag}`,
        "svg",
      );
      shapes.push({ ...shape, x: cx, y: cy });
    }
  }
  visit(root, rootMatrix, defaults, { width, height });
  if (!shapes.length)
    throw new Error(
      "No supported visible vector paths were found in this SVG." +
        (warnings.size ? ` ${[...warnings].slice(0, 3).join(" ")}` : ""),
    );
  const paths = shapes.flatMap((shape) => shape.paths);
  return {
    shapes,
    width: width * PX,
    height: height * PX,
    title:
      Array.from(root.children)
        .find((child) => child.localName === "title")
        ?.textContent?.trim() || null,
    warnings: [...warnings],
    pointCount: paths.reduce((sum, path) => sum + path.points.length, 0),
    pathCount: paths.length,
  };
}

/** Compatibility entry point; use parseSvg to show import warnings and document dimensions. */
export function importSvg(text: string): Shape[] {
  return parseSvg(text).shapes;
}
