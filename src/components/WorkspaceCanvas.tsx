import {
  selectionCorners,
  scaleSelection,
  snapSelection,
} from "../core/selection";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Minus, Plus, Scan, Crosshair } from "lucide-react";
import type {
  Layer,
  MachineProfile,
  Point,
  Shape,
  Tool,
  JobMove,
} from "../core/types";
import {
  getLocalBounds,
  worldPaths,
  shapeBounds,
  documentBounds,
} from "../core/geometry";
import {
  renderCanvas2D,
  WebGPUWorkspaceRenderer,
} from "../rendering/workspace-renderer";
import type {
  Color,
  DrawCommand,
  Scene,
} from "../rendering/workspace-renderer";
import "./workspace-canvas.css";

interface Props {
  shapes: Shape[];
  layers?: Layer[];
  selectedId: string | null;
  selectedIds?: string[];
  onSelection?: (ids: string[]) => void;
  onChangeMany?: (shapes: Shape[]) => void;
  jobMoves?: JobMove[];
  machine: MachineProfile;
  tool: Tool;
  onSelect: (id: string | null) => void;
  onChange: (shape: Shape) => void;
  onCreate: (
    kind: "rectangle" | "ellipse" | "line" | "guide",
    start: Point,
    end: Point,
  ) => void;
  onTarget: (point: Point) => void;
  onCursor?: (point: Point | null) => void;
  onRenderer?: (name: string) => void;
  showGrid?: boolean;
  showTravel?: boolean;
  machinePosition?: Point | null;
  fitKey?: number;
}
interface View {
  scale: number;
  x: number;
  y: number;
}
type Interaction =
  | { kind: "pan"; start: Point; view: View }
  | { kind: "move"; start: Point; shapes: Shape[]; moved: boolean }
  | { kind: "marquee"; start: Point; end: Point; initial: string[] }
  | { kind: "groupResize"; shapes: Shape[]; corner: number; moved: boolean }
  | { kind: "resize"; shape: Shape; corner: number; moved: boolean }
  | {
      kind: "draw";
      shape: "rectangle" | "ellipse" | "line" | "guide";
      start: Point;
      end: Point;
    };

const palette = {
  background: [0.933, 0.941, 0.925, 1] as Color,
  bed: [0.992, 0.992, 0.977, 1] as Color,
  shadow: [0.21, 0.27, 0.21, 0.055] as Color,
  minor: [0.36, 0.4, 0.35, 0.1] as Color,
  major: [0.34, 0.39, 0.32, 0.18] as Color,
  border: [0.5, 0.55, 0.47, 0.56] as Color,
  shape: [0.23, 0.28, 0.23, 0.9] as Color,
  selection: [0.19, 0.42, 0.26, 1] as Color,
  bounds: [0.3, 0.49, 0.32, 0.52] as Color,
  travel: [0.49, 0.61, 0.56, 0.55] as Color,
  target: [0.85, 0.37, 0.14, 1] as Color,
};
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
const screen = (p: Point, view: View): Point => ({
  x: view.x + p.x * view.scale,
  y: view.y - p.y * view.scale,
});
const world = (p: Point, view: View): Point => ({
  x: (p.x - view.x) / view.scale,
  y: (view.y - p.y) / view.scale,
});
const transform = (point: Point, shape: Shape): Point => {
  const r = (shape.rotation * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r);
  return {
    x: shape.x + point.x * shape.scaleX * c - point.y * shape.scaleY * s,
    y: shape.y + point.x * shape.scaleX * s + point.y * shape.scaleY * c,
  };
};
function localCorners(shape: Shape): Point[] {
  const b = getLocalBounds(shape);
  return [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
  ];
}
function distanceToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = clamp(
    ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1),
    0,
    1,
  );
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function insidePolygon(point: Point, points: Point[]) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}
function hitShape(point: Point, shape: Shape, tolerance: number) {
  for (const path of worldPaths(shape)) {
    for (let i = 1; i < path.points.length; i++)
      if (
        distanceToSegment(point, path.points[i - 1], path.points[i]) < tolerance
      )
        return true;
    if (
      path.closed &&
      path.points.length > 2 &&
      (insidePolygon(point, path.points) ||
        distanceToSegment(point, path.points.at(-1)!, path.points[0]) <
          tolerance)
    )
      return true;
  }
  return false;
}

