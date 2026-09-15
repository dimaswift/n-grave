import { useEffect, useState } from "react";
import {
  Copy,
  Trash2,
  LocateFixed,
  RotateCcw,
  RotateCw,
  EyeOff,
  Power,
  Ruler,
  LockKeyhole,
} from "lucide-react";
import type { MachineProfile, Shape, ShapeParameters } from "../core/types";
import {
  boundsOfPoints,
  worldPaths,
  getShapeParameters,
  regenerateShape,
} from "../core/geometry";

function Field({
  label,
  value,
  onChange,
  min = 0.001,
  max = 100000,
  unit = "mm",
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  unit?: string;
}) {
  const [draft, setDraft] = useState(String(Number(value.toFixed(3))));
  useEffect(() => setDraft(String(Number(value.toFixed(3)))), [value]);
  const commit = () => {
    const n = Number(draft);
    if (draft.trim() && Number.isFinite(n) && n >= min && n <= max) onChange(n);
    setDraft(String(Number(value.toFixed(3))));
  };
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
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        {unit && <small>{unit}</small>}
      </div>
    </label>
  );
}
export function ParameterPanel({
  shape,
  onChange,
  onError,
}: {
  shape: Shape;
  onChange: (s: Shape) => void;
  onError: (e: unknown) => void;
}) {
  const p = getShapeParameters(shape);
  const origin = shape.kind === "guide" ? worldPaths(shape)[0].points[0] : null;
  const change = (patch: ShapeParameters) => {
    try {
      const next = regenerateShape(shape, patch);
      if (origin) {
        const nextOrigin = worldPaths(next)[0].points[0];
        next.x += origin.x - nextOrigin.x;
        next.y += origin.y - nextOrigin.y;
      }
      onChange(next);
    } catch (e) {
      onError(e);
    }
  };
  if (shape.kind === "guide")
    return (
      <section className="inspector-section guide-inspector">
        <h4>
          <Ruler size={15} /> Placement guide
        </h4>
        <p className="section-note">
          Saved with this machine across projects and jobs. This measured
          outline is never engraved.
        </p>
        <div className="field-grid">
          <Field
            label="Guide origin X"
            value={origin!.x}
            min={-100000}
            onChange={(x) => onChange({ ...shape, x: shape.x + x - origin!.x })}
          />
          <Field
            label="Guide origin Y"
            value={origin!.y}
            min={-100000}
            onChange={(y) => onChange({ ...shape, y: shape.y + y - origin!.y })}
          />
          <Field
            label="Guide width"
            value={p.width!}
            onChange={(width) => change({ width })}
          />
          <Field
            label="Guide height"
            value={p.height!}
            onChange={(height) => change({ height })}
          />
        </div>
        <button
          className={`button secondary ${shape.locked ? "active" : ""}`}
          onClick={() => onChange({ ...shape, locked: !shape.locked })}
        >
          <LockKeyhole size={14} />
          {shape.locked ? "Unlock guide position" : "Lock guide position"}
        </button>
        <p className="section-note">
          Guide origin marks the outline’s lower-left corner before rotation.
          Changing guide dimensions keeps that anchor fixed. Match it to your
          physical fixture using millimeters.
        </p>
      </section>
    );
  if (!["gear", "ellipse", "spiral", "rectangle"].includes(shape.kind))
    return null;
  return (
    <section className="inspector-section parameter-panel">
      <h4>
        Shape parameters <span>LIVE</span>
      </h4>
      <div className="field-grid">
        {(shape.kind === "ellipse" || shape.kind === "rectangle") && (
          <>
            <Field
              label="Shape width"
              value={p.width!}
              onChange={(width) => change({ width })}
            />
            <Field
              label="Shape height"
              value={p.height!}
              onChange={(height) => change({ height })}
            />
            {shape.kind === "ellipse" && (
              <Field
                label="Circle diameter"
                value={p.width!}
                onChange={(diameter) =>
                  change({ width: diameter, height: diameter })
                }
              />
            )}
          </>
        )}
        {(shape.kind === "gear" || shape.kind === "spiral") && (
          <Field
            label="Diameter"
            value={p.radius! * 2}
            onChange={(diameter) => {
              const ratio = diameter / (p.radius! * 2);
              change({
                radius: diameter / 2,
                ...(shape.kind === "gear"
                  ? {
                      toothDepth: p.toothDepth! * ratio,
                      holeDiameter: p.holeDiameter! * ratio,
                    }
                  : {}),
              });
            }}
          />
        )}
        {shape.kind === "gear" && (
          <>
            <Field
              label="Teeth"
              value={p.teeth!}
              min={3}
              max={500}
              unit=""
              onChange={(teeth) => change({ teeth: Math.round(teeth) })}
            />
            <Field
              label="Tooth depth"
              value={p.toothDepth!}
              onChange={(toothDepth) => change({ toothDepth })}
            />
            <Field
              label="Hole diameter"
              value={p.holeDiameter!}
              min={0}
              onChange={(holeDiameter) => change({ holeDiameter })}
            />
          </>
        )}
        {shape.kind === "spiral" && (
          <Field
            label="Turns"
            value={p.turns!}
            min={0.01}
            max={100}
            unit=""
            onChange={(turns) => change({ turns })}
          />
        )}
      </div>
      <p className="section-note">
        Geometry updates immediately. Dimensions are millimeters; teeth and
        turns are counts.
      </p>
    </section>
  );
}

