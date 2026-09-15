import { useState } from "react";
import type { Layer, Shape } from "../core/types";
import { fitSelectionToGuide, scaleSelection } from "../core/selection";
export default function SelectionTools({
  selection,
  guides,
  layers,
  activeId,
  onChange,
  onLayer,
  onEditLayer,
  onTrace,
  onError,
}: {
  selection: Shape[];
  guides: Shape[];
  layers: Layer[];
  activeId: string;
  onChange: (s: Shape[]) => void;
  onLayer: (id: string) => void;
  onEditLayer: (id: string) => void;
  onTrace: (s: Shape) => void;
  onError: (e: unknown) => void;
}) {
  const [guideId, setGuideId] = useState(""),
    [scale, setScale] = useState("100");
  const artwork = selection.filter((s) => s.kind !== "guide");
  const guide =
    guides.find((g) => g.id === guideId && g.visible) ??
    guides.find((g) => g.visible);
  const common = artwork.every((s) => s.layerId === artwork[0]?.layerId)
    ? artwork[0]?.layerId
    : "";
  const run = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      onError(e);
    }
  };
  return (
    <section className="inspector-section selection-tools">
      {artwork.length > 0 && (
        <>
          <h4>Operation layer</h4>
          <select
            aria-label="Assign layer"
            value={common ?? activeId}
            onChange={(e) => onLayer(e.target.value)}
          >
            {!common && (
              <option value="" disabled>
                Mixed layers
              </option>
            )}
            {layers.map((l) => (
              <option key={l.id} value={l.id}>
                {l.order} · {l.name} · {l.mode}
              </option>
            ))}
          </select>
          <button
            className="button secondary"
            onClick={() => onEditLayer(common || activeId)}
          >
            Edit layer settings
          </button>
        </>
      )}
      {selection.length > 0 && (
        <>
          <h4>Scale selection</h4>
          <div className="scale-row">
            <input
              aria-label="Scale selection percent"
              type="number"
              min="0.01"
              step="1"
              value={scale}
              onChange={(e) => setScale(e.target.value)}
            />
            <span>%</span>
            <button
              onClick={() =>
                run(() => {
                  onChange(scaleSelection(selection, Number(scale) / 100));
                  setScale("100");
                })
              }
            >
              Apply scale
            </button>
          </div>
        </>
      )}
      {artwork.length > 0 && (
        <>
          <h4>Fixture placement</h4>
          <select
            aria-label="Fit target guide"
            value={guide?.id ?? ""}
            onChange={(e) => setGuideId(e.target.value)}
          >
            <option value="" disabled>
              No guide available
            </option>
            {guides
              .filter((g) => g.visible)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
          </select>
          <button
            className="button secondary"
            disabled={!guide}
            onClick={() =>
              run(() => onChange(fitSelectionToGuide(artwork, guide!)))
            }
          >
            Fit guide
          </button>
          <p className="section-note">
            Fits and centers the selection with its proportions intact. Drag
            near a fixture corner or center to snap. Hold Alt to move freely.
          </p>
        </>
      )}
      {selection.length === 1 && selection[0].kind === "guide" && (
        <button
          className="button primary"
          onClick={() => onTrace(selection[0])}
        >
          Trace fixture
        </button>
      )}
    </section>
  );
}
