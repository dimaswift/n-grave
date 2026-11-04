export interface MachineSnapshot {
  connected: boolean;
  connecting: boolean;
  simulated: boolean;
  state: string;
  /** Work coordinates in millimeters, never unconverted machine coordinates. */
  position: { x: number; y: number; z: number };
  workPositionKnown: boolean;
  firmware: string;
  homingEnabled: boolean | null;
  laserMode: boolean | null;
  firmwareMaxPower: number | null;
  job: {
    status:
      | "homing-before"
      | "homing-after"
      | "idle"
      | "running"
      | "paused"
      | "finishing"
      | "completed"
      | "stopped"
      | "error";
    sent: number;
    acknowledged: number;
    total: number;
    startedAt: number | null;
    elapsedSeconds: number;
  };
  logs: {
    id: number;
    time: string;
    direction: "in" | "out" | "info";
    text: string;
  }[];
  error: string | null;
}

export interface MachineTransport {
  open(
    baudRate: number,
    onData: (data: string) => void,
    onDisconnect: (error: Error) => void,
  ): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}
