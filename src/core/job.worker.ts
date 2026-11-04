import { generateJob } from "./gcode";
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
