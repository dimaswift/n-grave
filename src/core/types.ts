export interface Point {
  x: number;
  y: number;
}
export interface ShapePath {
  power?: number;
  scan?: number;
  points: Point[];
  closed: boolean;
}
export type ShapeKind =
  | "rectangle"
  | "ellipse"
  | "line"
  | "polygon"
  | "spiral"
  | "gear"
  | "svg"
  | "procedural"
  | "guide"
  | "image";
export interface Layer {
  id: string;
  name: string;
  color: string;
  order: number;
  enabled: boolean;
  dimmed: boolean;
  mode: "trace" | "fill";
  /** M3 constant power instead of M4 dynamic power (LightBurn's "Constant Power Mode"). */
  constantPower: boolean;
  overscan: number;
  image: ImageSettings;
  speed: number;
  power: number;
  passes: number;
  spacing: number;
  angle: number;
  orientations: number;
}
export interface ImageSettings {
  mode: string;
  dpi: number;
  brightness: number;
  contrast: number;
  gamma: number;
  threshold: number;
  invert: boolean;
  serpentine: boolean;
}
export interface RasterImage {
  id: string;
  dataUrl: string;
  width: number;
  height: number;
  gray: string;
}
export interface Shape {
  image?: RasterImage;
  layerId?: string;
  color?: string;
  operation?: Layer;
  id: string;
  name: string;
  kind: ShapeKind;
  paths: ShapePath[];
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  visible: boolean;
  dimmed?: boolean;
  locked?: boolean;
  machineId?: string;
  parameters?: ShapeParameters;
  power: number;
  speed: number;
  passes: number;
  source?: string;
  sourceGroup?: string;
}
export interface ShapeParameters {
  width?: number;
  height?: number;
  radius?: number;
  turns?: number;
  teeth?: number;
  toothDepth?: number;
  holeDiameter?: number;
}
export interface MachineProfile {
  autoHome?: boolean;
  id: string;
  name: string;
  width: number;
  height: number;
  baudRate: number;
  maxPower: number;
  jogSpeed: number;
}
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}
export interface Job {
  lines: string[];
  totalDistance: number;
  estimatedSeconds: number;
  bounds: Bounds;
  segmentCount: number;
  previewShapes: Shape[];
  moves: JobMove[];
  clippedCount: number;
}
export interface JobMove {
  from: Point;
  to: Point;
  travel: boolean;
  shapeId: string;
  pass: number;
}
export type Tool =
  | "select"
  | "pan"
  | "rectangle"
  | "ellipse"
  | "line"
  | "target"
  | "guide";
