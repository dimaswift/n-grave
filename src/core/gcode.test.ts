import { describe, expect, it } from "vitest";
import { gcodeFile, gcodeFileName, generateJob } from "./gcode";
import { createShape } from "./geometry";
import { DEFAULT_MACHINE } from "./project";

describe("G-code file export", () => {
  const machine = { ...DEFAULT_MACHINE, autoHome: false };
  const homing = { ...DEFAULT_MACHINE, autoHome: true };
  const shapes = [{ ...createShape("rectangle"), power: 50 }];
  const split = (text: string, job: { lines: string[] }) => {
    const lines = text.split("\n");
    const header = lines.slice(0, lines.findIndex((l) => !l.startsWith("(")));
    const start = lines.indexOf(job.lines[0]);
    return {
      lines,
      header,
      before: lines.slice(header.length, start),
      program: lines.slice(start, start + job.lines.length),
      after: lines.slice(start + job.lines.length),
    };
  };

  it("wraps the streamed program unchanged between a comment header and M2", () => {
    const job = generateJob(shapes, machine);
    const text = gcodeFile(job, { name: "Coaster", machine, dryRun: false });
    const { lines, header, before, program, after } = split(text, job);
    expect(header.length).toBeGreaterThan(0);
    expect(header.every((line) => /^\([^()]*\)$/.test(line))).toBe(true);
    expect(header.join("\n")).toMatch(/home the machine and set G54 work zero/);
    expect(header.join("\n")).not.toMatch(/DRY RUN/);
    expect(before).toEqual([]);
    expect(program).toEqual(job.lines);
    expect(after).toEqual(["M2", ""]);
    expect(text).not.toMatch(/\$H/);
    // GRBL's line buffer holds 79 characters.
    expect(lines.every((line) => line.length <= 79)).toBe(true);
    expect(lines.every((line) => /^[\x20-\x7e]*$/.test(line))).toBe(true);
  });

  it("homes before the job and again after motion has finished when auto-home is on", () => {
    const job = generateJob(shapes, homing);
    const text = gcodeFile(job, { name: "Coaster", machine: homing, dryRun: false });
    const { header, before, program, after } = split(text, job);
    expect(header.join("\n")).toMatch(/Homes before and after the job/);
    expect(header.join("\n")).toMatch(/homing 22 = 1/);
    // Laser off, then home; the program itself then selects G54.
    expect(before).toEqual(["M5", "$H"]);
    expect(program).toEqual(job.lines);
    expect(program.slice(0, 6)).toContain("G54");
    // The program ends with a dwell, which empties the planner so GRBL
    // accepts $H instead of answering error:8.
    expect(program.slice(-2)).toEqual(["M5", "G4 P0.1"]);
    expect(after).toEqual(["$H", "M2", ""]);
  });

  it("adds its own dwell before final homing if the program lacks one", () => {
    const job = { ...generateJob(shapes, homing) };
    job.lines = job.lines.slice(0, -1);
    const text = gcodeFile(job, { name: "Coaster", machine: homing, dryRun: false });
    expect(split(text, job).after).toEqual(["M5", "G4 P0.1", "$H", "M2", ""]);
  });

  it("marks dry runs in the header and the file name", () => {
    const job = generateJob(shapes, machine, { dryRun: true });
    const text = gcodeFile(job, { name: "Coaster", machine, dryRun: true });
    expect(text).toMatch(/^\(DRY RUN - laser stays off\)$/m);
    const code = text.split("\n").filter((line) => !line.startsWith("("));
    expect(code.some((line) => /S[1-9]/.test(line))).toBe(false);
    expect(gcodeFileName("Coaster", true)).toBe("Coaster-dryrun.nc");
  });

  it("produces SD-card-safe file names", () => {
    expect(gcodeFileName("My café (v2)")).toBe("My_cafe_v2.nc");
    expect(gcodeFileName("  ")).toBe("job.nc");
    expect(gcodeFileName("x".repeat(80))).toBe(`${"x".repeat(40)}.nc`);
  });
});
