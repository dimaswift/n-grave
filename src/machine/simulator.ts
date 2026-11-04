import type { MachineTransport } from "./types";

type Position = { x: number; y: number; z: number };
interface Motion {
  from: Position;
  to: Position;
  duration: number;
  elapsed: number;
}

/** Protocol-level simulator: acknowledges parsing before queued motion has finished. */
export class SimulatorTransport implements MachineTransport {
  private emit: ((data: string) => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private position: Position = { x: 0, y: 0, z: 0 };
  private target: Position = { ...this.position };
  private motions: Motion[] = [];
  private commands: string[] = [];
  private paused = false;
  private input = "";
  private absolute = true;
  private feed = 1200;
  private jogging = false;

  constructor(private maxPower = 1000) {}

  async open(
    _baudRate: number,
    onData: (data: string) => void,
    _onDisconnect: (error: Error) => void,
  ) {
    this.emit = onData;
    this.line("Grbl 1.1h [SIMULATOR '$' for help]");
    this.timer = setInterval(() => this.tick(), 25);
  }

  private line(value: string) {
    this.emit?.(`${value}\r\n`);
  }

  private status() {
    const state = this.paused
      ? "Hold:0"
      : this.motions.length
        ? this.jogging
          ? "Jog"
          : "Run"
        : "Idle";
    this.line(
      `<${state}|MPos:${this.position.x.toFixed(3)},${this.position.y.toFixed(3)},${this.position.z.toFixed(3)}|FS:${this.motions.length && !this.paused ? this.feed : 0},0|WCO:0.000,0.000,0.000>`,
    );
  }

  async write(data: Uint8Array) {
    if (!this.emit) throw new Error("Simulator is disconnected.");
    for (const byte of data) {
      if (byte === 0x18) {
        this.motions = [];
        this.commands = [];
        this.paused = false;
        this.input = "";
        this.target = { ...this.position };
        this.jogging = false;
        this.line("Grbl 1.1h [SIMULATOR '$' for help]");
      } else if (byte === 63) this.status();
      else if (byte === 33) {
        this.paused = true;
        this.status();
      } else if (byte === 126) {
        this.paused = false;
        this.status();
      } else if (byte === 0x85) {
        this.motions = [];
        this.target = { ...this.position };
        this.jogging = false;
      } else if (byte === 10 || byte === 13) {
        if (this.input.trim()) this.commands.push(this.input.trim());
        this.input = "";
        this.drainCommands();
      } else this.input += String.fromCharCode(byte);
    }
  }

  private drainCommands() {
    // GRBL parses ahead into a finite motion planner. Remaining received lines
    // stay unacknowledged until execution frees a planner slot.
    while (this.commands.length && this.motions.length < 16)
      this.command(this.commands.shift()!);
  }

  private command(line: string) {
    if (line === "$$") {
      this.line(`$30=${this.maxPower}`);
      this.line("$31=0");
      this.line("$32=1");
      this.line("$22=1");
      this.line("$10=1");
      this.line("$13=0");
    } else if (line === "$I") this.line("[VER:1.1h.N-GRAVE:SIMULATOR]");
    else if (line === "$G")
      this.line("[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F1200 S0]");
    else if (line === "$#") this.line("[G54:0.000,0.000,0.000]");
    else if (line === "$H" || /G10\s*L20/.test(line)) {
      this.position = { x: 0, y: 0, z: 0 };
      this.target = { ...this.position };
    } else if (
      line.startsWith("$") &&
      line !== "$X" &&
      !line.startsWith("$J=")
    ) {
      this.line("error:3");
      return;
    } else {
      const jog = line.startsWith("$J=");
      const gcode = jog ? line.slice(3) : line;
      const dwell = /^G0?4\s+P([\d.]+)$/.exec(gcode);
      if (dwell && Number(dwell[1]) > 0)
        this.motions.push({
          from: { ...this.target },
          to: { ...this.target },
          duration: Number(dwell[1]) * 1000,
          elapsed: 0,
        });
      const relative = jog
        ? /G91\b/.test(gcode)
        : /G91\b/.test(gcode) || (!/G90\b/.test(gcode) && !this.absolute);
      if (!jog && /G9[01]\b/.test(gcode)) this.absolute = !/G91\b/.test(gcode);
      const feed = /F\s*([\d.]+)/i.exec(gcode);
      if (feed) this.feed = Number(feed[1]);
      if (jog || /G0?[01](?:\s|[XYZFS]|$)/.test(gcode)) {
        const to = { ...this.target };
        let moved = false;
        for (const axis of ["x", "y", "z"] as const) {
          const match = new RegExp(`${axis}\\s*(-?[\\d.]+)`, "i").exec(gcode);
          if (match) {
            to[axis] = Number(match[1]) + (relative ? this.target[axis] : 0);
            moved = true;
          }
        }
        if (moved) {
          const distance = Math.hypot(
            to.x - this.target.x,
            to.y - this.target.y,
            to.z - this.target.z,
          );
          const speed =
            /G0(?:\s|[XYZ]|$)/.test(gcode) && !jog ? 6000 : this.feed;
          this.motions.push({
            from: { ...this.target },
            to,
            elapsed: 0,
            duration: Math.max(25, (distance / speed) * 60000),
          });
          this.target = to;
          this.jogging = jog;
        }
      }
    }
    // A microtask preserves wire ordering and exercises acknowledgements arriving during writes.
    queueMicrotask(() => this.line("ok"));
  }

  private tick() {
    if (this.paused || !this.motions.length) return;
    let remaining = 25;
    while (remaining > 0 && this.motions.length) {
      const motion = this.motions[0];
      const delta = Math.min(remaining, motion.duration - motion.elapsed);
      motion.elapsed += delta;
      remaining -= delta;
      const fraction = motion.elapsed / motion.duration;
      for (const axis of ["x", "y", "z"] as const)
        this.position[axis] =
          motion.from[axis] + (motion.to[axis] - motion.from[axis]) * fraction;
      if (fraction >= 1) this.motions.shift();
    }
    this.drainCommands();
  }

  async close() {
    if (this.timer) clearInterval(this.timer);
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.timer = null;
    this.emit = null;
    this.motions = [];
    this.commands = [];
    this.input = "";
  }
}
