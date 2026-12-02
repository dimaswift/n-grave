import { useEffect, useState } from "react";
import { generateJob } from "../core/gcode";
import type { Job, MachineProfile, Shape, Point } from "../core/types";
export interface JobInput {
  shapes: Shape[];
  machine: MachineProfile;
  options: { dryRun: boolean; startPosition?: Point };
}
type Outcome = { job: Job | null; error: string | null };
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Prepares the job in a worker so the editor stays responsive. If the worker
 * cannot start at all (its script failed to load, e.g. the dev server stopped
 * or the browser blocks module workers), the job is prepared on the page
 * instead: slower for large jobs, but it never blocks engraving.
 */
export function usePreparedJob(input: JobInput) {
  const [result, setResult] = useState<(Outcome & { input: JobInput }) | null>(
    null,
  );
  useEffect(() => {
    let settled = false,
      ready = false,
      worker: Worker | null = null,
      timer: number | undefined;
    const finish = (outcome: Outcome) => {
      if (settled) return;
      settled = true;
      worker?.terminate();
      setResult({ ...outcome, input });
    };
    const prepareHere = () => {
      worker?.terminate();
      worker = null;
      // Yield first so the pending state can paint.
      timer = window.setTimeout(() => {
        try {
          finish({
            job: generateJob(input.shapes, input.machine, input.options),
            error: null,
          });
        } catch (error) {
          finish({ job: null, error: message(error) });
        }
      });
    };
    try {
      worker = new Worker(new URL("../core/job.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      prepareHere();
      return () => {
        settled = true;
        window.clearTimeout(timer);
      };
    }
    worker.onmessage = (e) => {
      if (e.data?.ready) ready = true;
      else finish(e.data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      if (!ready) prepareHere();
      else
        finish({
          job: null,
          error: `Job preparation crashed${e.message ? `: ${e.message}` : ""}. Reduce image DPI or geometry complexity.`,
        });
    };
    worker.onmessageerror = () =>
      finish({ job: null, error: "Job preparation returned unreadable data." });
    worker.postMessage(input);
    return () => {
      settled = true;
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [input]);
  return result?.input === input
    ? { ...result, pending: false }
    : { job: null, error: null, pending: true };
}
