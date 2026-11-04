import type { MachineProfile } from "../core/types";
import type { MachineSnapshot, MachineTransport } from "./types";
import { WebSerialTransport } from "./serial";
import { SimulatorTransport } from "./simulator";

const RX_BUDGET = 120;
const encoder = new TextEncoder();
const active = (status: MachineSnapshot["job"]["status"]) =>
  ["running", "paused", "finishing", "homing-before", "homing-after"].includes(
    status,
  );
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
type Pending = {
  line: string;
  bytes: number;
  sentAt: number;
  kind: "job" | "command";
  resolve?: () => void;
  reject?: (error: Error) => void;
};
type Waiter = {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
class StartupInterrupted extends Error {}

function supportsGrblProtocol(firmware: string): boolean {
  // Grbl_ESP32 uses its own release numbering (for example 1.3a.20211103)
  // while retaining the GRBL 1.1 wire protocol. Parse the leading version;
  // a build date containing "1.1" must not make older firmware look compatible.
  const version = /^GRBL\s+(\d+)\.(\d+)(?=[a-z.:\s]|$)/i.exec(firmware);
  return (
    version !== null && Number(version[1]) === 1 && Number(version[2]) >= 1
  );
}

function initialSnapshot(): MachineSnapshot {
  return {
    connected: false,
    connecting: false,
    simulated: false,
    state: "Disconnected",
    position: { x: 0, y: 0, z: 0 },
    workPositionKnown: false,
    firmware: "",
    homingEnabled: null,
    laserMode: null,
    firmwareMaxPower: null,
    job: {
      status: "idle",
      sent: 0,
      acknowledged: 0,
      total: 0,
      startedAt: null,
      elapsedSeconds: 0,
    },
    logs: [],
    error: null,
  };
}

/** Independent GRBL 1.1 implementation. See protocol notes in README.md. */
export class MachineController {
  private snapshot = initialSnapshot();
  private listeners = new Set<() => void>();
  private transport: MachineTransport | null = null;
  private profile: MachineProfile | null = null;
  private pending: Pending[] = [];
  private received = "";
  private wco: { x: number; y: number; z: number } | null = null;
  private reportInches: boolean | null = null;
  private g54Selected = false;
  private coordinateChange = false;
  private lines: string[] = [];
  private nextLine = 0;
  private pumping = false;
  private initialized = false;
  private controlBusy = false;
  private resetting = false;
  private disconnecting = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastStatusAt = 0;
  private statusSequence = 0;
  private completionAfterStatus = 0;
  private statusWaiters: Waiter[] = [];
  private bootWaiter: Waiter | null = null;
  private logSequence = 0;
  private session = 0;
  private jobEpoch = 0;
  private homeAfterJob = false;

  constructor(
    private transportFactory?: (
      simulated: boolean,
      profile: MachineProfile,
    ) => MachineTransport,
    private options: { startupGraceMs?: number } = {},
  ) {}

  getSnapshot = (): MachineSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private update(patch: Partial<MachineSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private log(direction: "in" | "out" | "info", text: string) {
    this.update({
      logs: [
        ...this.snapshot.logs.slice(-199),
        {
          id: ++this.logSequence,
          time: new Date().toLocaleTimeString(),
          direction,
          text,
        },
      ],
    });
  }

  private reject(text: string): never {
    this.update({ error: text });
    throw new Error(text);
  }

  async connect(profile: MachineProfile, simulated = false): Promise<void> {
    if (this.transport || this.snapshot.connecting)
      this.reject("Disconnect the current machine before connecting another.");
    if (
      ![
        profile.width,
        profile.height,
        profile.baudRate,
        profile.maxPower,
        profile.jogSpeed,
      ].every((value) => Number.isFinite(value) && value > 0)
    )
      this.reject(
        "Machine dimensions, baud rate, maximum power and jog speed must be positive.",
      );
    this.profile = { ...profile };
    this.snapshot = {
      ...initialSnapshot(),
      logs: this.snapshot.logs,
      connecting: true,
      simulated,
      state: "Connecting",
    };
    this.update({});
    this.disconnecting = false;
    this.received = "";
    this.wco = null;
    this.reportInches = null;
    this.g54Selected = false;
    this.coordinateChange = false;
    this.statusSequence = 0;
    this.lastStatusAt = 0;
    const session = ++this.session;
    this.transport =
      this.transportFactory?.(simulated, profile) ??
      (simulated
        ? new SimulatorTransport(profile.maxPower)
        : new WebSerialTransport());
    const transport = this.transport;
    this.log(
      "info",
      simulated
        ? "Connecting to the software simulator — no physical machine is controlled."
        : `Opening USB serial at ${profile.baudRate} baud.`,
    );
    try {
      await transport.open(
        profile.baudRate,
        (data) => {
          if (session === this.session) this.receive(data);
        },
        (error) => {
          if (session === this.session) void this.connectionFailed(error);
        },
      );
      if (session !== this.session) {
        await transport.close();
        throw new Error("Connection was cancelled.");
      }
      this.timer = setInterval(() => this.tick(), 250);
      // Opening an AVR USB port can reset it into a bootloader. Poll status during
      // this interval, but do not send line commands that the bootloader can lose.
      const grace = simulated ? 0 : (this.options.startupGraceMs ?? 2000);
      if (grace > 0)
        await new Promise<void>((resolve) => setTimeout(resolve, grace));
      if (session !== this.session || !this.transport)
        throw new Error("Connection was cancelled.");
      await this.initialize();
      this.update({ connected: true, connecting: false, error: null });
      this.log(
        "info",
        simulated
          ? "Simulator ready."
          : "GRBL connection verified. Firmware settings read.",
      );
    } catch (error) {
      if (session === this.session) await this.connectionFailed(error);
      throw error;
    }
  }

  private async initialize() {
    this.initialized = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.freshStatus();
        await this.command("$I");
        await this.command("$$");
        if (!supportsGrblProtocol(this.snapshot.firmware))
          throw new Error(
            `GRBL 1.1-compatible firmware is required (GRBL 1.x, including Grbl_ESP32 1.3). Reported firmware: ${this.snapshot.firmware || "unknown"}.`,
          );
        await this.freshStatus();
        if (this.snapshot.state === "Idle") {
          await this.command("M5");
          await this.selectG54();
          await this.freshStatus();
        } else {
          this.invalidateCoordinates();
          this.log(
            "info",
            `Connected in ${this.snapshot.state}. Home, unlock, or stop as appropriate before establishing G54 work coordinates.`,
          );
        }
        this.initialized = true;
        return;
      } catch (error) {
        if (!(error instanceof StartupInterrupted) || attempt === 2)
          throw error;
        this.log(
          "info",
          "Firmware started during initialization. Restarting the status and settings handshake.",
        );
      }
    }
  }

  private freshStatus() {
    return Promise.all([this.waitForStatus(), this.writeRealtime("?")]).then(
      () => {},
    );
  }

  private invalidateCoordinates() {
    this.wco = null;
    this.update({ workPositionKnown: false });
  }

  private async selectG54() {
    this.coordinateChange = true;
    this.g54Selected = false;
    this.invalidateCoordinates();
    try {
      await this.command("G54");
      this.g54Selected = true;
      // Discard status samples that arrived before the command acknowledgement.
      this.invalidateCoordinates();
    } finally {
      this.coordinateChange = false;
    }
  }

  private waitForStatus(timeout = 8000): Promise<void> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.statusWaiters = this.statusWaiters.filter(
            (value) => value !== waiter,
          );
          reject(
            new Error(
              "No GRBL status response. Check USB connection, port and baud rate.",
            ),
          );
        }, timeout),
      };
      this.statusWaiters.push(waiter);
    });
  }

  private async writeRealtime(value: string | number) {
    if (!this.transport) throw new Error("No machine connection.");
    const data =
      typeof value === "number"
        ? new Uint8Array([value])
        : encoder.encode(value);
    if (value !== "?")
      this.log(
        "out",
        typeof value === "number"
          ? `Realtime 0x${value.toString(16)}`
          : `Realtime ${value}`,
      );
    await this.transport.write(data);
  }

  private command(line: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.transport) {
        reject(new Error("No machine connection."));
        return;
      }
      const data = encoder.encode(`${line}\n`);
      this.pending.push({
        line,
        bytes: data.length,
        sentAt: Date.now(),
        kind: "command",
        resolve,
        reject,
      });
      this.log("out", line);
      void this.transport.write(data).catch((error) => {
        void this.connectionFailed(error);
      });
    });
  }

  private receive(data: string) {
    this.received += data;
    if (this.received.length > 65536) {
      void this.connectionFailed(
        new Error("Invalid serial response: input exceeded the line buffer."),
      );
      return;
    }
    // Status frames may be delivered without a trailing newline or split across USB packets.
    while (this.received.length) {
      this.received = this.received.replace(/^[\r\n]+/, "");
      if (this.received.startsWith("<")) {
        const end = this.received.indexOf(">");
        const newline = this.received.search(/[\r\n]/);
        // A status frame never contains a line break. If one arrives before ">",
        // the frame was corrupted in transit; scanning on to a later ">" would
        // silently swallow the "ok" lines in between and stall the stream.
        if (newline >= 0 && (end < 0 || newline < end)) {
          const broken = this.received.slice(0, newline);
          this.received = this.received.slice(newline + 1);
          this.log(
            "info",
            `Malformed status report discarded (serial data corrupted): ${broken}`,
          );
          continue;
        }
        if (end < 0) break;
        const line = this.received.slice(0, end + 1);
        this.received = this.received.slice(end + 1);
        this.onLine(line);
      } else {
        const end = this.received.search(/[\r\n]/);
        if (end < 0) break;
        const line = this.received.slice(0, end).trim();
        this.received = this.received.slice(end + 1);
        if (line) this.onLine(line);
      }
    }
  }

  private onLine(line: string) {
    if (line.startsWith("<")) {
      this.onStatus(line);
      return;
    }
    this.log("in", line);
    if (/^Grbl\s/i.test(line)) {
      this.update({
        firmware: line,
        homingEnabled: null,
        laserMode: null,
        firmwareMaxPower: null,
        workPositionKnown: false,
      });
      this.wco = null;
      this.reportInches = null;
      this.g54Selected = false;
      if (this.bootWaiter) {
        clearTimeout(this.bootWaiter.timer);
        this.bootWaiter.resolve();
        this.bootWaiter = null;
      } else if (this.initialized) {
        this.initialized = false;
        this.clearPending(new Error("The controller restarted unexpectedly."));
        this.finishJob("error");
        this.update({
          state: "Resetting",
          error:
            "The controller restarted unexpectedly. Reconnect before continuing.",
        });
        // Retain an open readout but require a deliberate reconnect after an unexpected reset.
      } else if (this.pending.length)
        this.clearPending(
          new StartupInterrupted(
            "The controller restarted during initialization.",
          ),
        );
      return;
    }
    const version = /^\[VER:([^\]]+)/.exec(line);
    if (version) {
      this.update({ firmware: `GRBL ${version[1]}` });
      return;
    }
    const parser = /^\[GC:([^\]]+)/.exec(line);
    if (parser && !/(?:^|\s)G54(?:\s|$)/.test(parser[1])) {
      this.g54Selected = false;
      this.invalidateCoordinates();
    }
    const setting = /^\$(13|22|30|32)\s*=\s*([+-]?[\d.]+)/.exec(line);
    if (setting) {
      const value = Number(setting[2]);
      if (Number.isFinite(value)) {
        if (setting[1] === "13") {
          const reportInches = value === 1;
          if (this.reportInches !== reportInches) {
            this.wco = null;
            this.update({ workPositionKnown: false });
          }
          this.reportInches = reportInches;
        } else
          this.update(
            setting[1] === "30"
              ? { firmwareMaxPower: value }
              : setting[1] === "22"
                ? { homingEnabled: value === 1 }
                : { laserMode: value === 1 },
          );
      }
      return;
    }
    if (/^ALARM:/i.test(line)) {
      this.clearPending(new Error(line));
      this.finishJob("error");
      this.g54Selected = false;
      this.invalidateCoordinates();
      this.update({
        state: "Alarm",
        workPositionKnown: false,
        error: `GRBL ${line}. Resolve the machine condition before unlocking or homing.`,
      });
      return;
    }
    if (line !== "ok" && !/^error:/i.test(line)) return;
    const pending = this.pending.shift();
    if (!pending) {
      this.log("info", "Ignored an acknowledgement with no queued command.");
      return;
    }
    if (line !== "ok") {
      const error = new Error(`${line} while executing “${pending.line}”.`);
      pending.reject?.(error);
      this.update({ error: error.message });
      if (pending.kind === "job") {
        this.finishJob("error");
        // Already buffered moves must also be aborted after a rejected G-code line.
        void this.reset("error").catch((resetError) => {
          void this.connectionFailed(resetError);
        });
      }
      return;
    }
    pending.resolve?.();
    if (pending.kind === "job" && active(this.snapshot.job.status)) {
      const acknowledged = this.snapshot.job.acknowledged + 1;
      const finishing = acknowledged === this.snapshot.job.total;
      this.update({
        job: {
          ...this.snapshot.job,
          acknowledged,
          status:
            finishing && this.snapshot.job.status !== "paused"
              ? "finishing"
              : this.snapshot.job.status,
        },
      });
      if (finishing) {
        this.completionAfterStatus = this.statusSequence;
        void this.writeRealtime("?").catch((error) => {
          void this.connectionFailed(error);
        });
      }
      void this.pump().catch((error) => {
        void this.connectionFailed(error);
      });
    }
  }

  private onStatus(line: string) {
    const fields = line.slice(1, -1).split("|");
    if (
      !/^(Idle|Run|Hold(?::\d+)?|Jog|Alarm|Door(?::\d+)?|Check|Home|Sleep)$/.test(
        fields[0],
      )
    ) {
      this.log("info", `Malformed status report discarded: ${line}`);
      return;
    }
    this.lastStatusAt = Date.now();
    this.statusSequence++;
    const parse = (prefix: string) => {
      const value = fields
        .find((field) => field.startsWith(`${prefix}:`))
        ?.slice(prefix.length + 1)
        .split(",")
        .map(Number);
      const scale = this.reportInches ? 25.4 : 1;
      return value &&
        value.length >= 3 &&
        value.slice(0, 3).every(Number.isFinite)
        ? { x: value[0] * scale, y: value[1] * scale, z: value[2] * scale }
        : null;
    };
    const wco = parse("WCO");
    if (wco) this.wco = wco;
    const work = parse("WPos");
    const machine = parse("MPos");
    const position =
      work ??
      (machine && this.wco
        ? {
            x: machine.x - this.wco.x,
            y: machine.y - this.wco.y,
            z: machine.z - this.wco.z,
          }
        : null);
    const state = fields[0];
    if (state === "Alarm" || state === "Home") {
      this.g54Selected = false;
      this.wco = null;
    }
    if (state !== this.snapshot.state) this.log("in", line);
    const validPosition =
      position &&
      this.reportInches !== null &&
      this.g54Selected &&
      !this.coordinateChange &&
      !["Alarm", "Home"].includes(state);
    this.update({
      state,
      ...(validPosition
        ? { position, workPositionKnown: true }
        : ["Alarm", "Home"].includes(state)
          ? { workPositionKnown: false }
          : {}),
    });
    if (active(this.snapshot.job.status)) {
      if (state === "Alarm" || state === "Sleep" || state === "Check") {
        this.clearPending(new Error(`Machine entered ${state}.`));
        this.finishJob("error");
        this.update({ error: `Job interrupted: machine entered ${state}.` });
      } else if (
        !this.snapshot.job.status.startsWith("homing") &&
        (state.startsWith("Hold") || state.startsWith("Door"))
      )
        this.update({ job: { ...this.snapshot.job, status: "paused" } });
      else if (
        state === "Idle" &&
        this.snapshot.job.acknowledged === this.snapshot.job.total &&
        this.statusSequence > this.completionAfterStatus &&
        this.snapshot.job.status === "finishing"
      ) {
        if (this.homeAfterJob) {
          this.update({
            job: { ...this.snapshot.job, status: "homing-after" },
          });
          void this.completeWithHoming(this.jobEpoch);
        } else this.finishJob("completed");
        this.log(
          "info",
          "Engraving motion finished; all lines acknowledged and the machine reported Idle.",
        );
      }
    }
    for (const waiter of this.statusWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
  }

  private tick() {
    if (!this.transport || this.disconnecting) return;
    if (
      this.initialized &&
      this.lastStatusAt &&
      Date.now() - this.lastStatusAt > 5000
    ) {
      void this.connectionFailed(
        new Error(
          "GRBL stopped reporting status. Connection lost; verify the machine has stopped.",
        ),
      );
      return;
    }
    const oldest = this.pending[0];
    if (
      oldest &&
      Date.now() - oldest.sentAt > (oldest.line === "$H" ? 180000 : 15000) &&
      !/^(Run|Hold|Door|Home)/.test(this.snapshot.state)
    ) {
      void this.connectionFailed(
        new Error(`Timed out waiting for acknowledgement of “${oldest.line}”.`),
      );
      return;
    }
    if (active(this.snapshot.job.status) && this.snapshot.job.startedAt)
      this.update({
        job: {
          ...this.snapshot.job,
          elapsedSeconds: (Date.now() - this.snapshot.job.startedAt) / 1000,
        },
      });
    void this.writeRealtime("?").catch((error) => {
      void this.connectionFailed(error);
    });
  }

  private assertReady(allowAlarm = false) {
    if (!this.snapshot.connected || !this.initialized || this.resetting)
      this.reject("Connect and verify the machine before sending commands.");
    if (
      active(this.snapshot.job.status) ||
      this.pending.length ||
      this.controlBusy
    )
      this.reject("Wait for the current job or machine command to finish.");
    if (
      this.snapshot.state !== "Idle" &&
      !(allowAlarm && this.snapshot.state === "Alarm")
    )
      this.reject(
        `Machine is ${this.snapshot.state}. It must be Idle for this action.`,
      );
  }

  private async control(operation: () => Promise<void>, allowAlarm = false) {
    this.assertReady(allowAlarm);
    this.controlBusy = true;
    this.update({ error: null });
    try {
      await operation();
      await this.freshStatus();
    } catch (error) {
      this.update({ error: message(error) });
      throw error;
    } finally {
      this.controlBusy = false;
    }
  }

  async home() {
    return this.control(async () => {
      this.coordinateChange = true;
      this.invalidateCoordinates();
      try {
        await this.command("$H");
        await this.command("M5");
        await this.selectG54();
      } finally {
        this.coordinateChange = false;
        this.invalidateCoordinates();
      }
    }, true);
  }
  async unlock() {
    return this.control(async () => {
      await this.command("$X");
      await this.command("M5");
      await this.selectG54();
    }, true);
  }
  async zero() {
    return this.control(async () => {
      await this.command("M5");
      await this.selectG54();
      this.coordinateChange = true;
      try {
        await this.command("G10 L20 P1 X0 Y0");
      } finally {
        this.coordinateChange = false;
        this.invalidateCoordinates();
      }
    });
  }

  async jog(dx: number, dy: number) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0))
      this.reject("Choose a finite, nonzero jog distance.");
    // Relative jogging is available before work zero is known; hardware limits remain authoritative.
    return this.control(async () => {
      await this.command("M5");
      await this.selectG54();
      await this.command(
        `$J=G21 G91 X${dx.toFixed(3)} Y${dy.toFixed(3)} F${this.profile!.jogSpeed}`,
      );
    });
  }

  async goTo(x: number, y: number) {
    if (
      !this.profile ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0 ||
      x > this.profile.width ||
      y > this.profile.height
    )
      this.reject("The target must be inside the machine working area.");
    if (!this.snapshot.workPositionKnown)
      this.reject(
        "Wait for work coordinates and set the work origin before navigating to a point.",
      );
    return this.control(async () => {
      await this.command("M5");
      await this.selectG54();
      await this.command(
        `$J=G21 G90 X${x.toFixed(3)} Y${y.toFixed(3)} F${this.profile!.jogSpeed}`,
      );
    });
  }

  async sendCommand(line: string) {
    const command = line.trim().toUpperCase();
    if (!["?", "$$", "$G", "$I", "$#", "M5"].includes(command))
      this.reject(
        "Console accepts ?, $$, $G, $I, $#, and M5. Use the machine controls for movement.",
      );
    if (command === "?") {
      if (!this.transport) this.reject("Connect a machine first.");
      try {
        await this.writeRealtime("?");
      } catch (error) {
        await this.connectionFailed(error);
        throw error;
      }
      return;
    }
    return this.control(() => this.command(command), true);
  }

  async startJob(lines: string[], options: { autoHome?: boolean } = {}) {
    const autoHome = options.autoHome ?? this.profile?.autoHome !== false;
    this.assertReady(autoHome);
    if (autoHome && this.snapshot.homingEnabled !== true)
      this.reject(
        "Auto-homing requires GRBL $22=1 and configured homing switches. Configure homing or disable Auto-home in the machine profile and reconnect.",
      );
    if (!autoHome && !this.snapshot.workPositionKnown)
      this.reject(
        "Work coordinates are not known. Wait for the status report and set the work origin.",
      );
    if (this.snapshot.laserMode !== true)
      this.reject(
        "Laser mode is not verified. Configure GRBL $32=1 with your machine setup utility, then reconnect.",
      );
    if (
      this.snapshot.firmwareMaxPower === null ||
      this.snapshot.firmwareMaxPower !== this.profile!.maxPower
    )
      this.reject(
        `Profile maximum power (${this.profile!.maxPower}) must match GRBL $30 (${this.snapshot.firmwareMaxPower ?? "unknown"}). Update the machine profile and reconnect.`,
      );
    const program = lines.map((line) => line.trim()).filter(Boolean);
    if (!program.length) this.reject("The job has no G-code lines.");
    for (const line of program) {
      if (!/^[\x20-\x7e]+$/.test(line) || /[!?~$]/.test(line))
        this.reject("Job contains invalid or realtime command characters.");
      if (encoder.encode(line).length > 79)
        this.reject("A G-code line exceeds the GRBL 79-character line limit.");
    }
    const epoch = ++this.jobEpoch;
    this.homeAfterJob = autoHome;
    this.lines = program;
    this.nextLine = 0;
    this.completionAfterStatus = Number.MAX_SAFE_INTEGER;
    this.update({
      error: null,
      job: {
        status: autoHome ? "homing-before" : "running",
        sent: 0,
        acknowledged: 0,
        total: program.length,
        startedAt: Date.now(),
        elapsedSeconds: 0,
      },
    });
    this.log(
      "info",
      `Starting ${program.length} lines${this.snapshot.simulated ? " in the simulator" : ""}. Progress counts acknowledged G-code; motion may continue after 100%.`,
    );
    try {
      if (autoHome) {
        await this.jobHome(epoch);
        this.checkJobEpoch(epoch);
        this.update({ job: { ...this.snapshot.job, status: "running" } });
      }
      await this.pump();
    } catch (error) {
      if (epoch === this.jobEpoch) {
        if (this.snapshot.job.status === "running")
          await this.connectionFailed(error);
        else {
          this.finishJob("error");
          this.update({ error: message(error) });
        }
      }
      throw error;
    }
  }

  private checkJobEpoch(epoch: number) {
    if (
      epoch !== this.jobEpoch ||
      !this.transport ||
      !active(this.snapshot.job.status)
    )
      throw new Error("Job cancelled.");
  }
  private async jobHome(epoch: number) {
    this.log(
      "info",
      this.snapshot.job.status === "homing-before"
        ? "Homing before job."
        : "Homing after job.",
    );
    this.coordinateChange = true;
    this.invalidateCoordinates();
    try {
      for (const command of ["M5", "$H", "M5", "G54"]) {
        this.checkJobEpoch(epoch);
        await this.command(command);
        this.checkJobEpoch(epoch);
      }
      this.g54Selected = true;
    } finally {
      this.coordinateChange = false;
      this.invalidateCoordinates();
    }
    this.checkJobEpoch(epoch);
    await this.freshStatus();
    this.checkJobEpoch(epoch);
    // GRBL may omit WCO from several reports; wait for a fresh offset instead of
    // reusing pre-home coordinates or rejecting the first otherwise valid Idle.
    const deadline = Date.now() + 8000;
    while (
      this.snapshot.state === "Idle" &&
      !this.snapshot.workPositionKnown &&
      Date.now() < deadline
    ) {
      await this.waitForStatus(Math.max(1, deadline - Date.now()));
      this.checkJobEpoch(epoch);
    }
    if (this.snapshot.state !== "Idle" || !this.snapshot.workPositionKnown)
      throw new Error(
        "Homing did not establish Idle and known G54 work coordinates. Job stopped.",
      );
  }
  private async completeWithHoming(epoch: number) {
    try {
      await this.jobHome(epoch);
      this.checkJobEpoch(epoch);
      this.finishJob("completed");
      this.log("info", "Job complete; final homing finished.");
    } catch (error) {
      if (epoch === this.jobEpoch) {
        this.finishJob("error");
        this.update({ error: message(error) });
      }
    }
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (
        this.transport &&
        this.snapshot.job.status === "running" &&
        this.nextLine < this.lines.length
      ) {
        const line = this.lines[this.nextLine];
        const data = encoder.encode(`${line}\n`);
        if (
          this.pending.reduce((sum, item) => sum + item.bytes, 0) +
            data.length >
          RX_BUDGET
        )
          break;
        this.nextLine++;
        this.pending.push({
          line,
          bytes: data.length,
          sentAt: Date.now(),
          kind: "job",
        });
        this.update({ job: { ...this.snapshot.job, sent: this.nextLine } });
        this.log("out", line);
        await this.transport.write(data);
      }
    } finally {
      this.pumping = false;
    }
  }

  async pause() {
    if (!["running", "finishing"].includes(this.snapshot.job.status))
      this.reject("There is no running job to pause.");
    this.update({ job: { ...this.snapshot.job, status: "paused" } });
    try {
      await this.writeRealtime("!");
    } catch (error) {
      await this.connectionFailed(error);
      throw error;
    }
  }

  async resume() {
    if (this.snapshot.job.status !== "paused" || !this.initialized)
      this.reject("There is no paused job to resume.");
    if (this.snapshot.state !== "Hold:0" && this.snapshot.state !== "Idle")
      this.reject(
        "Wait until the machine has fully paused and the safety door is closed.",
      );
    this.update({
      job: {
        ...this.snapshot.job,
        status:
          this.snapshot.job.acknowledged === this.snapshot.job.total
            ? "finishing"
            : "running",
      },
    });
    try {
      await this.writeRealtime("~");
      await this.pump();
    } catch (error) {
      await this.connectionFailed(error);
      throw error;
    }
  }

  async stop() {
    if (!this.transport || !this.snapshot.connected)
      this.reject("Connect a machine first.");
    try {
      await this.reset("stopped");
    } catch (error) {
      await this.connectionFailed(error);
      throw error;
    }
  }

  private async reset(status: "stopped" | "error") {
    if (this.resetting) return;
    this.resetting = true;
    this.initialized = false;
    this.clearPending(new Error("Command cancelled by controller reset."));
    this.finishJob(status);
    this.wco = null;
    this.update({
      state: "Resetting",
      workPositionKnown: false,
      homingEnabled: null,
      laserMode: null,
      firmwareMaxPower: null,
    });
    const boot = new Promise<void>((resolve, reject) => {
      this.bootWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.bootWaiter = null;
          reject(
            new Error("GRBL did not respond to reset. Reconnect the machine."),
          );
        }, 5000),
      };
    });
    try {
      await Promise.all([boot, this.writeRealtime(0x18)]);
      await this.initialize();
    } finally {
      this.resetting = false;
    }
  }

  private finishJob(status: MachineSnapshot["job"]["status"]) {
    ++this.jobEpoch;
    this.homeAfterJob = false;
    if (this.snapshot.job.status === "idle" && status === "error") return;
    const elapsedSeconds = this.snapshot.job.startedAt
      ? (Date.now() - this.snapshot.job.startedAt) / 1000
      : 0;
    this.lines = [];
    this.nextLine = 0;
    this.update({ job: { ...this.snapshot.job, status, elapsedSeconds } });
  }

  private clearPending(error: Error) {
    for (const pending of this.pending.splice(0)) pending.reject?.(error);
  }

  private async connectionFailed(error: unknown) {
    if (this.disconnecting || !this.transport) return;
    const text = message(error);
    this.update({ error: text });
    this.log("info", text);
    if (active(this.snapshot.job.status)) this.finishJob("error");
    await this.closeTransport(true);
  }

  private async closeTransport(attemptReset: boolean) {
    if (this.disconnecting) return;
    this.disconnecting = true;
    this.initialized = false;
    ++this.session;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.clearPending(new Error("Machine disconnected."));
    for (const waiter of this.statusWaiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Machine disconnected."));
    }
    if (this.bootWaiter) {
      clearTimeout(this.bootWaiter.timer);
      this.bootWaiter.reject(new Error("Machine disconnected."));
      this.bootWaiter = null;
    }
    const transport = this.transport;
    this.transport = null;
    if (attemptReset && transport) {
      try {
        await transport.write(new Uint8Array([0x18]));
      } catch {
        /* USB may already be gone. */
      }
    }
    try {
      await transport?.close();
    } catch (error) {
      this.log("info", `Port close: ${message(error)}`);
    }
    this.resetting = false;
    this.controlBusy = false;
    this.update({
      connected: false,
      connecting: false,
      state: "Disconnected",
      workPositionKnown: false,
    });
    this.disconnecting = false;
  }

  async disconnect() {
    if (!this.transport && !this.snapshot.connecting) return;
    const running = active(this.snapshot.job.status);
    if (running) this.finishJob("stopped");
    await this.closeTransport(running || this.snapshot.state !== "Idle");
    this.log("info", "Disconnected.");
  }
}
