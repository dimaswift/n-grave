import { generateJob } from "./gcode";
// Announces that the module loaded, so the page can tell a worker that never
// started (missing script, dev server gone) from one that crashed mid-job.
self.postMessage({ ready: true });
self.onmessage = (event) => {
  const { shapes, machine, options } = event.data;
  try {
    self.postMessage({
      job: generateJob(shapes, machine, options),
      error: null,
    });
  } catch (error) {
    self.postMessage({
      job: null,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