export function MultiSelectionPanel({
  shapes,
  machine,
  onChange,
  onDelete,
  onDuplicate,
  onReorder,
}: {
  shapes: Shape[];
  machine: MachineProfile;
  onChange: (s: Shape[]) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onReorder: (d: -1 | 1) => void;
}) {
  const b = boundsOfPoints(
    shapes.flatMap((s) => worldPaths(s).flatMap((p) => p.points)),
  );
  const cx = (b.minX + b.maxX) / 2,
    cy = (b.minY + b.maxY) / 2;
  const move = (dx: number, dy: number) =>
    onChange(shapes.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy })));
  const scale = (factor: number) =>
    onChange(
      shapes.map((s) => ({
        ...s,
        x: cx + (s.x - cx) * factor,
        y: cy + (s.y - cy) * factor,
        scaleX: s.scaleX * factor,
        scaleY: s.scaleY * factor,
      })),
    );
  const rotate = (angle: number) => {
    const a = (angle * Math.PI) / 180,
      c = Math.cos(a),
      t = Math.sin(a);
    onChange(
      shapes.map((s) => ({
        ...s,
        x: cx + (s.x - cx) * c - (s.y - cy) * t,
        y: cy + (s.x - cx) * t + (s.y - cy) * c,
        rotation: s.rotation + angle,
      })),
    );
  };
  const patch = (values: Partial<Shape>) =>
    onChange(shapes.map((s) => ({ ...s, ...values })));
  return (
    <>
      <div className="selection-heading">
        <h3>{shapes.length} objects selected</h3>
        <p>Move, resize, and set their operation together.</p>
      </div>
      <section className="inspector-section">
        <h4>
          Selection bounds <span>mm</span>
        </h4>
        <div className="field-grid">
          <Field
            label="Selection X"
            value={b.minX}
            min={-100000}
            onChange={(x) => move(x - b.minX, 0)}
          />
          <Field
            label="Selection Y"
            value={b.minY}
            min={-100000}
            onChange={(y) => move(0, y - b.minY)}
          />
          <Field
            label="Selection width"
            value={b.width}
            onChange={(w) => {
              if (b.width) scale(w / b.width);
            }}
          />
          <Field
            label="Selection height"
            value={b.height}
            onChange={(h) => {
              if (b.height) scale(h / b.height);
            }}
          />
        </div>
        <p className="section-note">
          Width and height are linked. Canvas locks prevent dragging; these
          controls edit the selected objects explicitly.
        </p>
        <div className="selection-actions">
          <button
            onClick={() =>
              move(machine.width / 2 - cx, machine.height / 2 - cy)
            }
          >
            <LocateFixed size={14} />
            Center
          </button>
          <button onClick={() => rotate(-90)}>
            <RotateCcw size={14} />
            −90°
          </button>
          <button onClick={() => rotate(90)}>
            <RotateCw size={14} />
            +90°
          </button>
        </div>
      </section>
      <section className="inspector-section">
        <h4>Object controls</h4>
        <div className="selection-actions">
          <button
            onClick={() => patch({ dimmed: !shapes.every((s) => s.dimmed) })}
          >
            <EyeOff size={14} />
            {shapes.every((s) => s.dimmed) ? "Show selected" : "Hide selected"}
          </button>
          <button
            onClick={() => patch({ visible: !shapes.some((s) => s.visible) })}
          >
            <Power size={14} />
            {shapes.some((s) => s.visible)
              ? "Disable selected"
              : "Enable selected"}
          </button>
          <button
            onClick={() => patch({ locked: !shapes.every((s) => s.locked) })}
          >
            <LockKeyhole size={14} />
            {shapes.every((s) => s.locked)
              ? "Unlock selected"
              : "Lock selected"}
          </button>
          <button onClick={onDuplicate}>
            <Copy size={14} />
            Duplicate
          </button>
          <button onClick={onDelete}>
            <Trash2 size={14} />
            Delete
          </button>
          <button onClick={() => onReorder(-1)}>Earlier in job</button>
          <button onClick={() => onReorder(1)}>Later in job</button>
        </div>
      </section>
    </>
  );
}
