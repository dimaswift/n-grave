import type { Layer, MachineProfile, Shape } from "./types";
import { validMachine, validateShapes } from "./project";
import { validateLayers } from "./layers";
export interface SettingsBundle {
  type: "ngrave-settings";
  version: 1;
  machines: MachineProfile[];
  guides: Shape[];
  layers: Layer[];
  activeMachineId: string;
  activeLayerId: string;
  preferences: { showGrid: boolean; showTravel: boolean };
}
export function validateSettings(value: unknown): SettingsBundle {
  const p = value as SettingsBundle;
  if (!p || p.type !== "ngrave-settings" || p.version !== 1)
    throw new Error("Choose an N·GRAVE settings export.");
  if (
    !Array.isArray(p.machines) ||
    !p.machines.length ||
    p.machines.length > 100 ||
    !p.machines.every(validMachine) ||
    new Set(p.machines.map((m) => m.id)).size !== p.machines.length
  )
    throw new Error("Invalid machine profiles.");
  const layers = validateLayers(p.layers),
    guides = validateShapes(p.guides);
  if (
    guides.some(
      (g) =>
        g.kind !== "guide" || !p.machines.some((m) => m.id === g.machineId),
    )
  )
    throw new Error("Every fixture guide must belong to an included machine.");
  if (
    !p.machines.some((m) => m.id === p.activeMachineId) ||
    !layers.some((l) => l.id === p.activeLayerId) ||
    !p.preferences ||
    typeof p.preferences.showGrid !== "boolean" ||
    typeof p.preferences.showTravel !== "boolean"
  )
    throw new Error("Invalid active profile or display preferences.");
  return {
    ...p,
    machines: p.machines.map((m) => ({ ...m, autoHome: m.autoHome !== false })),
    layers,
    guides,
  };
}
