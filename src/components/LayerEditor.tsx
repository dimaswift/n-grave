import { useEffect, useState } from "react";
import type { Layer } from "../core/types";
import { createLayer, validateLayers } from "../core/layers";
function Numeric({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <label className="number-field">
      <span>{label}</span>
      <div>
        <input
          aria-label={label}
          type="number"
          value={draft}
          min={min}
          max={max}
          step={step}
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
        <small>{unit}</small>
      </div>
    </label>
  );
}
export default function LayerEditor({
  layers,
  activeId,
  onActive,
  onChange,
  onError,
  imageCount,
  onAdjustImages,
}: {
  imageCount: number;
  onAdjustImages: () => void;
  layers: Layer[];
  activeId: string;
  onActive: (id: string) => void;
  onChange: (layers: Layer[]) => void;
  onError: (error: unknown) => void;
}) {
  const layer = layers.find((l) => l.id === activeId) ?? layers[0];
  const patch = (p: Partial<Layer>) => {
    try {
      const next = layers.map((l) => (l.id === layer.id ? { ...l, ...p } : l));
      validateLayers(next);
      onChange(next);
    } catch (e) {
      onError(e);
    }
  };
  return (
    <div className="layer-editor">
      <div className="layer-editor-heading">
        <h3>Operation layers</h3>
        <button
          className="button secondary"
          disabled={layers.length >= 128}
          onClick={() => {
            const l = createLayer(layers.length);
            onChange([...layers, l]);
            onActive(l.id);
          }}
        >
          + Add layer
        </button>
      </div>
      <div className="layer-cards">
        {[...layers]
          .sort((a, b) => a.order - b.order)
          .map((l) => (
            <button
              key={l.id}
              className={`layer-card ${layer.id === l.id ? "active" : ""}`}
              onClick={() => onActive(l.id)}
            >
              <i style={{ background: l.color }} />
              <b>{l.order.toString().padStart(2, "0")}</b>
              <span>
                {l.name}
                <small>
                  {l.mode} · {l.power}% · {l.speed} mm/min
                  {!l.enabled ? " · disabled" : ""}
                  {l.dimmed ? " · dimmed" : ""}
                </small>
              </span>
            </button>
          ))}
      </div>
      <section className="inspector-section">
        <label className="number-field">
          <span>Layer name</span>
          <input
            aria-label="Layer name"
            value={layer.name}
            onChange={(e) => {
              if (e.target.value.trim()) patch({ name: e.target.value });
            }}
          />
        </label>
        <div className="field-grid">
          <label className="number-field">
            <span>Color</span>
            <input
              aria-label="Layer color"
              type="color"
              value={layer.color}
              onChange={(e) => patch({ color: e.target.value })}
            />
          </label>
          <Numeric
            label="Run order"
            value={layer.order}
            min={0}
            max={9999}
            onChange={(n) => patch({ order: Math.round(n) })}
          />
        </div>
        <div className="layer-flags">
          <label>
            <input
              type="checkbox"
              checked={layer.enabled}
              onChange={(e) => patch({ enabled: e.target.checked })}
            />{" "}
            Enabled in jobs
          </label>
          <label>
            <input
              type="checkbox"
              checked={layer.dimmed}
              onChange={(e) => patch({ dimmed: e.target.checked })}
            />{" "}
            Dim on canvas
          </label>
        </div>
        <label className="number-field">
          <span>Engraving mode</span>
          <select
            aria-label="Engraving mode"
            value={layer.mode}
            onChange={(e) => patch({ mode: e.target.value as Layer["mode"] })}
          >
            <option value="trace">Line trace</option>
            <option value="fill">Line fill</option>
          </select>
        </label>
        <Numeric
          label="Layer speed"
          value={layer.speed}
          min={1}
          max={60000}
          unit="mm/min"
          onChange={(speed) => patch({ speed })}
        />
        <div className="field-grid">
          <Numeric
            label="Layer power"
            value={layer.power}
            min={0}
            max={100}
            step={0.1}
            unit="%"
            onChange={(power) => patch({ power })}
          />
          <Numeric
            label="Layer passes"
            value={layer.passes}
            min={1}
            max={100}
            onChange={(passes) => patch({ passes: Math.round(passes) })}
          />
        </div>
        {layer.mode === "fill" && (
          <>
            <div className="field-grid">
              <Numeric
                label="Stroke spacing"
                value={layer.spacing}
                min={0.02}
                max={1000}
                step={0.05}
                unit="mm"
                onChange={(spacing) => patch({ spacing })}
              />
              <Numeric
                label="Fill angle"
                value={layer.angle}
                min={-360}
                max={360}
                unit="°"
                onChange={(angle) => patch({ angle })}
              />
            </div>
            <div className="selection-actions">
              <button onClick={() => patch({ angle: 0, orientations: 1 })}>
                Horizontal
              </button>
              <button onClick={() => patch({ angle: 90, orientations: 1 })}>
                Vertical
              </button>
              <button onClick={() => patch({ angle: 0, orientations: 2 })}>
                Both
              </button>
            </div>
            <Numeric
              label="Orientations"
              value={layer.orientations}
              min={1}
              max={8}
              onChange={(orientations) =>
                patch({ orientations: Math.round(orientations) })
              }
            />
          </>
        )}
        <div className="layer-flags">
          <label>
            <input
              type="checkbox"
              checked={layer.constantPower}
              onChange={(e) => patch({ constantPower: e.target.checked })}
            />{" "}
            Constant power (M3)
          </label>
        </div>
        <p className="section-note">
          Off uses dynamic power (M4), which lowers power while the head slows
          at corners and on dense curves. A diode laser can stop firing there
          and leave gaps. Turn this on for cutting and line work; corners burn
          slightly darker.
        </p>
        <Numeric
          label="Overscan"
          value={layer.overscan}
          min={0}
          max={100}
          step={0.1}
          unit="mm"
          onChange={(overscan) => patch({ overscan })}
        />
        <p className="section-note">
          Laser-off lead-in and lead-out for hatch and image scanlines. Zero
          disables overscan. Leave this much space around your artwork.
        </p>
        <button
          className="button secondary"
          disabled={!imageCount}
          onClick={onAdjustImages}
        >
          Adjust images ({imageCount})
        </button>
        <p className="section-note">
          Images always raster scan using this layer’s image adjustments, speed
          and power. Vector mode applies to geometric shapes.
        </p>
        <p className="section-note">
          Settings apply to every object assigned to this layer. Layers run in
          numerical order. Dimmed layers still engrave; disabled layers do not.
        </p>
      </section>
    </div>
  );
}
