import type { ImageSettings, RasterImage, Shape, ShapePath } from "./types";
import { getLocalBounds } from "./geometry";
export const IMAGE_MODES = [
  ["grayscale", "Grayscale · variable power"],
  ["threshold", "Threshold"],
  ["floyd-steinberg", "Floyd–Steinberg"],
  ["false-floyd", "False Floyd–Steinberg"],
  ["jarvis", "Jarvis–Judice–Ninke"],
  ["stucki", "Stucki"],
  ["atkinson", "Atkinson"],
  ["burkes", "Burkes"],
  ["sierra", "Sierra"],
  ["sierra-two", "Two-row Sierra"],
  ["sierra-lite", "Sierra Lite"],
  ["bayer-2", "Bayer 2 × 2"],
  ["bayer-4", "Bayer 4 × 4"],
  ["bayer-8", "Bayer 8 × 8"],
  ["bayer-16", "Bayer 16 × 16"],
  ["cluster-4", "Clustered dots 4 × 4"],
  ["cluster-8", "Clustered dots 8 × 8"],
  ["random", "Random noise (repeatable)"],
] as const;
export const DEFAULT_IMAGE: ImageSettings = {
  mode: "floyd-steinberg",
  dpi: 127,
  brightness: 0,
  contrast: 0,
  gamma: 1,
  threshold: 128,
  invert: false,
  serpentine: true,
};
export const MAX_IMAGE_PIXELS = 4_000_000;
export function validateImageSettings(input: unknown): ImageSettings {
  const s = input as ImageSettings;
  if (
    !s ||
    !IMAGE_MODES.some(([id]) => id === s.mode) ||
    typeof s.invert !== "boolean" ||
    typeof s.serpentine !== "boolean"
  )
    throw new Error("Invalid image processing settings.");
  for (const [key, min, max] of [
    ["dpi", 25, 1200],
    ["brightness", -100, 100],
    ["contrast", -100, 100],
    ["gamma", 0.1, 5],
    ["threshold", 1, 254],
  ] as const)
    if (!Number.isFinite(s[key]) || s[key] < min || s[key] > max)
      throw new Error(`Invalid image ${key}.`);
  return s;
}
export function encodePixels(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
export function decodePixels(image: RasterImage): Uint8Array {
  const text = atob(image.gray);
  if (text.length !== image.width * image.height)
    throw new Error("Image pixel data does not match its dimensions.");
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}
type Tap = readonly [number, number, number];
const kernel = (divisor: number, taps: Tap[]) => ({ divisor, taps });
// Standard error diffusion matrices; traversal mirrors horizontal taps on alternate rows.
const KERNELS: Record<string, ReturnType<typeof kernel>> = {
  "floyd-steinberg": kernel(16, [
    [1, 0, 7],
    [-1, 1, 3],
    [0, 1, 5],
    [1, 1, 1],
  ]),
  "false-floyd": kernel(8, [
    [1, 0, 3],
    [0, 1, 3],
    [1, 1, 2],
  ]),
  jarvis: kernel(48, [
    [1, 0, 7],
    [2, 0, 5],
    [-2, 1, 3],
    [-1, 1, 5],
    [0, 1, 7],
    [1, 1, 5],
    [2, 1, 3],
    [-2, 2, 1],
    [-1, 2, 3],
    [0, 2, 5],
    [1, 2, 3],
    [2, 2, 1],
  ]),
  stucki: kernel(42, [
    [1, 0, 8],
    [2, 0, 4],
    [-2, 1, 2],
    [-1, 1, 4],
    [0, 1, 8],
    [1, 1, 4],
    [2, 1, 2],
    [-2, 2, 1],
    [-1, 2, 2],
    [0, 2, 4],
    [1, 2, 2],
    [2, 2, 1],
  ]),
  atkinson: kernel(8, [
    [1, 0, 1],
    [2, 0, 1],
    [-1, 1, 1],
    [0, 1, 1],
    [1, 1, 1],
    [0, 2, 1],
  ]),
  burkes: kernel(32, [
    [1, 0, 8],
    [2, 0, 4],
    [-2, 1, 2],
    [-1, 1, 4],
    [0, 1, 8],
    [1, 1, 4],
    [2, 1, 2],
  ]),
  sierra: kernel(32, [
    [1, 0, 5],
    [2, 0, 3],
    [-2, 1, 2],
    [-1, 1, 4],
    [0, 1, 5],
    [1, 1, 4],
    [2, 1, 2],
    [-1, 2, 2],
    [0, 2, 3],
    [1, 2, 2],
  ]),
  "sierra-two": kernel(16, [
    [1, 0, 4],
    [2, 0, 3],
    [-2, 1, 1],
    [-1, 1, 2],
    [0, 1, 3],
    [1, 1, 2],
    [2, 1, 1],
  ]),
  "sierra-lite": kernel(4, [
    [1, 0, 2],
    [-1, 1, 1],
    [0, 1, 1],
  ]),
};
function matrix(size: number, cluster: boolean): number[] {
  if (cluster) {
    const positions = Array.from({ length: size * size }, (_, i) => i).sort(
      (a, b) => {
        const dist = (i: number) =>
          ((i % size) - (size - 1) / 2) ** 2 +
          (Math.floor(i / size) - (size - 1) / 2) ** 2;
        return dist(a) - dist(b) || a - b;
      },
    );
    const out = new Array<number>(size * size);
    positions.forEach((p, i) => {
      out[p] = i;
    });
    return out;
  }
  let out = [0],
    n = 1;
  while (n < size) {
    const next = new Array<number>(n * n * 4);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const v = out[y * n + x] * 4;
        next[y * n * 2 + x] = v;
        next[y * n * 2 + x + n] = v + 2;
        next[(y + n) * n * 2 + x] = v + 3;
        next[(y + n) * n * 2 + x + n] = v + 1;
      }
    out = next;
    n *= 2;
  }
  return out;
}
export function rasterDimensions(shape: Shape, settings: ImageSettings) {
  const b = getLocalBounds(shape);
  const width = Math.max(
    1,
    Math.round((b.width * Math.abs(shape.scaleX) * settings.dpi) / 25.4),
  );
  const height = Math.max(
    1,
    Math.round((b.height * Math.abs(shape.scaleY) * settings.dpi) / 25.4),
  );
  if (!Number.isFinite(width * height) || width * height > MAX_IMAGE_PIXELS)
    throw new Error(
      "Image exceeds 4 million output pixels. Reduce DPI or physical dimensions.",
    );
  return { width, height };
}
/** Same deterministic pipeline is used by the adjustment worker and job generator. */
export function processRaster(
  image: RasterImage,
  width: number,
  height: number,
  settings: ImageSettings,
): Uint8Array {
  validateImageSettings(settings);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > MAX_IMAGE_PIXELS
  )
    throw new Error("Invalid output raster dimensions.");
  const src = decodePixels(image),
    values = new Float32Array(width * height),
    out = new Uint8Array(width * height);
  const contrast = settings.contrast / 100;
  const factor = contrast >= 0 ? 1 / (1 - contrast * 0.99) : 1 + contrast;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const px = Math.max(
          0,
          Math.min(image.width - 1, ((x + 0.5) * image.width) / width - 0.5),
        ),
        py = Math.max(
          0,
          Math.min(image.height - 1, ((y + 0.5) * image.height) / height - 0.5),
        );
      const x0 = Math.floor(px),
        y0 = Math.floor(py),
        x1 = Math.min(x0 + 1, image.width - 1),
        y1 = Math.min(y0 + 1, image.height - 1),
        fx = px - x0,
        fy = py - y0;
      const gray =
        (src[y0 * image.width + x0] * (1 - fx) +
          src[y0 * image.width + x1] * fx) *
          (1 - fy) +
        (src[y1 * image.width + x0] * (1 - fx) +
          src[y1 * image.width + x1] * fx) *
          fy;
      let v = Math.max(
        0,
        Math.min(
          1,
          (gray / 255 - 0.5) * factor + 0.5 + settings.brightness / 100,
        ),
      );
      v = Math.pow(v, 1 / settings.gamma) * 255;
      if (settings.invert) v = 255 - v;
      values[y * width + x] = v;
    }
  if (settings.mode === "grayscale")
    return Uint8Array.from(values, (v) => Math.round(v));
  const diffusion = KERNELS[settings.mode];
  if (diffusion) {
    for (let y = 0; y < height; y++) {
      const direction = settings.serpentine && y % 2 ? -1 : 1;
      for (let step = 0; step < width; step++) {
        const x = direction === 1 ? step : width - 1 - step,
          i = y * width + x;
        const v = values[i],
          q = v >= settings.threshold ? 255 : 0;
        out[i] = q;
        const error = (v - q) / diffusion.divisor;
        for (const [dx, dy, weight] of diffusion.taps) {
          const xx = x + dx * direction,
            yy = y + dy;
          if (xx >= 0 && xx < width && yy < height)
            values[yy * width + xx] += error * weight;
        }
      }
    }
    return out;
  }
  const size = Number(settings.mode.split("-")[1]) || 0,
    tile = size ? matrix(size, settings.mode.startsWith("cluster")) : [];
  let seed = 0x6d2b79f5;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let threshold = settings.threshold;
      if (size)
        threshold =
          ((tile[(y % size) * size + (x % size)] + 0.5) / (size * size)) * 255;
      else if (settings.mode === "random") {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        threshold = (((seed >>> 0) + 0.5) / 4294967296) * 255;
      }
      out[y * width + x] = values[y * width + x] >= threshold ? 255 : 0;
    }
  return out;
}
/** Horizontal scanlines in image-local space, transformed with the artwork, with power per run. */
export function rasterPaths(
  shape: Shape,
  settings: ImageSettings,
): ShapePath[] {
  if (!shape.image) throw new Error("Missing image data.");
  const { width, height } = rasterDimensions(shape, settings),
    pixels = processRaster(shape.image, width, height, settings),
    b = getLocalBounds(shape);
  const r = (shape.rotation * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r);
  const point = (x: number, y: number) => {
    const xx = (b.minX + (x * b.width) / width) * shape.scaleX,
      yy = (b.maxY - ((y + 0.5) * b.height) / height) * shape.scaleY;
    return { x: shape.x + xx * c - yy * s, y: shape.y + xx * s + yy * c };
  };
  const paths: ShapePath[] = [];
  for (let y = 0; y < height; y++) {
    let first = 0,
      last = width - 1;
    while (first < width && pixels[y * width + first] === 255) first++;
    while (last >= first && pixels[y * width + last] === 255) last--;
    if (first > last) continue;
    const row: ShapePath[] = [];
    for (let x = first; x <= last; ) {
      const value = pixels[y * width + x];
      let end = x + 1;
      while (end <= last && pixels[y * width + end] === value) end++;
      row.push({
        closed: false,
        points: [point(x, y), point(end, y)],
        power: (255 - value) / 255,
        scan: y,
      });
      x = end;
      if (paths.length + row.length > 500000)
        throw new Error(
          "Raster exceeds 500,000 runs. Reduce DPI or use a dither mode.",
        );
    }
    if (y % 2) {
      row.reverse();
      row.forEach((p) => p.points.reverse());
    }
    paths.push(...row);
  }
  return paths;
}
