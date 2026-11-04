import { afterEach, describe, expect, it, vi } from "vitest";
import { MachineController } from "./controller";
import type { MachineTransport } from "./types";
import type { MachineProfile } from "../core/types";

const profile: MachineProfile = {
  autoHome: false,
  id: "test",
  name: "300 × 200 mm",
  width: 300,
  height: 200,
  baudRate: 115200,
  maxPower: 1000,
  jogSpeed: 1200,
};
const flush = async () => {
  for (let index = 0; index < 16; index++) await Promise.resolve();
};

class FakeTransport implements MachineTransport {
  writes: Uint8Array[] = [];
  emit: (data: string) => void = () => {};
  disconnected: (error: Error) => void = () => {};
  state = "Idle";
  coordinates = "MPos:12,24,0|WCO:2,4,0";
  laserMode: number | null = 1;
  homingEnabled = 1;
  maxPower = 1000;
  reportInches = 0;
  reportStatus = true;
  autoAck = false;
  initializing = true;
  restartOnBuildQuery = false;
  version = "1.1h.test";
  onCommand: ((line: string) => void) | null = null;
  closed = false;

  async open(
    _baudRate: number,
    data: (data: string) => void,
    disconnected: (error: Error) => void,
  ) {
    this.emit = data;
    this.disconnected = disconnected;
    this.emit(
      `Grbl ${this.version.split(".").slice(0, 2).join(".")} ['$' for help]\r\n`,
    );
  }
  async write(data: Uint8Array) {
    this.writes.push(data.slice());
    const text = new TextDecoder().decode(data);
    this.onCommand?.(text);
    if (text === "?" && this.reportStatus) this.status();
    else if (text === "$I\n") {
      if (this.restartOnBuildQuery) {
        this.restartOnBuildQuery = false;
        this.emit("Grbl 1.1h ['$' for help]\r\n");
      } else this.emit(`[VER:${this.version}]\r\nok\r\n`);
    } else if (text === "$$\n")
      this.emit(
        `$22=${this.homingEnabled}\r\n$13=${this.reportInches}\r\n$30=${this.maxPower}\r\n${this.laserMode === null ? "" : `$32=${this.laserMode}\r\n`}ok\r\n`,
      );
    else if (data.length === 1 && data[0] === 0x18) {
      this.initializing = true;
      this.emit("Grbl 1.1h ['$' for help]\r\n");
    } else if (this.initializing && (text === "M5\n" || text === "G54\n")) {
      if (text === "G54\n") this.initializing = false;
      this.emit("ok\r\n");
    } else if (this.autoAck && text.endsWith("\n")) this.emit("ok\r\n");
  }
  status() {
    this.emit(`<${this.state}|${this.coordinates}>`);
  }
  ack(count = 1) {
    for (let index = 0; index < count; index++) this.emit("ok\r\n");
  }
  commands() {
    return this.writes
      .map((data) => new TextDecoder().decode(data))
      .filter((line) => line.endsWith("\n"));
  }
  async close() {
    this.closed = true;
  }
}

const controllers: MachineController[] = [];
async function connected(
  configure?: (transport: FakeTransport) => void,
  autoHome = false,
) {
  const transport = new FakeTransport();
  configure?.(transport);
  const controller = new MachineController(() => transport, {
    startupGraceMs: 0,
  });
  controllers.push(controller);
  await controller.connect({ ...profile, autoHome }, false);
  transport.writes = [];
  return { controller, transport };
}

afterEach(async () => {
  for (const controller of controllers.splice(0)) await controller.disconnect();
  vi.useRealTimers();
});

