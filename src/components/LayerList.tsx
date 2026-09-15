import {
  Eye,
  EyeOff,
  Power,
  LockKeyhole,
  Unlock,
  Ruler,
  Layers,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import type { Shape, Layer } from "../core/types";

export default function LayerList({
  shapes,
  layers,
  onEditLayer,
  guides,
  selectedIds,
  onSelect,
  onChange,
  onReorder,
}: {
  shapes: Shape[];
  layers: Layer[];
  onEditLayer: (id: string) => void;
  guides: Shape[];
  selectedIds: string[];
  onSelect: (id: string, additive: boolean) => void;
  onChange: (shape: Shape) => void;
  onReorder: (direction: -1 | 1) => void;
}) {
  const row = (shape: Shape, index: number) => (
    <div
      key={shape.id}
      className={`object-row layer-row ${selectedIds.includes(shape.id) ? "selected" : ""} ${!shape.visible ? "disabled-layer" : ""} ${shape.dimmed ? "dimmed-layer" : ""}`}
    >
      <button
        className="object-select"
        onClick={(e) =>
          onSelect(shape.id, e.shiftKey || e.metaKey || e.ctrlKey)
        }
      >
        {shape.kind === "guide" ? (
          <Ruler size={16} />
        ) : (
          <span className="layer-order">
            {String(index + 1).padStart(2, "0")}
          </span>
        )}
        <span>
          {shape.name}
          <small>
            {shape.kind === "guide"
              ? "Persistent fixture guide"
              : `${shape.kind}`}
            {!shape.visible ? " · disabled" : shape.dimmed ? " · dimmed" : ""}
          </small>
        </span>
      </button>
      <div className="layer-switches">
        <button
          aria-label={`${shape.dimmed ? "Show" : "Hide"} ${shape.name}`}
          title="Hide: dim on canvas, keep in job"
          aria-pressed={Boolean(shape.dimmed)}
          onClick={() => onChange({ ...shape, dimmed: !shape.dimmed })}
        >
          {shape.dimmed ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
        <button
          aria-label={`${shape.visible ? "Disable" : "Enable"} ${shape.name}`}
          title="Disable: remove from canvas and job"
          aria-pressed={!shape.visible}
          onClick={() => onChange({ ...shape, visible: !shape.visible })}
        >
          <Power size={13} />
        </button>
        <button
          aria-label={`${shape.locked ? "Unlock" : "Lock"} ${shape.name}`}
          title="Lock canvas position"
          aria-pressed={Boolean(shape.locked)}
          onClick={() => onChange({ ...shape, locked: !shape.locked })}
        >
          {shape.locked ? <LockKeyhole size={13} /> : <Unlock size={13} />}
        </button>
      </div>
    </div>
  );
  return (
    <div className="layer-list">
      <div className="layer-help">Shift-click to select multiple</div>
      {guides.length > 0 && (
        <>
          <div className="layer-section-title">
            <Ruler size={12} /> MACHINE GUIDES <span>{guides.length}</span>
          </div>
          {guides.map(row)}
        </>
      )}
      <div className="layer-section-title">
        <Layers size={12} /> ENGRAVING ORDER
        <span className="layer-order-actions">
          <button
            aria-label="Move selected layers earlier"
            onClick={() => onReorder(-1)}
            disabled={
              !selectedIds.some((id) => shapes.some((s) => s.id === id))
            }
          >
            <ArrowUp size={13} />
          </button>
          <button
            aria-label="Move selected layers later"
            onClick={() => onReorder(1)}
            disabled={
              !selectedIds.some((id) => shapes.some((s) => s.id === id))
            }
          >
            <ArrowDown size={13} />
          </button>
        </span>
      </div>
      {shapes.length ? (
        [...layers]
          .sort((a, b) => a.order - b.order)
          .map((layer) => (
            <div
              className={`object-layer-group ${!layer.enabled ? "disabled-layer" : ""}`}
              key={layer.id}
            >
              <button
                className="object-layer-heading"
                onClick={() => onEditLayer(layer.id)}
              >
                <i style={{ background: layer.color }} />
                <b>{layer.order.toString().padStart(2, "0")}</b>
                <span>
                  {layer.name}
                  <small>
                    {layer.mode} · {layer.power}%
                    {!layer.enabled
                      ? " · disabled"
                      : layer.dimmed
                        ? " · dimmed"
                        : ""}
                  </small>
                </span>
              </button>
              {shapes.filter((s) => s.layerId === layer.id).map(row)}
            </div>
          ))
      ) : (
        <p className="layer-empty">
          Draw, import, or generate your first shape.
        </p>
      )}
    </div>
  );
}
