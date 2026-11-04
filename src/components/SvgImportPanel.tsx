import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Upload,
  FileCode2,
  Braces,
  ArrowRight,
  Check,
  Layers,
  Scan,
  LocateFixed,
  RotateCcw,
  AlertTriangle,
  LoaderCircle,
  FolderOpen,
  Ruler,
  Route,
  Link2,
} from "lucide-react";
import type { MachineProfile, Shape } from "../core/types";
import { parseSvg, type SvgImportResult } from "../core/svg";
import {
  fitSvgToMachine,
  measureSvg,
  placeSvg,
  type SvgPlacementOptions,
} from "../core/svg-layout";
import WorkspaceCanvas from "./WorkspaceCanvas";
import "./svg-import.css";

export interface SvgInput {
  text: string;
  filename: string;
}
interface Props {
  layerName?: string;
  initial: SvgInput | null;
  machine: MachineProfile;
  onImport: (shapes: Shape[]) => void;
  onClose: () => void;
  onOpenProject: () => void;
}
const noop = () => {};
const fixed = (n: number) => Number(n.toFixed(3));
function Field({
  label,
  value,
  unit,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  unit?: string;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState(String(fixed(value)));
  useEffect(() => setDraft(String(fixed(value))), [value]);
  function commit() {
    const n = Number(draft);
    if (
      draft.trim() &&
      Number.isFinite(n) &&
      (min === undefined || n >= min) &&
      (max === undefined || n <= max)
    )
      onChange(n);
    else setDraft(String(fixed(value)));
  }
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
function Note({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="svg-feature-note">
      {icon}
      <div>
        <strong>{title}</strong>
        <p>{children}</p>
      </div>
    </div>
  );
}
export default function SvgImportPanel({
  layerName = "Active layer",
  initial,
  machine,
  onImport,
  onClose,
  onOpenProject,
}: Props) {
  const [result, setResult] = useState<SvgImportResult | null>(null);
  const [filename, setFilename] = useState("");
  const [source, setSource] = useState(initial?.text ?? "");
  const [entry, setEntry] = useState<"file" | "paste">("file");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<SvgPlacementOptions>({
    scale: 1,
    rotation: 0,
    x: 0,
    y: 0,
    combine: true,
    name: "Imported SVG",
    speed: 1200,
    power: 20,
    passes: 1,
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current++;
    };
  }, []);
  async function load(text: string, name: string) {
    const token = ++request.current;
    setLoading(true);
    setError("");
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      if (!alive.current || token !== request.current) return;
      const parsed = parseSvg(text);
      const b = measureSvg(parsed.shapes).bounds;
      setResult(parsed);
      setFilename(name);
      setSource(text);
      setOptions({
        scale: 1,
        rotation: 0,
        x: (machine.width - b.width) / 2,
        y: (machine.height - b.height) / 2,
        combine: true,
        name: (
          parsed.title ||
          name.replace(/\.svg$/i, "") ||
          "Imported SVG"
        ).slice(0, 100),
        speed: 1200,
        power: 20,
        passes: 1,
      });
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current && token === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    if (initial) void load(initial.text, initial.filename);
  }, [initial]);
  async function chooseFile(file: File) {
    if (!/\.svg$/i.test(file.name)) {
      setError("Choose an SVG file, or use Open project for a .ngrave file.");
      return;
    }
    if (file.size > 2_000_000) {
      setError(
        "SVG files can be up to 2 MB. Simplify the artwork before importing.",
      );
      return;
    }
    const token = ++request.current;
    setLoading(true);
    try {
      const text = await file.text();
      if (!alive.current || token !== request.current) return;
      await load(text, file.name);
    } catch (e) {
      if (alive.current && token === request.current) {
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      }
    }
  }
  async function sample() {
    const token = ++request.current;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}samples/rosette-plate.svg`);
      if (!response.ok) throw new Error("The sample SVG could not be loaded.");
      const text = await response.text();
      if (!alive.current || token !== request.current) return;
      await load(text, "rosette-plate.svg");
    } catch (e) {
      if (alive.current && token === request.current) {
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      }
    }
  }
  const measured = useMemo(
    () => (result ? measureSvg(result.shapes) : null),
    [result],
  );
  const preview = useMemo(() => {
    if (!result) return { shapes: [] as Shape[], bounds: null, error: "" };
    try {
      const shapes = placeSvg(result.shapes, options);
      return { shapes, bounds: measureSvg(shapes).bounds, error: "" };
    } catch (e) {
      return {
        shapes: [] as Shape[],
        bounds: null,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }, [result, options]);
  const outside =
    preview.bounds &&
    (preview.bounds.minX < -0.00001 ||
      preview.bounds.minY < -0.00001 ||
      preview.bounds.maxX > machine.width + 0.00001 ||
      preview.bounds.maxY > machine.height + 0.00001);
  const patch = (values: Partial<SvgPlacementOptions>) => {
    setError("");
    setOptions((o) => ({ ...o, ...values }));
  };
  function center() {
    if (preview.bounds)
      patch({
        x: (machine.width - preview.bounds.width) / 2,
        y: (machine.height - preview.bounds.height) / 2,
      });
  }
  function fit() {
    if (!result) return;
    try {
      const rotated = placeSvg(result.shapes, {
        ...options,
        name: "Import preview",
        scale: 1,
        x: 0,
        y: 0,
      });
      const padding = Math.min(10, machine.width * 0.05, machine.height * 0.05);
      patch(fitSvgToMachine(rotated, machine, padding));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  function resetSize() {
    if (!measured) return;
    patch({
      scale: 1,
      rotation: 0,
      x: (machine.width - measured.bounds.width) / 2,
      y: (machine.height - measured.bounds.height) / 2,
    });
  }
  const warningCount = result?.warnings.length ?? 0;
  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".svg,image/svg+xml"
        className="hidden"
        aria-label="SVG file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void chooseFile(f);
          e.target.value = "";
        }}
      />
      {!result ? (
        <div className="svg-import-start">
          <div className="svg-import-entry">
            <div className="svg-source-tabs">
              <button
                className={entry === "file" ? "active" : ""}
                onClick={() => setEntry("file")}
              >
                <Upload size={14} /> Upload file
              </button>
              <button
                className={entry === "paste" ? "active" : ""}
                onClick={() => setEntry("paste")}
              >
                <Braces size={15} /> Paste SVG
              </button>
            </div>
            {entry === "file" ? (
              <div className="svg-drop-zone">
                <div className="svg-file-symbol">
                  <FileCode2 size={38} strokeWidth={1.3} />
                </div>
                <h3>Import a vector design</h3>
                <p>Drop an SVG here, or choose one from your computer.</p>
                <button
                  className="button primary"
                  disabled={loading}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={15} /> Choose SVG file
                </button>
                <small>SVG · up to 2 MB · vector outlines</small>
                <button
                  className="text-button svg-sample"
                  disabled={loading}
                  onClick={() => void sample()}
                >
                  Try the rosette plate <ArrowRight size={14} />
                </button>
              </div>
            ) : (
              <div className="svg-paste">
                <label htmlFor="svg-markup">SVG MARKUP</label>
                <textarea
                  id="svg-markup"
                  aria-label="SVG markup"
                  spellCheck={false}
                  value={source}
                  placeholder={
                    '<svg width="100mm" height="80mm"\n     viewBox="0 0 100 80">\n  <circle cx="50" cy="40" r="25" />\n</svg>'
                  }
                  onChange={(e) => setSource(e.target.value)}
                />
                <button
                  className="button primary"
                  disabled={loading || !source.trim()}
                  onClick={() => void load(source, "pasted-artwork.svg")}
                >
                  Preview SVG <ArrowRight size={14} />
                </button>
              </div>
            )}
            {loading && (
              <div className="svg-loading" role="status">
                <LoaderCircle size={16} /> Reading vector geometry…
              </div>
            )}
            {error && (
              <div className="svg-import-error" role="alert">
                <AlertTriangle size={16} />
                <span>{error}</span>
              </div>
            )}
          </div>
          <aside className="svg-import-intro">
            <span className="tiny-label">FROM FILE TO WORKSPACE</span>
            <h3>
              Your artwork,
              <br />
              ready for the laser.
            </h3>
            <Note icon={<Ruler size={19} />} title="Keep real dimensions">
              Physical units and the SVG viewBox set the initial size.
            </Note>
            <Note icon={<Scan size={19} />} title="Place it with precision">
              Preview, resize and center the artwork on your {machine.width} ×{" "}
              {machine.height} mm bed.
            </Note>
            <Note icon={<Layers size={19} />} title="Make it editable">
              Keep the design together or import its objects separately.
            </Note>
            <div className="svg-outline-note">
              Imports vector outlines. Raster images and text need to be
              converted to paths first.
            </div>
          </aside>
        </div>
      ) : (
        <div className="svg-import-review">
          <div className="svg-preview-column">
            <div className="svg-file-heading">
              <FileCode2 size={19} />
              <div>
                <strong>{filename}</strong>
                <span>
                  Document {fixed(result.width)} × {fixed(result.height)} mm ·{" "}
                  {result.pathCount.toLocaleString()} paths
                </span>
              </div>
              <button
                className="text-button"
                disabled={loading}
                onClick={() => {
                  setResult(null);
                  setError("");
                }}
              >
                Change file
              </button>
            </div>
            <div className="svg-preview-canvas">
              <WorkspaceCanvas
                shapes={preview.shapes}
                selectedId={null}
                machine={machine}
                tool="pan"
                onSelect={noop}
                onChange={noop}
                onCreate={noop}
                onTarget={noop}
                showGrid
                showTravel={false}
              />
              <span className="svg-preview-badge">IMPORT PREVIEW</span>
            </div>
            <div className="svg-preview-stats">
              <span>
                <Route size={13} />
                {result.pathCount.toLocaleString()} paths
              </span>
              <span>{measured?.closedPaths.toLocaleString()} closed</span>
              <span>{result.pointCount.toLocaleString()} points</span>
              <span>
                {preview.shapes.length} editable{" "}
                {preview.shapes.length === 1 ? "object" : "objects"}
              </span>
            </div>
            {warningCount > 0 && (
              <div className="svg-warning-list">
                <div>
                  <AlertTriangle size={16} />
                  <strong>
                    Review {warningCount} import{" "}
                    {warningCount === 1 ? "note" : "notes"}
                  </strong>
                </div>
                <ul>
                  {result.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="svg-preview-footnote">
              Imports path contours and stroke centerlines. Fill areas and
              stroke thickness are not reproduced.
            </p>
          </div>
          <aside className="svg-placement-panel">
            <label className="full-label">
              OBJECT NAME
              <input
                aria-label="Imported object name"
                value={options.name}
                maxLength={100}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <div className="svg-settings-heading">
              <h4>Artwork size</h4>
              <span>
                <Link2 size={11} /> Linked
              </span>
            </div>
            <div className="field-grid">
              <Field
                label="Import width"
                value={(measured?.bounds.width ?? 0) * options.scale}
                unit="mm"
                min={0.001}
                onChange={(v) => {
                  if (measured?.bounds.width)
                    patch({ scale: v / measured.bounds.width });
                }}
              />
              <Field
                label="Import height"
                value={(measured?.bounds.height ?? 0) * options.scale}
                unit="mm"
                min={0.001}
                onChange={(v) => {
                  if (measured?.bounds.height)
                    patch({ scale: v / measured.bounds.height });
                }}
              />
              <Field
                label="Import scale"
                value={options.scale * 100}
                unit="%"
                min={0.001}
                onChange={(v) => patch({ scale: v / 100 })}
              />
              <Field
                label="Import rotation"
                value={options.rotation}
                unit="°"
                onChange={(v) => patch({ rotation: v })}
              />
            </div>
            <div className="svg-placement-actions">
              <button onClick={resetSize}>
                <RotateCcw size={13} /> Original size
              </button>
              <button onClick={fit}>
                <Scan size={13} /> Fit to bed
              </button>
            </div>
            <div className="svg-settings-heading">
              <h4>Position</h4>
              <span>Lower-left / mm</span>
            </div>
            <div className="field-grid">
              <Field
                label="Import X"
                value={options.x}
                unit="mm"
                onChange={(v) => patch({ x: v })}
              />
              <Field
                label="Import Y"
                value={options.y}
                unit="mm"
                onChange={(v) => patch({ y: v })}
              />
            </div>
            <button className="svg-center-button" onClick={center}>
              <LocateFixed size={14} /> Center on bed
            </button>
            <div className="svg-settings-heading">
              <h4>Import as</h4>
            </div>
            <div className="svg-object-mode">
              <button
                className={options.combine ? "active" : ""}
                onClick={() => patch({ combine: true })}
              >
                <Layers size={14} /> One object
              </button>
              <button
                className={!options.combine ? "active" : ""}
                onClick={() => patch({ combine: false })}
              >
                <Braces size={14} /> Separate
              </button>
            </div>
            <p className="section-note">
              {options.combine
                ? "Move and resize the entire artwork together."
                : "Each SVG element can be positioned and assigned to a layer."}
            </p>
            <div className="svg-settings-heading">
              <h4>Operation layer</h4>
            </div>
            <p className="section-note">
              Imported shapes join <strong>{layerName}</strong>. Change their
              layer in the inspector; speed, power and mode come from that
              layer.
            </p>
            {(outside || preview.error || error) && (
              <div className="svg-import-error" role="alert">
                <AlertTriangle size={15} />
                <span>
                  {preview.error ||
                    error ||
                    "Artwork outside the working area will be clipped when preparing an engraving job."}
                </span>
              </div>
            )}
          </aside>
        </div>
      )}
      <footer className="modal-footer svg-import-footer">
        {!result ? (
          <button className="text-button" onClick={onOpenProject}>
            <FolderOpen size={14} /> Open .ngrave project
          </button>
        ) : (
          <span className="section-note">
            {preview.bounds
              ? `${fixed(preview.bounds.width)} × ${fixed(preview.bounds.height)} mm placed bounds`
              : "Vector outlines"}
            {outside ? " · outside bed" : ""}
          </span>
        )}
        <div>
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          {result && (
            <button
              className="button primary"
              disabled={
                loading ||
                !preview.shapes.length ||
                Boolean(preview.error) ||
                Boolean(error) ||
                !options.name.trim()
              }
              onClick={() => onImport(preview.shapes)}
            >
              <Check size={15} /> Add to workspace
            </button>
          )}
        </div>
      </footer>
    </>
  );
}