describe("GRBL protocol controller", () => {
  it.each(["1.1h.test", "1.3a.20211103:", "1.10a.vendor"])(
    "accepts GRBL 1.1-compatible version %s through the full handshake",
    async (version) => {
      const { controller, transport } = await connected((transport) => {
        transport.version = version;
      });
      expect(controller.getSnapshot()).toMatchObject({
        connected: true,
        firmware: `GRBL ${version}`,
        laserMode: true,
        firmwareMaxPower: 1000,
        workPositionKnown: true,
      });
      await controller.startJob(["M5", "G1 X10 Y20 F1000", "M5"]);
      transport.ack(3);
      await flush();
      expect(controller.getSnapshot().job.status).toBe("completed");
    },
  );

  it.each(["0.9i.2021.11", "1.0c.2021.11", "11.1a", "2.0a", "unknown 1.1"])(
    "rejects unsupported firmware %s even if its build contains 1.1",
    async (version) => {
      const transport = new FakeTransport();
      transport.version = version;
      const controller = new MachineController(() => transport, {
        startupGraceMs: 0,
      });
      controllers.push(controller);
      await expect(controller.connect(profile, false)).rejects.toThrow(
        "GRBL 1.1-compatible firmware",
      );
      expect(controller.getSnapshot().connected).toBe(false);
      expect(transport.closed).toBe(true);
      expect(transport.commands()).not.toContain("G54\n");
    },
  );

  it("retains laser mode and power validation for Grbl_ESP32 1.3", async () => {
    const first = await connected((transport) => {
      transport.version = "1.3a.20211103:";
      transport.laserMode = 0;
    });
    await expect(first.controller.startJob(["M4 S100"])).rejects.toThrow(
      "$32=1",
    );
    expect(first.transport.commands()).toHaveLength(0);
    const second = await connected((transport) => {
      transport.version = "1.3a.20211103:";
      transport.maxPower = 255;
    });
    await expect(second.controller.startJob(["M4 S100"])).rejects.toThrow(
      "$30 (255)",
    );
    expect(second.transport.commands()).toHaveLength(0);
  });

  it("verifies status, firmware and settings; converts machine coordinates to work coordinates", async () => {
    const { controller, transport } = await connected();
    expect(controller.getSnapshot()).toMatchObject({
      connected: true,
      connecting: false,
      laserMode: true,
      firmwareMaxPower: 1000,
      workPositionKnown: true,
      position: { x: 10, y: 20, z: 0 },
    });
    const snapshot = controller.getSnapshot();
    expect(controller.getSnapshot()).toBe(snapshot);
    transport.emit("<Run|MPos:17,");
    transport.emit("29,0>");
    expect(controller.getSnapshot().position).toEqual({ x: 15, y: 25, z: 0 });
    expect(controller.getSnapshot()).not.toBe(snapshot);
  });

  it("keeps work position unknown until an offset or direct WPos is received", async () => {
    const { controller, transport } = await connected((transport) => {
      transport.coordinates = "MPos:10,20,0";
    });
    expect(controller.getSnapshot().workPositionKnown).toBe(false);
    await expect(controller.startJob(["G1 X10 F1000"])).rejects.toThrow(
      "Work coordinates",
    );
    transport.coordinates = "WPos:5,6,0";
    transport.status();
    expect(controller.getSnapshot()).toMatchObject({
      workPositionKnown: true,
      position: { x: 5, y: 6, z: 0 },
    });
  });

  it("converts inch status reports to millimeters according to $13", async () => {
    const { controller, transport } = await connected((transport) => {
      transport.reportInches = 1;
      transport.coordinates = "MPos:2,3,0|WCO:1,1,0";
    });
    expect(controller.getSnapshot().position.x).toBeCloseTo(25.4);
    expect(controller.getSnapshot().position.y).toBeCloseTo(50.8);
    transport.coordinates = "WPos:1,2,0";
    transport.status();
    expect(controller.getSnapshot().position).toEqual({
      x: 25.4,
      y: 50.8,
      z: 0,
    });
  });

  it("does not declare a port connected without a status handshake", async () => {
    vi.useFakeTimers();
    const transport = new FakeTransport();
    transport.reportStatus = false;
    const controller = new MachineController(() => transport, {
      startupGraceMs: 0,
    });
    controllers.push(controller);
    const connecting = controller.connect(profile, false);
    const rejection = expect(connecting).rejects.toThrow(
      "No GRBL status response",
    );
    await flush();
    expect(controller.getSnapshot()).toMatchObject({
      connected: false,
      connecting: true,
    });
    await vi.advanceTimersByTimeAsync(8000);
    await rejection;
    expect(controller.getSnapshot()).toMatchObject({
      connected: false,
      connecting: false,
      state: "Disconnected",
    });
    expect(transport.closed).toBe(true);
  });

  it("waits out an AVR bootloader interval and sends only realtime status before firmware is ready", async () => {
    vi.useFakeTimers();
    const transport = new FakeTransport();
    transport.reportStatus = false;
    const controller = new MachineController(() => transport, {
      startupGraceMs: 2000,
    });
    controllers.push(controller);
    const connection = controller.connect(profile, false);
    await vi.advanceTimersByTimeAsync(1500);
    expect(controller.getSnapshot().connected).toBe(false);
    expect(transport.commands()).toHaveLength(0);
    transport.emit("Grbl 1.1h ['$' for help]\r\n");
    transport.reportStatus = true;
    await vi.advanceTimersByTimeAsync(500);
    await connection;
    expect(transport.commands()).toEqual(["$I\n", "$$\n", "M5\n", "G54\n"]);
    expect(controller.getSnapshot()).toMatchObject({
      connected: true,
      workPositionKnown: true,
    });
  });

  it("restarts initialization if a late boot banner interrupts a settings command", async () => {
    const { controller } = await connected((transport) => {
      transport.restartOnBuildQuery = true;
    });
    expect(controller.getSnapshot()).toMatchObject({
      connected: true,
      workPositionKnown: true,
      laserMode: true,
    });
    expect(
      controller
        .getSnapshot()
        .logs.some((log) => log.text.includes("Restarting the status")),
    ).toBe(true);
  });

  it("discards stale offset samples received during zeroing and waits for a fresh offset", async () => {
    const { controller, transport } = await connected((transport) => {
      transport.autoAck = true;
    });
    transport.onCommand = (line) => {
      if (line.startsWith("G10 ")) {
        transport.status(); // This status still describes the coordinates before G10.
        transport.coordinates = "MPos:12,24,0"; // Subsequent sparse status has no fresh WCO yet.
      }
    };
    await controller.zero();
    expect(controller.getSnapshot().workPositionKnown).toBe(false);
    await expect(controller.goTo(1, 1)).rejects.toThrow("work coordinates");
    transport.coordinates = "MPos:12,24,0|WCO:12,24,0";
    transport.status();
    expect(controller.getSnapshot()).toMatchObject({
      workPositionKnown: true,
      position: { x: 0, y: 0, z: 0 },
    });
  });

  it("connects in Alarm without selecting coordinates, then permits Home and establishes G54", async () => {
    const { controller, transport } = await connected((transport) => {
      transport.state = "Alarm";
      transport.autoAck = true;
    });
    expect(controller.getSnapshot()).toMatchObject({
      connected: true,
      state: "Alarm",
      workPositionKnown: false,
    });
    transport.onCommand = (line) => {
      if (line === "$H\n") transport.state = "Idle";
    };
    await controller.home();
    expect(transport.commands()).toEqual(["$H\n", "M5\n", "G54\n"]);
    expect(controller.getSnapshot()).toMatchObject({
      state: "Idle",
      workPositionKnown: true,
    });
  });

  it.each(["Home", "Jog", "Run", "Hold:0"])(
    "sends reset before disconnecting from %s even without a submitted job",
    async (state) => {
      const { controller, transport } = await connected();
      transport.state = state;
      transport.status();
      await controller.disconnect();
      expect(
        transport.writes.some((data) => data.length === 1 && data[0] === 0x18),
      ).toBe(true);
      expect(transport.closed).toBe(true);
    },
  );

  it("accounts for every unacknowledged byte and frees only acknowledged lines", async () => {
    const { controller, transport } = await connected();
    const line = "G1 X100.000 Y100.000 F1000 S1000";
    const bytes = new TextEncoder().encode(`${line}\n`).length;
    await controller.startJob(Array(30).fill(line));
    const before = transport.commands().length;
    expect(before).toBe(Math.floor(120 / bytes));
    expect(before * bytes).toBeLessThanOrEqual(120);
    transport.emit("[MSG:informational message]\r\n");
    transport.status();
    expect(transport.commands()).toHaveLength(before);
    transport.ack();
    await flush();
    expect(transport.commands()).toHaveLength(before + 1);
    expect(controller.getSnapshot().job).toMatchObject({
      sent: before + 1,
      acknowledged: 1,
      status: "running",
    });
  });

  it("does not swallow acknowledgements after a status frame whose closing > was lost", async () => {
    const { controller, transport } = await connected();
    await controller.startJob([
      "G1 X38.72 Y72.129 F2000 S0",
      "G1 X38.974 Y72.129 F2000 S900",
    ]);
    transport.state = "Run";
    // One corrupted byte (the closing ">") on the serial line, then two acks,
    // then the next intact status report.
    transport.emit("<Run|MPos:38.700,72.125,0.000|FS:2000,0\r\nok\r\nok\r\n");
    transport.emit("<Run|MPos:38.900,72.125,0.000|FS:2000,900>\r\n");
    await flush();
    expect(controller.getSnapshot().job).toMatchObject({
      acknowledged: 2,
      status: "finishing",
    });
    expect(
      controller.getSnapshot().logs.some((log) => /Malformed/.test(log.text)),
    ).toBe(true);
  });

  it("waits for Idle after all acknowledgements before completing a job", async () => {
    const { controller, transport } = await connected();
    await controller.startJob(["G1 X10 F1000", "M5"]);
    transport.state = "Run";
    transport.ack(2);
    await flush();
    expect(controller.getSnapshot().job).toMatchObject({
      acknowledged: 2,
      total: 2,
      status: "finishing",
    });
    transport.state = "Idle";
    transport.status();
    expect(controller.getSnapshot().job.status).toBe("completed");
  });

  it("sends exact realtime bytes and does not feed new job lines while paused", async () => {
    const { controller, transport } = await connected();
    await controller.startJob(
      Array(20).fill("G1 X100.000 Y100.000 F1000 S1000"),
    );
    await controller.pause();
    const sent = transport.commands().length;
    transport.ack();
    await flush();
    expect(transport.commands()).toHaveLength(sent);
    expect(
      transport.writes.some((data) => data.length === 1 && data[0] === 33),
    ).toBe(true);
    transport.state = "Hold:0";
    transport.status();
    await controller.resume();
    expect(
      transport.writes.some((data) => data.length === 1 && data[0] === 126),
    ).toBe(true);
    expect(transport.commands().length).toBeGreaterThan(sent);
  });

  it("cancels buffered motion with reset, then verifies the restarted controller", async () => {
    const { controller, transport } = await connected();
    await controller.startJob(
      Array(20).fill("G1 X100.000 Y100.000 F1000 S1000"),
    );
    await controller.stop();
    expect(
      transport.writes.some((data) => data.length === 1 && data[0] === 0x18),
    ).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({
      connected: true,
      laserMode: true,
      job: { status: "stopped" },
    });
    expect(transport.commands().slice(-4)).toEqual([
      "$I\n",
      "$$\n",
      "M5\n",
      "G54\n",
    ]);
  });

  it("rejects burn jobs if laser mode or maximum power is unverified", async () => {
    const first = await connected((transport) => {
      transport.laserMode = null;
    });
    await expect(first.controller.startJob(["M4 S100"])).rejects.toThrow(
      "$32=1",
    );
    expect(first.transport.commands()).toHaveLength(0);
    const second = await connected((transport) => {
      transport.maxPower = 255;
    });
    await expect(second.controller.startJob(["M4 S100"])).rejects.toThrow(
      "$30 (255)",
    );
    expect(second.transport.commands()).toHaveLength(0);
  });

  it("rejects motion and duplicate job submissions while a job is active", async () => {
    const { controller, transport } = await connected();
    await controller.startJob(["G1 X10 F1000"]);
    const commands = transport.commands().length;
    await expect(controller.startJob(["M5"])).rejects.toThrow("current job");
    await expect(controller.jog(1, 0)).rejects.toThrow("current job");
    await expect(controller.zero()).rejects.toThrow("current job");
    await expect(controller.sendCommand("$32=0")).rejects.toThrow(
      "Console accepts",
    );
    expect(transport.commands()).toHaveLength(commands);
  });

  it("turns the laser off before dedicated jog/navigation commands and validates targets", async () => {
    const { controller, transport } = await connected((transport) => {
      transport.autoAck = true;
    });
    await controller.jog(1, -2);
    expect(transport.commands()).toEqual([
      "M5\n",
      "G54\n",
      "$J=G21 G91 X1.000 Y-2.000 F1200\n",
    ]);
    transport.writes = [];
    await controller.goTo(200, 100);
    expect(transport.commands()).toEqual([
      "M5\n",
      "G54\n",
      "$J=G21 G90 X200.000 Y100.000 F1200\n",
    ]);
    await expect(controller.goTo(301, 10)).rejects.toThrow("working area");
  });

  it("aborts remaining buffered moves after a G-code rejection and records the cause", async () => {
    const { controller, transport } = await connected();
    await controller.startJob(
      Array(20).fill("G1 X100.000 Y100.000 F1000 S1000"),
    );
    transport.emit("error:20\r\n");
    await flush();
    expect(controller.getSnapshot()).toMatchObject({
      job: { status: "error" },
      error: expect.stringContaining("error:20"),
    });
    expect(
      transport.writes.some((data) => data.length === 1 && data[0] === 0x18),
    ).toBe(true);
  });

  it("invalidates readiness after an unexpected firmware restart", async () => {
    const { controller, transport } = await connected();
    await controller.startJob(["G1 X100 F1000"]);
    transport.emit("Grbl 1.1h ['$' for help]\r\n");
    expect(controller.getSnapshot()).toMatchObject({
      workPositionKnown: false,
      laserMode: null,
      job: { status: "error" },
      error: expect.stringContaining("restarted unexpectedly"),
    });
    await expect(controller.startJob(["M5"])).rejects.toThrow("verify");
  });

  it("marks an interrupted job as errored and closes a disconnected transport", async () => {
    const { controller, transport } = await connected();
    await controller.startJob(["G1 X100 F1000"]);
    transport.disconnected(new Error("USB removed"));
    await flush();
    expect(controller.getSnapshot()).toMatchObject({
      connected: false,
      state: "Disconnected",
      job: { status: "error" },
      error: "USB removed",
    });
    expect(transport.closed).toBe(true);
  });

  it("detects a silent connection even if the serial port stays open", async () => {
    vi.useFakeTimers();
    const { controller, transport } = await connected();
    transport.reportStatus = false;
    await vi.advanceTimersByTimeAsync(5500);
    expect(controller.getSnapshot()).toMatchObject({
      connected: false,
      error: expect.stringContaining("stopped reporting status"),
    });
  });

  it("simulates accepted G-code independently from physical motion completion", async () => {
    vi.useFakeTimers();
    const controller = new MachineController();
    controllers.push(controller);
    await controller.connect(profile, true);
    expect(controller.getSnapshot()).toMatchObject({
      simulated: true,
      connected: true,
    });
    await controller.startJob(["G21", "G90", "G1 X10 F600", "M5"]);
    await flush();
    expect(controller.getSnapshot().job.status).toBe("finishing");
    await vi.advanceTimersByTimeAsync(300);
    expect(controller.getSnapshot().position.x).toBeGreaterThan(0);
    await controller.pause();
    const pausedX = controller.getSnapshot().position.x;
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.getSnapshot().position.x).toBe(pausedX);
    await controller.resume();
    await vi.advanceTimersByTimeAsync(1200);
    expect(controller.getSnapshot()).toMatchObject({
      position: { x: 10, y: 0, z: 0 },
      job: { status: "completed" },
    });
  });

  it("limits simulated planner capacity so acknowledgement progress follows execution of long programs", async () => {
    vi.useFakeTimers();
    const controller = new MachineController();
    controllers.push(controller);
    await controller.connect(profile, true);
    const lines = Array.from(
      { length: 40 },
      (_, index) => `G1 X${index + 1} F600`,
    );
    await controller.startJob(lines);
    await flush();
    const initialAcknowledged = controller.getSnapshot().job.acknowledged;
    expect(initialAcknowledged).toBe(16);
    expect(controller.getSnapshot().job.status).toBe("running");
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.getSnapshot().job.acknowledged).toBeGreaterThan(
      initialAcknowledged,
    );
    expect(controller.getSnapshot().job.acknowledged).toBeLessThan(
      lines.length,
    );
    await controller.pause();
    const paused = controller.getSnapshot().job.acknowledged;
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.getSnapshot().job.acknowledged).toBe(paused);
    await controller.resume();
    await vi.advanceTimersByTimeAsync(4000);
    expect(controller.getSnapshot()).toMatchObject({
      position: { x: 40, y: 0, z: 0 },
      job: { status: "completed", acknowledged: 40 },
    });
  });
});

