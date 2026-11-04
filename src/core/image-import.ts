import { createShape } from "./geometry";
import { encodePixels } from "./raster";
import type { MachineProfile, Shape } from "./types";
export async function importImage(
  file: File,
  machine: MachineProfile,
): Promise<Shape> {
  if (!/\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name))
    throw new Error("Choose a PNG, JPEG, WebP, BMP or GIF image.");
  if (file.size > 20_000_000)
    throw new Error("Import image files up to 20 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(
      1,
      2048 / Math.max(bitmap.width, bitmap.height),
      Math.sqrt(4_000_000 / (bitmap.width * bitmap.height)),
    );
    const width = Math.max(1, Math.round(bitmap.width * ratio)),
      height = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const rgba = ctx.getImageData(0, 0, width, height).data,
      gray = new Uint8Array(width * height);
    for (let i = 0; i < gray.length; i++)
      gray[i] = Math.round(
        0.2126 * rgba[i * 4] +
          0.7152 * rgba[i * 4 + 1] +
          0.0722 * rgba[i * 4 + 2],
      );
    const mmScale = Math.min(
      100 / width,
      100 / height,
      (machine.width * 0.6) / width,
      (machine.height * 0.6) / height,
    );
    const shape = createShape("rectangle", {
      width: width * mmScale,
      height: height * mmScale,
    });
    return {
      ...shape,
      kind: "image",
      name: file.name,
      x: machine.width / 2,
      y: machine.height / 2,
      image: {
        id: crypto.randomUUID(),
        dataUrl: canvas.toDataURL("image/png"),
        width,
        height,
        gray: encodePixels(gray),
      },
    };
  } finally {
    bitmap.close();
  }
}
