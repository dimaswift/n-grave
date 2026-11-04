import { useEffect, useState } from "react";
import type { Job, MachineProfile, Shape, Point } from "../core/types";
export interface JobInput {
  shapes: Shape[];
  machine: MachineProfile;
  options: { dryRun: boolean; startPosition?: Point };
}
export function usePreparedJob(input: JobInput) {
  const [result, setResult] = useState<{
    input: JobInput;
    job: Job | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    const worker = new Worker(
      new URL("../core/job.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = (e) => setResult({ ...e.data, input });
    worker.onerror = () =>
      setResult({
        input,
        job: null,
        error:
          "Job preparation failed. Reduce image DPI or geometry complexity.",
      });
    worker.postMessage(input);
    return () => worker.terminate();
  }, [input]);
  return result?.input === input
    ? { ...result, pending: false }
    : { job: null, error: null, pending: true };
}