export default function WorkspaceCanvas(props: Props) {
  const {
    shapes,
    selectedId,
    machine,
    tool,
    showGrid = true,
    showTravel = false,
    machinePosition,
    fitKey,
  } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const gpuCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const gpuRef = useRef<WebGPUWorkspaceRenderer | null>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const draftRef = useRef<Shape[]>([]);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [view, setView] = useState<View>({ scale: 2, x: 80, y: 470 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [imageSources, setImageSources] = useState<
    Map<string, HTMLCanvasElement>
  >(new Map());
  const imageKey = shapes
    .filter((s) => s.image)
    .map((s) => s.image!.id)
    .join(",");
  useEffect(() => {
    let cancelled = false;
    const images = [
      ...new Map(
        shapes.filter((s) => s.image).map((s) => [s.image!.id, s.image!]),
      ).values(),
    ];
    void Promise.all(
      images.map(
        (im) =>
          new Promise<[string, HTMLCanvasElement] | null>((resolve) => {
            const img = new Image();
            img.onload = () => {
              const c = document.createElement("canvas");
              c.width = im.width;
              c.height = im.height;
              c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
              resolve([im.id, c]);
            };
            img.onerror = () => resolve(null);
            img.src = im.dataUrl;
          }),
      ),
    ).then((entries) => {
      if (!cancelled)
        setImageSources(
          new Map(
            entries.filter((e): e is [string, HTMLCanvasElement] => e !== null),
          ),
        );
    });
    return () => {
      cancelled = true;
    };
  }, [imageKey]);
  const [draft, setDraft] = useState<Shape[]>([]);
  const [marquee, setMarquee] = useState<Extract<
    Interaction,
    { kind: "marquee" }
  > | null>(null);
  const selectedIds = props.selectedIds ?? (selectedId ? [selectedId] : []);
  const select = (ids: string[]) =>
    props.onSelection
      ? props.onSelection(ids)
      : props.onSelect(ids.at(-1) ?? null);
  const [drawing, setDrawing] = useState<Extract<
    Interaction,
    { kind: "draw" }
  > | null>(null);
  const [snapTarget, setSnapTarget] = useState<Point | null>(null);
  const [target, setTarget] = useState<Point | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [rendererName, setRendererName] = useState("Initializing");
  const [cursor, setCursor] = useState<Point | null>(null);
  const [hoverHandle, setHoverHandle] = useState<number | null>(null);
  const [rendererRevision, setRendererRevision] = useState(0);
  const visibleShapes = useMemo(
    () =>
      shapes
        .filter(
          (shape) =>
            shape.visible &&
            props.layers?.find((l) => l.id === shape.layerId)?.enabled !==
              false,
        )
        .map((shape) => draft.find((item) => item.id === shape.id) ?? shape),
    [shapes, draft, props.layers],
  );
  const selectedShapes = visibleShapes.filter((shape) =>
    selectedIds.includes(shape.id),
  );
  const selected = selectedShapes.length === 1 ? selectedShapes[0] : undefined;

  const fit = useCallback(() => {
    const scale = Math.max(
      0.05,
      Math.min(
        (size.width - 126) / machine.width,
        (size.height - 145) / machine.height,
      ),
    );
    setView({
      scale,
      x: 32 + (size.width - 32 - machine.width * scale) / 2,
      y: 26 + (size.height - 68 + machine.height * scale) / 2,
    });
  }, [size, machine.width, machine.height]);
  useEffect(fit, [fit, fitKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: Math.max(1, entry.contentRect.width),
        height: Math.max(1, entry.contentRect.height),
      }),
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let renderer: WebGPUWorkspaceRenderer | null = null;
    const useFallback = () => {
      if (cancelled) return;
      gpuRef.current = null;
      setRendererName("Canvas 2D");
      propsRef.current.onRenderer?.("Canvas 2D");
      setRendererRevision((value) => value + 1);
    };
    void WebGPUWorkspaceRenderer.create(
      gpuCanvasRef.current!,
      useFallback,
      () => !cancelled,
    ).then((result) => {
      if (cancelled) {
        result?.dispose();
        return;
      }
      renderer = result;
      gpuRef.current = result;
      const name = result ? "WebGPU" : "Canvas 2D";
      setRendererName(name);
      propsRef.current.onRenderer?.(name);
      setRendererRevision((value) => value + 1);
    });
    return () => {
      cancelled = true;
      renderer?.dispose();
      gpuRef.current = null;
    };
  }, []);

  const zoom = useCallback(
    (factor: number, anchor?: Point) => {
      setView((previous) => {
        const at = anchor ?? { x: size.width / 2, y: size.height / 2 };
        const location = world(at, previous);
        const scale = clamp(previous.scale * factor, 0.1, 100);
        return {
          scale,
          x: at.x - location.x * scale,
          y: at.y + location.y * scale,
        };
      });
    },
    [size],
  );
  useEffect(() => {
    const element = overlayRef.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoom(Math.exp(-clamp(event.deltaY, -150, 150) * 0.006), {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoom]);
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLElement &&
        (event.target.matches("input, textarea, select") ||
          event.target.isContentEditable)
      )
        return;
      if (event.code === "Space") {
        event.preventDefault();
        setSpaceDown(true);
      }
      if (event.key === "Escape") {
        interactionRef.current = null;
        draftRef.current = [];
        setDraft([]);
        setMarquee(null);
        setDrawing(null);
        setDragging(false);
      }
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpaceDown(false);
    };
    const blur = () => {
      setSpaceDown(false);
      interactionRef.current = null;
      draftRef.current = [];
      setDraft([]);
      setMarquee(null);
      setDrawing(null);
      setDragging(false);
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(size.width * dpr));
    canvas.height = Math.max(1, Math.round(size.height * dpr));
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const commands: DrawCommand[] = [];
    const line = (a: Point, b: Point, color: Color, width = 1) =>
      commands.push({ type: "line", a, b, color, width });
    const worldLine = (a: Point, b: Point, color: Color, width = 1) =>
      line(screen(a, view), screen(b, view), color, width);
    const rect = (
      x: number,
      y: number,
      width: number,
      height: number,
      color: Color,
    ) => commands.push({ type: "rect", x, y, width, height, color });
    const dashed = (a: Point, b: Point, color: Color, width = 1, dash = 5) => {
      const distance = Math.hypot(b.x - a.x, b.y - a.y);
      // Clip dash counts at extreme zoom levels so a far-away segment cannot allocate unbounded geometry.
      const count = Math.min(3000, Math.ceil(distance / (dash * 2)));
      for (let i = 0; i < count; i++) {
        const t0 = (i * dash * 2) / distance,
          t1 = Math.min(1, (i * dash * 2 + dash) / distance);
        line(
          { x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 },
          { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 },
          color,
          width,
        );
      }
    };
    const topLeft = screen({ x: 0, y: machine.height }, view),
      bottomRight = screen({ x: machine.width, y: 0 }, view);
    rect(
      topLeft.x + 4,
      topLeft.y + 5,
      machine.width * view.scale,
      machine.height * view.scale,
      palette.shadow,
    );
    rect(
      topLeft.x,
      topLeft.y,
      machine.width * view.scale,
      machine.height * view.scale,
      palette.bed,
    );
    if (showGrid) {
      const step = view.scale < 0.8 ? 50 : 10;
      for (let x = 0; x <= machine.width && x / step < 3000; x += step)
        worldLine(
          { x, y: 0 },
          { x, y: machine.height },
          x % 50 === 0 ? palette.major : palette.minor,
          x % 50 === 0 ? 0.8 : 0.65,
        );
      for (let y = 0; y <= machine.height && y / step < 3000; y += step)
        worldLine(
          { x: 0, y },
          { x: machine.width, y },
          y % 50 === 0 ? palette.major : palette.minor,
          y % 50 === 0 ? 0.8 : 0.65,
        );
    }
    const bedCorners = [
      { x: 0, y: 0 },
      { x: machine.width, y: 0 },
      { x: machine.width, y: machine.height },
      { x: 0, y: machine.height },
    ];
    bedCorners.forEach((point, i) =>
      worldLine(point, bedCorners[(i + 1) % 4], palette.border),
    );
    let previous = machinePosition ?? { x: 0, y: 0 };
    for (const shape of visibleShapes) {
      const source = shape.image && imageSources.get(shape.image.id);
      if (source) {
        const b = getLocalBounds(shape),
          layer = props.layers?.find((l) => l.id === shape.layerId);
        const corners = [
          { x: b.minX, y: b.maxY },
          { x: b.maxX, y: b.maxY },
          { x: b.maxX, y: b.minY },
          { x: b.minX, y: b.minY },
        ].map((p) => screen(transform(p, shape), view));
        commands.push({
          type: "image",
          source,
          corners,
          opacity: shape.dimmed || layer?.dimmed?.valueOf() ? 0.24 : 1,
        });
      }
      for (const path of worldPaths(shape)) {
        if (!path.points.length) continue;
        if (showTravel && !props.jobMoves && shape.kind !== "guide")
          dashed(
            screen(previous, view),
            screen(path.points[0], view),
            palette.travel,
            1,
            4,
          );
        const layer = props.layers?.find((l) => l.id === shape.layerId);
        const hex = layer?.color ?? shape.color;
        const layerColor: Color | undefined =
          hex && /^#[0-9a-f]{6}$/i.test(hex)
            ? [
                parseInt(hex.slice(1, 3), 16) / 255,
                parseInt(hex.slice(3, 5), 16) / 255,
                parseInt(hex.slice(5, 7), 16) / 255,
                1,
              ]
            : undefined;
        const base: Color =
          shape.kind === "guide"
            ? [0.35, 0.48, 0.66, 0.7]
            : (layerColor ??
              (selectedIds.includes(shape.id)
                ? palette.selection
                : palette.shape));
        const color: Color = [
          base[0],
          base[1],
          base[2],
          base[3] *
            (shape.dimmed || layer?.dimmed ? 0.24 : 1) *
            (path.power ?? 1),
        ];
        for (let i = 1; i < path.points.length; i++)
          worldLine(
            path.points[i - 1],
            path.points[i],
            color,
            selectedIds.includes(shape.id) ? 1.6 : 1.25,
          );
        if (path.closed)
          worldLine(
            path.points.at(-1)!,
            path.points[0],
            color,
            selectedIds.includes(shape.id) ? 1.6 : 1.25,
          );
        if (shape.kind !== "guide")
          previous = path.closed ? path.points[0] : path.points.at(-1)!;
      }
    }
    if (props.jobMoves)
      for (const move of props.jobMoves) {
        const a = screen(move.from, view),
          b = screen(move.to, view);
        if (move.travel) dashed(a, b, [0.8, 0.43, 0.17, 0.75], 1, 5);
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length > 24) {
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            dx = (b.x - a.x) / length,
            dy = (b.y - a.y) / length;
          const color: Color = move.travel
            ? [0.8, 0.43, 0.17, 0.85]
            : palette.selection;
          line(
            mid,
            { x: mid.x - dx * 5 + dy * 3, y: mid.y - dy * 5 - dx * 3 },
            color,
          );
          line(
            mid,
            { x: mid.x - dx * 5 - dy * 3, y: mid.y - dy * 5 + dx * 3 },
            color,
          );
        }
      }
    if (snapTarget) {
      const p = screen(snapTarget, view);
      rect(p.x - 5, p.y - 5, 10, 10, [0.2, 0.5, 0.9, 0.8]);
    }
    if (selectedShapes.length > 1) {
      const b = documentBounds(selectedShapes);
      const corners = [
        { x: b.minX, y: b.minY },
        { x: b.maxX, y: b.minY },
        { x: b.maxX, y: b.maxY },
        { x: b.minX, y: b.maxY },
      ].map((p) => screen(p, view));
      corners.forEach((p, i) => {
        dashed(p, corners[(i + 1) % 4], palette.bounds, 1, 4);
        if (!selectedShapes.some((s) => s.locked))
          rect(p.x - 4, p.y - 4, 8, 8, palette.selection);
      });
    }
    if (marquee) {
      const a = screen(marquee.start, view),
        b = screen(marquee.end, view);
      rect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y),
        [0.4, 0.65, 0.35, 0.12],
      );
      const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
      corners.forEach((p, i) =>
        dashed(p, corners[(i + 1) % 4], palette.selection, 1, 4),
      );
    }
    for (const guide of visibleShapes.filter((s) => s.kind === "guide")) {
      const b = getLocalBounds(guide),
        step = view.scale < 2 ? 10 : 5;
      for (
        let x = 0;
        x <= b.width * Math.abs(guide.scaleX) && x / step < 1000;
        x += step
      ) {
        const a = transform(
          { x: b.minX + x / Math.abs(guide.scaleX), y: b.minY },
          guide,
        );
        const z = transform(
          {
            x: b.minX + x / Math.abs(guide.scaleX),
            y: b.minY + (x % 10 === 0 ? 3 : 1.5) / Math.abs(guide.scaleY),
          },
          guide,
        );
        worldLine(a, z, [0.35, 0.48, 0.66, guide.dimmed ? 0.2 : 0.6]);
      }
      for (
        let y = 0;
        y <= b.height * Math.abs(guide.scaleY) && y / step < 1000;
        y += step
      ) {
        const a = transform(
          { x: b.minX, y: b.minY + y / Math.abs(guide.scaleY) },
          guide,
        );
        const z = transform(
          {
            x: b.minX + (y % 10 === 0 ? 3 : 1.5) / Math.abs(guide.scaleX),
            y: b.minY + y / Math.abs(guide.scaleY),
          },
          guide,
        );
        worldLine(a, z, [0.35, 0.48, 0.66, guide.dimmed ? 0.2 : 0.6]);
      }
    }
    if (selected && !selected.locked) {
      const corners = localCorners(selected).map((point) =>
        screen(transform(point, selected), view),
      );
      corners.forEach((point, i) =>
        dashed(point, corners[(i + 1) % 4], palette.bounds, 0.8, 3),
      );
      for (const point of corners) {
        rect(point.x - 3.6, point.y - 3.6, 7.2, 7.2, palette.selection);
        rect(point.x - 2.4, point.y - 2.4, 4.8, 4.8, palette.bed);
      }
    }
    if (drawing) {
      let points: Point[];
      if (drawing.shape === "ellipse") {
        const cx = (drawing.start.x + drawing.end.x) / 2,
          cy = (drawing.start.y + drawing.end.y) / 2;
        points = Array.from({ length: 97 }, (_, i) => ({
          x:
            cx +
            ((drawing.end.x - drawing.start.x) / 2) *
              Math.cos((i * Math.PI * 2) / 96),
          y:
            cy +
            ((drawing.end.y - drawing.start.y) / 2) *
              Math.sin((i * Math.PI * 2) / 96),
        }));
      } else if (drawing.shape === "rectangle" || drawing.shape === "guide") {
        points = [
          drawing.start,
          { x: drawing.end.x, y: drawing.start.y },
          drawing.end,
          { x: drawing.start.x, y: drawing.end.y },
          drawing.start,
        ];
      } else points = [drawing.start, drawing.end];
      for (let i = 1; i < points.length; i++)
        worldLine(points[i - 1], points[i], palette.selection, 1.6);
    }
    const cross = (point: Point, color: Color, radius: number) => {
      const center = screen(point, view);
      line(
        { x: center.x - radius, y: center.y },
        { x: center.x + radius, y: center.y },
        color,
        1.3,
      );
      line(
        { x: center.x, y: center.y - radius },
        { x: center.x, y: center.y + radius },
        color,
        1.3,
      );
      for (let i = 0; i < 32; i++) {
        const a = (i * Math.PI * 2) / 32,
          b = ((i + 1) * Math.PI * 2) / 32;
        line(
          {
            x: center.x + Math.cos(a) * radius * 0.65,
            y: center.y + Math.sin(a) * radius * 0.65,
          },
          {
            x: center.x + Math.cos(b) * radius * 0.65,
            y: center.y + Math.sin(b) * radius * 0.65,
          },
          color,
          1,
        );
      }
    };
    if (target) cross(target, palette.target, 12);
    if (machinePosition) cross(machinePosition, palette.selection, 9);
    // The coordinate origin is always distinct from the movable machine head.
    const origin = screen({ x: 0, y: 0 }, view);
    line(origin, { x: origin.x + 21, y: origin.y }, palette.selection, 2);
    line(origin, { x: origin.x, y: origin.y - 21 }, palette.selection, 2);
    rect(origin.x - 2.5, origin.y - 2.5, 5, 5, palette.selection);
    const scene: Scene = { ...size, background: palette.background, commands };
    if (gpuRef.current) {
      try {
        gpuRef.current.render(scene, dpr);
        context.clearRect(0, 0, size.width, size.height);
      } catch {
        gpuRef.current.dispose();
        gpuRef.current = null;
        setRendererName("Canvas 2D");
        propsRef.current.onRenderer?.("Canvas 2D");
        renderCanvas2D(context, scene);
      }
    } else renderCanvas2D(context, scene);

    // Text remains crisp in a lightweight overlay while all geometry is drawn by WebGPU.
    context.fillStyle = "#e8ece4";
    context.fillRect(0, 0, size.width, 25);
    context.fillRect(0, 0, 32, size.height);
    context.strokeStyle = "#cdd5c7";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(32, 25);
    context.lineTo(size.width, 25);
    context.moveTo(32, 25);
    context.lineTo(32, size.height);
    context.stroke();
    context.font = '9px "SFMono-Regular", Consolas, monospace';
    context.fillStyle = "#788172";
    const majorStep = view.scale >= 3 ? 10 : view.scale >= 1 ? 50 : 100;
    const minorStep = majorStep / 5;
    const left = world({ x: 32, y: 25 }, view),
      right = world({ x: size.width, y: size.height }, view);
    for (
      let x = Math.ceil(left.x / minorStep) * minorStep;
      x <= right.x;
      x += minorStep
    ) {
      const px = screen({ x, y: 0 }, view).x;
      const major = Math.abs(x / majorStep - Math.round(x / majorStep)) < 0.001;
      context.beginPath();
      context.moveTo(px + 0.5, major ? 17 : 21);
      context.lineTo(px + 0.5, 25);
      context.stroke();
      if (major) {
        context.textAlign = "center";
        context.fillText(String(Math.round(x)), px, 12);
      }
    }
    for (
      let y = Math.ceil(right.y / minorStep) * minorStep;
      y <= left.y;
      y += minorStep
    ) {
      const py = screen({ x: 0, y }, view).y;
      const major = Math.abs(y / majorStep - Math.round(y / majorStep)) < 0.001;
      context.beginPath();
      context.moveTo(major ? 24 : 28, py + 0.5);
      context.lineTo(32, py + 0.5);
      context.stroke();
      if (major && py > 37) {
        context.save();
        context.translate(14, py);
        context.rotate(-Math.PI / 2);
        context.textAlign = "center";
        context.fillText(String(Math.round(y)), 0, 0);
        context.restore();
      }
    }
    context.fillStyle = "#e8ece4";
    context.fillRect(0, 0, 32, 25);
    context.fillStyle = "#788172";
    context.textAlign = "center";
    context.fillText("mm", 16, 16);
    if (topLeft.y > 47 && topLeft.x > 40) {
      context.fillStyle = "#7b8674";
      context.font = '10px "SFMono-Regular", Consolas, monospace';
      context.textAlign = "left";
      context.fillText(
        `${machine.width} × ${machine.height} mm`,
        topLeft.x,
        topLeft.y - 12,
      );
      context.textAlign = "right";
      context.fillText("WORK AREA", bottomRight.x, topLeft.y - 12);
    }
    if (origin.x > 43 && origin.y < size.height - 38) {
      context.fillStyle = "#6c7b66";
      context.font = '9px "SFMono-Regular", Consolas, monospace';
      context.textAlign = "left";
      context.fillText("0, 0", origin.x + 7, origin.y + 17);
    }
    for (const guide of visibleShapes.filter((s) => s.kind === "guide")) {
      const b = getLocalBounds(guide),
        at = screen(transform({ x: b.minX, y: b.maxY }, guide), view);
      context.font = '10px "SFMono-Regular", Consolas, monospace';
      context.textAlign = "left";
      context.fillStyle = guide.dimmed ? "#a8b4bf" : "#547a9a";
      context.fillText(
        `${guide.name} · ${(b.width * Math.abs(guide.scaleX)).toFixed(1)} × ${(b.height * Math.abs(guide.scaleY)).toFixed(1)} mm${guide.locked ? " · locked" : ""}`,
        at.x,
        at.y - 9,
      );
    }
    if (selected && dragging) {
      const b = getLocalBounds(selected),
        c = localCorners(selected).map((point) =>
          screen(transform(point, selected), view),
        );
      const position = c[2];
      const label = `${(b.width * Math.abs(selected.scaleX)).toFixed(1)} × ${(b.height * Math.abs(selected.scaleY)).toFixed(1)} mm`;
      context.font = '10px "SFMono-Regular", Consolas, monospace';
      const width = context.measureText(label).width + 16;
      context.fillStyle = "#344f36";
      context.fillRect(position.x + 10, position.y - 25, width, 24);
      context.fillStyle = "#ffffff";
      context.textAlign = "left";
      context.fillText(label, position.x + 18, position.y - 10);
    }
  }, [
    size,
    view,
    machine.width,
    machine.height,
    visibleShapes,
    imageSources,
    props.layers,
    snapTarget,
    selectedId,
    props.selectedIds,
    props.jobMoves,
    marquee,
    selected,
    drawing,
    target,
    machinePosition,
    showGrid,
    showTravel,
    dragging,
    rendererRevision,
  ]);

  const eventPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    event.currentTarget.focus();
    const point = eventPoint(event),
      location = world(point, view);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.button === 1 || spaceDown || tool === "pan") {
      interactionRef.current = { kind: "pan", start: point, view };
      setDragging(true);
      return;
    }
    if (tool === "target") {
      const position = {
        x: clamp(location.x, 0, machine.width),
        y: clamp(location.y, 0, machine.height),
      };
      setTarget(position);
      props.onTarget(position);
      return;
    }
    if (
      tool === "rectangle" ||
      tool === "ellipse" ||
      tool === "line" ||
      tool === "guide"
    ) {
      const next: Extract<Interaction, { kind: "draw" }> = {
        kind: "draw",
        shape: tool,
        start: location,
        end: location,
      };
      interactionRef.current = next;
      setDrawing(next);
      setDragging(true);
      return;
    }
    if (
      selected &&
      !selected.locked &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      const corner = localCorners(selected).findIndex((p) => {
        const s = screen(transform(p, selected), view);
        return Math.hypot(s.x - point.x, s.y - point.y) < 8;
      });
      if (corner >= 0) {
        interactionRef.current = {
          kind: "resize",
          shape: selected,
          corner,
          moved: false,
        };
        setDragging(true);
        return;
      }
    }
    if (
      selectedShapes.length > 1 &&
      !selectedShapes.some((s) => s.locked) &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      const corner = selectionCorners(selectedShapes).findIndex((p) => {
        const q = screen(p, view);
        return Math.hypot(q.x - point.x, q.y - point.y) < 8;
      });
      if (corner >= 0) {
        interactionRef.current = {
          kind: "groupResize",
          shapes: selectedShapes,
          corner,
          moved: false,
        };
        setDragging(true);
        return;
      }
    }
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    const hit = [...visibleShapes]
      .reverse()
      .find(
        (shape) => !shape.locked && hitShape(location, shape, 6 / view.scale),
      );
    if (hit) {
      const ids = additive
        ? selectedIds.includes(hit.id)
          ? selectedIds.filter((id) => id !== hit.id)
          : [...selectedIds, hit.id]
        : selectedIds.includes(hit.id)
          ? selectedIds
          : [hit.id];
      select(ids);
      if (ids.includes(hit.id)) {
        interactionRef.current = {
          kind: "move",
          start: location,
          shapes: visibleShapes.filter((s) => ids.includes(s.id) && !s.locked),
          moved: false,
        };
        setDragging(true);
      }
    } else {
      const next: Extract<Interaction, { kind: "marquee" }> = {
        kind: "marquee",
        start: location,
        end: location,
        initial: additive ? selectedIds : [],
      };
      interactionRef.current = next;
      setMarquee(next);
      setDragging(true);
      if (!additive) select([]);
    }
  };
  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = eventPoint(event),
      location = world(point, viewRef.current);
    setCursor(location);
    props.onCursor?.(location);
    const interaction = interactionRef.current;
    if (!interaction) {
      setHoverHandle(
        selected && !selected.locked && tool === "select"
          ? localCorners(selected).findIndex((p) => {
              const s = screen(transform(p, selected), view);
              return Math.hypot(s.x - point.x, s.y - point.y) < 8;
            })
          : null,
      );
      return;
    }
    if (interaction.kind === "pan") {
      setView({
        ...interaction.view,
        x: interaction.view.x + point.x - interaction.start.x,
        y: interaction.view.y + point.y - interaction.start.y,
      });
    } else if (interaction.kind === "marquee") {
      const next = { ...interaction, end: location };
      interactionRef.current = next;
      setMarquee(next);
    } else if (interaction.kind === "draw") {
      let end = location;
      if (event.shiftKey && interaction.shape !== "line") {
        const dx = location.x - interaction.start.x,
          dy = location.y - interaction.start.y,
          length = Math.max(Math.abs(dx), Math.abs(dy));
        end = {
          x: interaction.start.x + Math.sign(dx || 1) * length,
          y: interaction.start.y + Math.sign(dy || 1) * length,
        };
      } else if (event.shiftKey && interaction.shape === "line") {
        const dx = location.x - interaction.start.x,
          dy = location.y - interaction.start.y;
        const angle =
            (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4,
          length = Math.hypot(dx, dy);
        end = {
          x: interaction.start.x + Math.cos(angle) * length,
          y: interaction.start.y + Math.sin(angle) * length,
        };
      }
      const next = { ...interaction, end };
      interactionRef.current = next;
      setDrawing(next);
    } else if (interaction.kind === "move") {
      let dx = location.x - interaction.start.x,
        dy = location.y - interaction.start.y;
      if (event.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      if (
        !event.altKey &&
        !event.shiftKey &&
        interaction.shapes.every((s) => s.kind !== "guide")
      ) {
        const snap = snapSelection(
          interaction.shapes,
          shapes.filter((s) => s.kind === "guide"),
          { x: dx, y: dy },
          8 / view.scale,
        );
        dx = snap.delta.x;
        dy = snap.delta.y;
        setSnapTarget(snap.target);
      } else setSnapTarget(null);
      interaction.moved =
        interaction.moved || Math.hypot(dx, dy) * view.scale > 2;
      if (interaction.moved) {
        const next = interaction.shapes.map((shape) => ({
          ...shape,
          x: shape.x + dx,
          y: shape.y + dy,
        }));
        draftRef.current = next;
        setDraft(next);
      }
    } else if (interaction.kind === "groupResize") {
      const corners = selectionCorners(interaction.shapes),
        anchor = corners[(interaction.corner + 2) % 4],
        handle = corners[interaction.corner];
      const dx = handle.x - anchor.x,
        dy = handle.y - anchor.y;
      const factor = Math.max(
        0.005,
        ((location.x - anchor.x) * dx + (location.y - anchor.y) * dy) /
          (dx * dx + dy * dy || 1),
      );
      const next = scaleSelection(interaction.shapes, factor, anchor);
      interaction.moved = true;
      draftRef.current = next;
      setDraft(next);
    } else {
      const shape = interaction.shape,
        corners = localCorners(shape),
        anchorLocal = corners[(interaction.corner + 2) % 4],
        handleLocal = corners[interaction.corner];
      const anchor = transform(anchorLocal, shape),
        r = (shape.rotation * Math.PI) / 180,
        c = Math.cos(r),
        s = Math.sin(r);
      const dx = location.x - anchor.x,
        dy = location.y - anchor.y;
      let scaleX =
        Math.abs(handleLocal.x - anchorLocal.x) > 0.00001
          ? clamp(
              (dx * c + dy * s) / (handleLocal.x - anchorLocal.x),
              0.005,
              1000,
            )
          : shape.scaleX;
      let scaleY =
        Math.abs(handleLocal.y - anchorLocal.y) > 0.00001
          ? clamp(
              (-dx * s + dy * c) / (handleLocal.y - anchorLocal.y),
              0.005,
              1000,
            )
          : shape.scaleY;
      if (event.shiftKey || shape.kind === "gear" || shape.kind === "spiral") {
        const ratio = Math.max(scaleX / shape.scaleX, scaleY / shape.scaleY);
        scaleX = shape.scaleX * ratio;
        scaleY = shape.scaleY * ratio;
      }
      const next = {
        ...shape,
        scaleX,
        scaleY,
        x: anchor.x - anchorLocal.x * scaleX * c + anchorLocal.y * scaleY * s,
        y: anchor.y - anchorLocal.x * scaleX * s - anchorLocal.y * scaleY * c,
      };
      interaction.moved = true;
      draftRef.current = [next];
      setDraft([next]);
    }
  };
  const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    setSnapTarget(null);
    const interaction = interactionRef.current;
    if (
      interaction?.kind === "draw" &&
      Math.hypot(
        interaction.end.x - interaction.start.x,
        interaction.end.y - interaction.start.y,
      ) *
        view.scale >
        3
    )
      props.onCreate(interaction.shape, interaction.start, interaction.end);
    if (
      (interaction?.kind === "move" ||
        interaction?.kind === "resize" ||
        interaction?.kind === "groupResize") &&
      interaction.moved &&
      draftRef.current.length
    ) {
      if (props.onChangeMany) props.onChangeMany(draftRef.current);
      else props.onChange(draftRef.current[0]);
    }
    if (interaction?.kind === "marquee") {
      const minX = Math.min(interaction.start.x, interaction.end.x),
        maxX = Math.max(interaction.start.x, interaction.end.x);
      const minY = Math.min(interaction.start.y, interaction.end.y),
        maxY = Math.max(interaction.start.y, interaction.end.y);
      const ids = visibleShapes
        .filter((s) => {
          const b = shapeBounds(s);
          return (
            !s.locked &&
            b.minX >= minX &&
            b.maxX <= maxX &&
            b.minY >= minY &&
            b.maxY <= maxY
          );
        })
        .map((s) => s.id);
      select([...new Set([...interaction.initial, ...ids])]);
    }
    interactionRef.current = null;
    draftRef.current = [];
    setDraft([]);
    setMarquee(null);
    setDrawing(null);
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const cancel = () => {
    setSnapTarget(null);
    interactionRef.current = null;
    draftRef.current = [];
    setDraft([]);
    setMarquee(null);
    setDrawing(null);
    setDragging(false);
  };
  const cursorStyle =
    dragging && interactionRef.current?.kind === "pan"
      ? "grabbing"
      : spaceDown || tool === "pan"
        ? "grab"
        : tool !== "select"
          ? "crosshair"
          : hoverHandle !== null && hoverHandle >= 0
            ? hoverHandle % 2
              ? "nwse-resize"
              : "nesw-resize"
            : "default";
  return (
    <div
      className="workspace-canvas"
      ref={containerRef}
      data-renderer={rendererName}
    >
      <canvas
        ref={gpuCanvasRef}
        className="workspace-gpu-surface"
        aria-hidden="true"
      />
      <canvas
        ref={overlayRef}
        className="workspace-interaction-surface"
        aria-label="Engraving workspace. Select and drag shapes. Shift-click adds to selection; drag empty space for box selection. Drag corner handles to resize. Scroll to zoom and hold Space to pan."
        tabIndex={0}
        style={{ cursor: cursorStyle }}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={cancel}
        onPointerLeave={() => {
          if (!interactionRef.current) {
            setCursor(null);
            props.onCursor?.(null);
            setHoverHandle(null);
          }
        }}
        onContextMenu={(event) => event.preventDefault()}
      />
      <div className="workspace-bottom-left">
        <div
          className="workspace-zoom-controls"
          aria-label="Canvas view controls"
        >
          <button
            type="button"
            title="Zoom out"
            aria-label="Zoom out"
            onClick={() => zoom(1 / 1.2)}
          >
            <Minus size={13} />
          </button>
          <span>{Math.round((view.scale / (96 / 25.4)) * 100)}%</span>
          <button
            type="button"
            title="Zoom in"
            aria-label="Zoom in"
            onClick={() => zoom(1.2)}
          >
            <Plus size={13} />
          </button>
          <i />
          <button
            type="button"
            title="Fit working area"
            aria-label="Fit working area"
            onClick={fit}
          >
            <Scan size={13} />
            <span>Fit</span>
          </button>
        </div>
        <span className="workspace-interaction-hint">
          {tool === "target"
            ? "Click to set a move target"
            : tool === "guide"
              ? "Drag a measured guide · Never engraved"
              : tool === "select"
                ? "Box select · Shift-click to add · Space to pan"
                : tool === "pan"
                  ? "Drag to pan · Scroll to zoom"
                  : "Drag to draw · Shift to constrain"}
        </span>
      </div>
      <div className="workspace-coordinate-readout" aria-live="off">
        <Crosshair size={11} />
        <span>X {cursor ? cursor.x.toFixed(1) : "—"}</span>
        <span>Y {cursor ? cursor.y.toFixed(1) : "—"}</span>
        <span className="workspace-coordinate-unit">mm</span>
      </div>
    </div>
  );
}
