import { useEffect, useRef, useState } from "react";
import {
  IMAGE_MODES,
  rasterDimensions,
  validateImageSettings,
} from "../core/raster";
import type { ImageSettings, Layer, Shape } from "../core/types";
import "./image-adjustments.css";
function AdjustmentNumber({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      aria-label={label}
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => {
        const n = Number(draft);
        setDraft(String(value));
        if (draft.trim() && Number.isFinite(n) && n >= min && n <= max)
          onChange(n);
      }}
    />
  );
}
export default function ImageAdjustments({
  layer,
  images,
  selectedIds,
  onApply,
  onClose,
}: {
  layer: Layer;
  images: Shape[];
  selectedIds: string[];
  onApply: (settings: ImageSettings) => void;
  onClose: () => void;
}) {
  const [imageId, setImageId] = useState(
    () => images.find((s) => selectedIds.includes(s.id))?.id ?? images[0]?.id,
  );
  const shape = images.find((s) => s.id === imageId) ?? images[0];
  const [settings, setSettings] = useState<ImageSettings>({ ...layer.image });
  const [result, setResult] = useState<{
    key: string;
    pixels: Uint8Array;
    width: number;
    height: number;
  } | null>(null);
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null),
    pane = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const drag = useRef<{
    x: number;
    y: number;
    startX: number;
    startY: number;
  } | null>(null);
  let dimensions = { width: 1, height: 1 },
    dimensionsError = "";
  try {
    if (shape) dimensions = rasterDimensions(shape, settings);
    validateImageSettings(settings);
  } catch (e) {
    dimensionsError = e instanceof Error ? e.message : String(e);
  }
  const key = JSON.stringify([
    shape?.image?.id,
    dimensions.width,
    dimensions.height,
    settings,
  ]);
  const pending = result?.key !== key;
  const fit = () => {
    if (!pane.current) return;
    const rect = pane.current.getBoundingClientRect();
    setView({
      zoom: Math.min(
        (rect.width - 50) / dimensions.width,
        (rect.height - 50) / dimensions.height,
      ),
      x: 0,
      y: 0,
    });
  };
  useEffect(() => {
    fit();
  }, [imageId, dimensions.width, dimensions.height]);
  useEffect(() => {
    const observer = new ResizeObserver(fit);
    if (pane.current) observer.observe(pane.current);
    return () => observer.disconnect();
  }, [dimensions.width, dimensions.height]);
  useEffect(() => {
    setError("");
    if (!shape?.image || dimensionsError) return;
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      worker = new Worker(
        new URL("../core/raster.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = (e) => {
        if (e.data.error) setError(e.data.error);
        else setResult({ key, pixels: e.data.pixels, ...dimensions });
      };
      worker.onerror = () =>
        setError("Image processing failed. Reduce DPI or image dimensions.");
      worker.postMessage({ image: shape.image, ...dimensions, settings });
    }, 100);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [key, dimensionsError]);
  useEffect(() => {
    const target = canvas.current;
    if (!target || !result) return;
    target.width = result.width;
    target.height = result.height;
    const ctx = target.getContext("2d")!,
      data = ctx.createImageData(result.width, result.height);
    result.pixels.forEach((v, i) => {
      data.data[i * 4] = v;
      data.data[i * 4 + 1] = v;
      data.data[i * 4 + 2] = v;
      data.data[i * 4 + 3] = 255;
    });
    ctx.putImageData(data, 0, 0);
  }, [result]);
  const patch = (p: Partial<ImageSettings>) =>
    setSettings((s) => ({ ...s, ...p }));
  const control = (
    label: string,
    field: "brightness" | "contrast" | "gamma" | "dpi" | "threshold",
    min: number,
    max: number,
    step: number,
    unit = "",
  ) => (
    <label className="image-control">
      <span>
        {label}
        <b>
          {settings[field]}
          {unit}
        </b>
      </span>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={settings[field]}
        onChange={(e) => patch({ [field]: Number(e.target.value) })}
      />
      <AdjustmentNumber
        label={`${label} value`}
        value={settings[field]}
        min={min}
        max={max}
        step={step}
        onChange={(v) => patch({ [field]: v })}
      />
    </label>
  );
  return (
    <>
      <div className="image-adjust-body">
        <aside className="image-adjust-controls">
          <h3>{layer.name}</h3>
          <p>
            Applies to all {images.length} image{images.length === 1 ? "" : "s"}{" "}
            in this layer.
          </p>
          <label className="image-select">
            Preview image
            <select
              aria-label="Preview image"
              value={shape?.id ?? ""}
              onChange={(e) => setImageId(e.target.value)}
            >
              {images.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="image-select">
            Processing mode
            <select
              aria-label="Image processing mode"
              value={settings.mode}
              onChange={(e) => patch({ mode: e.target.value })}
            >
              {IMAGE_MODES.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {control("DPI", "dpi", 25, 1200, 1)}
          {control("Brightness", "brightness", -100, 100, 1, "%")}
          {control("Contrast", "contrast", -100, 100, 1, "%")}
          {control("Gamma", "gamma", 0.1, 5, 0.05)}
          {!["grayscale", "random"].includes(settings.mode) &&
            !settings.mode.startsWith("bayer") &&
            !settings.mode.startsWith("cluster") &&
            control("Threshold", "threshold", 1, 254, 1)}
          <label className="image-check">
            <input
              type="checkbox"
              checked={settings.invert}
              onChange={(e) => patch({ invert: e.target.checked })}
            />{" "}
            Invert image
          </label>
          <label className="image-check">
            <input
              type="checkbox"
              checked={settings.serpentine}
              onChange={(e) => patch({ serpentine: e.target.checked })}
            />{" "}
            Serpentine error diffusion
          </label>
          <div className="image-resolution">
            <b>
              {dimensions.width} × {dimensions.height} pixels
            </b>
            <span>
              {(25.4 / settings.dpi).toFixed(3)} mm / pixel · {settings.dpi} DPI
            </span>
            <span>Black = {layer.power}% power · White = laser off</span>
          </div>
          <p>
            Grayscale varies power continuously. Dithering uses black/white
            pixels at the layer’s power. DPI controls both pixel size and
            scanline spacing.
          </p>
          {(dimensionsError || error) && (
            <p className="inline-error">{dimensionsError || error}</p>
          )}
        </aside>
        <section className="image-comparison">
          <div className="image-comparison-toolbar">
            <span>Linked pan & zoom · drag either image · scroll to zoom</span>
            <button
              onClick={() =>
                setView((v) => ({ ...v, zoom: Math.min(64, v.zoom * 1.25) }))
              }
            >
              ＋
            </button>
            <span>{Math.round(view.zoom * 100)}%</span>
            <button
              onClick={() =>
                setView((v) => ({ ...v, zoom: Math.max(0.01, v.zoom / 1.25) }))
              }
            >
              −
            </button>
            <button onClick={() => setView({ zoom: 1, x: 0, y: 0 })}>
              1:1 pixels
            </button>
            <button onClick={fit}>Fit images</button>
          </div>
          <div className="image-panes">
            {["Original", "Processed"].map((label, index) => (
              <div className="image-pane-column" key={label}>
                <header>
                  <strong>{label}</strong>
                  <span>
                    {index === 1
                      ? pending && !error && !dimensionsError
                        ? "Processing…"
                        : IMAGE_MODES.find(([id]) => id === settings.mode)?.[1]
                      : shape?.name}
                  </span>
                </header>
                <div
                  className="image-pane"
                  ref={index === 0 ? pane : undefined}
                  aria-label={`${label} image preview`}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drag.current = {
                      x: e.clientX,
                      y: e.clientY,
                      startX: view.x,
                      startY: view.y,
                    };
                  }}
                  onPointerMove={(e) => {
                    if (drag.current) {
                      const d = drag.current;
                      setView((v) => ({
                        ...v,
                        x: d.startX + e.clientX - d.x,
                        y: d.startY + e.clientY - d.y,
                      }));
                    }
                  }}
                  onPointerUp={() => {
                    drag.current = null;
                  }}
                  onPointerCancel={() => {
                    drag.current = null;
                  }}
                  onWheel={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect(),
                      x = e.clientX - rect.x - rect.width / 2,
                      y = e.clientY - rect.y - rect.height / 2;
                    setView((v) => {
                      const zoom = Math.max(
                        0.01,
                        Math.min(64, v.zoom * Math.exp(-e.deltaY * 0.002)),
                      );
                      return {
                        zoom,
                        x: x - ((x - v.x) * zoom) / v.zoom,
                        y: y - ((y - v.y) * zoom) / v.zoom,
                      };
                    });
                  }}
                >
                  <div
                    className="image-pan-content"
                    style={{
                      width: dimensions.width,
                      height: dimensions.height,
                      transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom}) translate(-50%, -50%)`,
                      opacity: index === 1 && pending ? 0.35 : 1,
                    }}
                  >
                    {index === 0 ? (
                      <img
                        src={shape?.image?.dataUrl}
                        draggable={false}
                        alt="Original artwork"
                      />
                    ) : (
                      <canvas ref={canvas} aria-label="Processed pixels" />
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <footer className="modal-footer">
        <span className="section-note">
          Preview uses the exact output resolution. Dragging or zooming does not
          change the engraving.
        </span>
        <button className="button secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="button primary"
          disabled={pending || !!error || !!dimensionsError || !shape}
          onClick={() => onApply(settings)}
        >
          Apply to layer
        </button>
      </footer>
    </>
  );
}
