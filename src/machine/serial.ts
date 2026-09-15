import type { MachineTransport } from "./types";

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: {
    baudRate: number;
    bufferSize: number;
    flowControl: "none";
  }): Promise<void>;
  close(): Promise<void>;
}

/** A small Web Serial adapter. Firmware protocol and streaming live in the controller. */
export class WebSerialTransport implements MachineTransport {
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private reading: Promise<void> | null = null;
  private closing = false;

  async open(
    baudRate: number,
    onData: (data: string) => void,
    onDisconnect: (error: Error) => void,
  ) {
    const serial = (
      navigator as Navigator & {
        serial?: { requestPort(): Promise<SerialPortLike> };
      }
    ).serial;
    if (!serial)
      throw new Error(
        "USB connection requires Web Serial in Chrome or Edge on localhost or HTTPS. You can use the simulator in this browser.",
      );
    this.closing = false;
    // requestPort must remain directly in the user gesture's call chain.
    this.port = await serial.requestPort();
    await this.port.open({ baudRate, bufferSize: 4096, flowControl: "none" });
    if (!this.port.readable || !this.port.writable)
      throw new Error(
        "The selected serial port has no readable or writable stream.",
      );
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    const reader = this.reader;
    this.reading = (async () => {
      const decoder = new TextDecoder();
      try {
        while (!this.closing) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) onData(decoder.decode(value, { stream: true }));
        }
        if (!this.closing)
          onDisconnect(
            new Error(
              "The engraver disconnected. Its physical state is unknown.",
            ),
          );
      } catch (error) {
        if (!this.closing)
          onDisconnect(
            error instanceof Error ? error : new Error(String(error)),
          );
      } finally {
        reader.releaseLock();
        if (this.reader === reader) this.reader = null;
      }
    })();
  }

  async write(data: Uint8Array) {
    if (!this.writer || this.closing)
      throw new Error("The serial port is closed.");
    await this.writer.write(data);
  }

  async close() {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* A removed USB device may already be closed. */
    }
    await this.reading;
    this.reading = null;
    this.writer?.releaseLock();
    this.writer = null;
    try {
      await this.port?.close();
    } finally {
      this.port = null;
    }
  }
}
