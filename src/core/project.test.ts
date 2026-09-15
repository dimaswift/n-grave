import { describe, expect, it } from "vitest";
import { createShape } from "./geometry";
import { validateShapes, validMachine, DEFAULT_MACHINE } from "./project";
describe("project data validation", () => {
  it("rejects duplicate identities and corrupt geometry or settings before job creation", () => {
    const shape = createShape("rectangle");
    expect(validateShapes([shape])).toHaveLength(1);
    expect(() => validateShapes([shape, shape])).toThrow(
      "Invalid project object",
    );
    expect(() => validateShapes([{ ...shape, passes: 1.5 }])).toThrow(
      "settings",
    );
    expect(() => validateShapes([{ ...shape, x: NaN }])).toThrow("Invalid x");
    expect(() => validateShapes([{ ...shape, source: { bad: true } }])).toThrow(
      "metadata",
    );
    expect(() =>
      validateShapes([
        {
          ...shape,
          paths: [
            {
              closed: false,
              points: [
                { x: 0, y: 0 },
                { x: Infinity, y: 0 },
              ],
            },
          ],
        },
      ]),
    ).toThrow("coordinate");
  });
  it("accepts the user working area and rejects invalid machine dimensions", () => {
    expect(validMachine(DEFAULT_MACHINE)).toBe(true);
    expect(DEFAULT_MACHINE.width).toBe(300);
    expect(DEFAULT_MACHINE.height).toBe(200);
    expect(validMachine({ ...DEFAULT_MACHINE, width: 0 })).toBe(false);
    expect(validMachine({ ...DEFAULT_MACHINE, height: Infinity })).toBe(false);
  });
});
