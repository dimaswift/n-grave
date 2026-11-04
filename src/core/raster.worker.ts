import { processRaster } from "./raster";
self.onmessage = (event) => {
  const { image, width, height, settings } = event.data;
  try {
    const pixels = processRaster(image, width, height, settings);
    self.postMessage({ pixels }, { transfer: [pixels.buffer] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
