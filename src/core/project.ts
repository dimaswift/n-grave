import type { MachineProfile, Shape } from "./types";
export const DEFAULT_MACHINE: MachineProfile = {
  autoHome: true,
  id: "default",
  name: "My laser",
  width: 300,
  height: 200,
  baudRate: 115200,
  maxPower: 1000,
  jogSpeed: 1500,
};
export function readStored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function saveStored(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function validateShapes(value: unknown): Shape[] {
  if (!Array.isArray(value) || value.length > 2000)
    throw new Error("A project may contain up to 2,000 objects.");
  let points = 0;
  const ids = new Set<string>();
  return value.map((s: Shape) => {
    if (
      !s ||
      typeof s.id !== "string" ||
      ids.has(s.id) ||
      typeof s.name !== "string" ||
      ![
        "rectangle",
        "ellipse",
        "line",
        "polygon",
        "spiral",
        "gear",
        "svg",
        "procedural",
        "guide",
        "image",
      ].includes(s.kind) ||
      !Array.isArray(s.paths)
    )
      throw new Error("Invalid project object.");
    ids.add(s.id);
    if (s.kind === "image") {
      const im = s.image;
      if (
        !im ||
        typeof im.id !== "string" ||
        !Number.isInteger(im.width) ||
        !Number.isInteger(im.height) ||
        im.width < 1 ||
        im.height < 1 ||
        im.width * im.height > 4_000_000 ||
        typeof im.gray !== "string" ||
        im.gray.length !== 4 * Math.ceil((im.width * im.height) / 3) ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(im.gray) ||
        typeof im.dataUrl !== "string" ||
        im.dataUrl.length > 12000000 ||
        !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(
          im.dataUrl,
        )
      )
        throw new Error("Invalid embedded image.");
    }

    if (
      s.name.length > 500 ||
      (s.source !== undefined && typeof s.source !== "string") ||
      (s.sourceGroup !== undefined && typeof s.sourceGroup !== "string")
    )
      throw new Error("Invalid object metadata.");
    if (
      (s.dimmed !== undefined && typeof s.dimmed !== "boolean") ||
      (s.locked !== undefined && typeof s.locked !== "boolean") ||
      (s.machineId !== undefined && typeof s.machineId !== "string") ||
      (s.layerId !== undefined && typeof s.layerId !== "string")
    )
      throw new Error("Invalid layer metadata.");
    if (
      s.parameters !== undefined &&
      (!s.parameters ||
        typeof s.parameters !== "object" ||
        Object.values(s.parameters).some(
          (value) =>
            typeof value !== "number" ||
            !Number.isFinite(value) ||
            value < 0 ||
            value > 100000,
        ))
    )
      throw new Error("Invalid shape parameters.");
    for (const key of [
      "x",
      "y",
      "rotation",
      "scaleX",
      "scaleY",
      "power",
      "speed",
      "passes",
    ] as const)
      if (!Number.isFinite(s[key]))
        throw new Error(`Invalid ${key} in ${s.name}.`);
    if (
      s.speed <= 0 ||
      s.passes < 1 ||
      s.passes > 100 ||
      !Number.isInteger(s.passes) ||
      s.power < 0 ||
      s.power > 100 ||
      s.scaleX === 0 ||
      s.scaleY === 0
    )
      throw new Error("Invalid object settings.");
    for (const p of s.paths) {
      if (
        !p ||
        !Array.isArray(p.points) ||
        p.points.length < 2 ||
        typeof p.closed !== "boolean" ||
        (p.power !== undefined &&
          (!Number.isFinite(p.power) || p.power < 0 || p.power > 1)) ||
        (p.scan !== undefined && !Number.isSafeInteger(p.scan))
      )
        throw new Error("Invalid path.");
      for (const pt of p.points) {
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y))
          throw new Error("Invalid path coordinate.");
        points++;
      }
    }
    if (points > 200000) throw new Error("Project exceeds 200,000 points.");
    return { ...s, visible: s.visible !== false };
  });
}
export function validMachine(p: MachineProfile) {
  return (
    p &&
    (p.autoHome === undefined || typeof p.autoHome === "boolean") &&
    typeof p.id === "string" &&
    typeof p.name === "string" &&
    [p.width, p.height, p.baudRate, p.maxPower, p.jogSpeed].every(
      (n) => Number.isFinite(n) && n > 0,
    ) &&
    p.width <= 5000 &&
    p.height <= 5000
  );
}
export function downloadFile(
  filename: string,
  content: string,
  type = "text/plain",
) {
  const u = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = u;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