describe("automatic job homing", () => {
  it("homes before streaming and after fresh Idle; preserves G54 without zeroing", async () => {
    const { controller, transport } = await connected((t) => {
      t.autoAck = true;
    }, true);
    const phases: string[] = [];
    controller.subscribe(() =>
      phases.push(controller.getSnapshot().job.status),
    );
    await controller.startJob(["G1 X10 F1000 S100", "M5"]);
    await flush();
    const commands = transport.commands();
    expect(commands.filter((c) => c === "$H\n")).toHaveLength(2);
    expect(commands.indexOf("$H\n")).toBeLessThan(
      commands.indexOf("G1 X10 F1000 S100\n"),
    );
    expect(commands.lastIndexOf("$H\n")).toBeGreaterThan(
      commands.indexOf("G1 X10 F1000 S100\n"),
    );
    expect(commands.some((c) => c.startsWith("G10"))).toBe(false);
    expect(phases).toContain("homing-before");
    expect(phases).toContain("homing-after");
    expect(controller.getSnapshot().job.status).toBe("completed");
  });
  it("defaults legacy profiles to auto-homing and requires enabled firmware homing", async () => {
    const transport = new FakeTransport();
    transport.homingEnabled = 0;
    const controller = new MachineController(() => transport, {
      startupGraceMs: 0,
    });
    controllers.push(controller);
    const { autoHome: _flag, ...legacy } = profile;
    await controller.connect(legacy);
    transport.writes = [];
    await expect(controller.startJob(["G1 X10 F1000"])).rejects.toThrow(
      "$22=1",
    );
    expect(transport.commands()).toEqual([]);
  });
  it("allows Frame to explicitly skip homing while profile auto-home remains enabled", async () => {
    const { controller, transport } = await connected((t) => {
      t.autoAck = true;
    }, true);
    await controller.startJob(["M5", "G1 X10 F1000 S0"], { autoHome: false });
    await flush();
    expect(transport.commands()).not.toContain("$H\n");
    expect(controller.getSnapshot().job.status).toBe("completed");
  });
  it("does not send engraving if pre-job homing is rejected", async () => {
    const { controller, transport } = await connected(undefined, true);
    transport.onCommand = (line) => {
      if (line === "$H\n") transport.emit("error:5\n");
      else if (line.endsWith("\n")) transport.emit("ok\n");
    };
    await expect(controller.startJob(["G1 X10 F1000 S100"])).rejects.toThrow();
    expect(transport.commands().some((c) => c.startsWith("G1"))).toBe(false);
    expect(controller.getSnapshot().job.status).toBe("error");
  });
  it("stopping during pre-home invalidates the pending start and never engraves", async () => {
    const { controller, transport } = await connected(undefined, true);
    const start = controller.startJob(["G1 X10 F1000 S100"]).catch((e) => e);
    transport.ack();
    await flush();
    expect(transport.commands()).toContain("$H\n");
    await controller.stop();
    await start;
    await flush();
    expect(transport.commands().some((c) => c.startsWith("G1"))).toBe(false);
    expect(controller.getSnapshot().job.status).toBe("stopped");
  });
  it("does not report completion when final homing fails", async () => {
    const { controller, transport } = await connected(undefined, true);
    let homes = 0;
    transport.onCommand = (line) => {
      if (line === "$H\n" && ++homes === 2) transport.emit("error:5\n");
      else if (line.endsWith("\n")) transport.emit("ok\n");
    };
    await controller.startJob(["G1 X10 F1000 S100", "M5"]);
    await flush();
    expect(controller.getSnapshot().job.status).toBe("error");
    expect(homes).toBe(2);
  });
  it("waits for a fresh work offset when the first post-home report omits WCO", async () => {
    const { controller, transport } = await connected((t) => {
      t.autoAck = true;
    }, true);
    let selections = 0;
    transport.onCommand = (line) => {
      if (line === "G54\n" && ++selections === 1)
        transport.coordinates = "MPos:12,24,0";
    };
    const start = controller.startJob(["G1 X10 F1000 S100", "M5"]);
    await flush();
    expect(controller.getSnapshot().job.status).toBe("homing-before");
    expect(transport.commands().some((c) => c.startsWith("G1"))).toBe(false);
    transport.coordinates = "MPos:12,24,0|WCO:2,4,0";
    transport.status();
    await start;
    await flush();
    expect(controller.getSnapshot().job.status).toBe("completed");
  });
  it("rejects malformed G-code before moving to home", async () => {
    const { controller, transport } = await connected(undefined, true);
    await expect(controller.startJob(["$H"])).rejects.toThrow("invalid");
    expect(transport.commands()).toEqual([]);
  });
});
