import { useState } from "react";
import { Route, Braces, Download } from "lucide-react";
import type { Job, MachineProfile, Shape } from "../core/types";
import { downloadFile } from "../core/project";
import WorkspaceCanvas from "./WorkspaceCanvas";
const noop = () => {};
export default function JobPreview({
  job,
  machine,
  guides,
  name,
}: {
  job: Job | null;
  machine: MachineProfile;
  guides: Shape[];
  name: string;
}) {
  const [view, setView] = useState<"path" | "code">("path");
  return (
    <div className="job-output">
      <div className="job-output-tabs">
        <button
          className={view === "path" ? "active" : ""}
          onClick={() => setView("path")}
        >
          <Route size={14} />
          Machine path
        </button>
        <button
          className={view === "code" ? "active" : ""}
          onClick={() => setView("code")}
        >
          <Braces size={14} />
          G-code
        </button>
        <button
          aria-label="Download G-code"
          disabled={!job}
          onClick={() =>
            job && downloadFile(`${name}.gcode`, job.lines.join("\n") + "\n")
          }
        >
          <Download size={15} />
        </button>
      </div>
      {view === "path" ? (
        <>
          <div className="job-path-canvas">
            <WorkspaceCanvas
              shapes={[...guides, ...(job?.previewShapes ?? [])]}
              jobMoves={job?.moves}
              selectedId={null}
              machine={machine}
              tool="pan"
              onSelect={noop}
              onChange={noop}
              onCreate={noop}
              onTarget={noop}
              showTravel
              showGrid
            />
          </div>
          <div className="job-path-legend">
            <span>━ Engraving</span>
            <span className="travel-key">┄ Laser-off travel</span>
            <span>→ Direction</span>
          </div>
          <p className="job-path-note">
            Shows the clipped program in execution order, including repeated
            passes. The first travel starts at the reported head position when
            connected, otherwise work zero.
          </p>
        </>
      ) : (
        <div className="gcode-preview">
          <pre>
            {job?.lines
              .map((l, i) => `${String(i + 1).padStart(4, " ")}   ${l}`)
              .slice(0, 2000)
              .join("\n") ?? "No engraving paths inside the working area."}
            {job && job.lines.length > 2000
              ? "\n… download the full program"
              : ""}
          </pre>
        </div>
      )}
    </div>
  );
}
