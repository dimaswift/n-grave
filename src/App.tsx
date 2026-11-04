import ImageAdjustments from "./components/ImageAdjustments";
import { importImage } from "./core/image-import";
import { usePreparedJob, type JobInput } from "./components/usePreparedJob";
import { applyLayers, migrateLayers, validateLayers } from "./core/layers";
import { validateSettings, type SettingsBundle } from "./core/settings";
import LayerEditor from "./components/LayerEditor";
import SelectionTools from "./components/SelectionTools";
import {
  useState,
  useEffect,
  useRef,
  useSyncExternalStore,
  useMemo,
  type ReactNode,
} from "react";
import {
  MousePointer2,
  Hand,
  Square,
  Circle,
  Minus,
  Crosshair,
  Code2,
  Upload,
  Undo2,
  Redo2,
  ChevronDown,
  ChevronRight,
  Plus,
  X,
  Settings2,
  Cpu,
  Usb,
  Play,
  Pause,
  Square as StopIcon,
  Home,
  LocateFixed,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Copy,
  Trash2,
  Scan,
  Grid2X2,
  Route,
  Check,
  Terminal,
  Maximize,
  CircleHelp,
  Cable,
  Cog,
  MoveUpRight,
  FilePlus2,
  Save,
  Braces,
  PanelBottomClose,
  PanelBottomOpen,
  Pencil,
  Ruler,
  Image as ImageIcon,
  Download,
} from "lucide-react";
import type {
  Shape,
  Layer,
  ShapeKind,
  Point,
  MachineProfile,
  Tool,
} from "./core/types";
import { createShape, getLocalBounds, duplicateShape } from "./core/geometry";
import { frameJob, gcodeFile, gcodeFileName } from "./core/gcode";
import SvgImportPanel, { type SvgInput } from "./components/SvgImportPanel";
import {
  DEFAULT_MACHINE,
  readStored,
  saveStored,
  validateShapes,
  validMachine,
  downloadFile,
} from "./core/project";
import { examples, runProcedural } from "./procedural/api";
import { controller } from "./machine/instance";
import WorkspaceCanvas from "./components/WorkspaceCanvas";
import { ParameterPanel, MultiSelectionPanel } from "./components/ShapePanels";
import "./components/editor-tools.css";
import LayerList from "./components/LayerList";
import JobPreview from "./components/JobPreview";

const iconFor = (kind: ShapeKind) =>
  kind === "image"
    ? ImageIcon
    : kind === "guide"
      ? Ruler
      : kind === "ellipse"
        ? Circle
        : kind === "rectangle"
          ? Square
          : kind === "gear"
            ? Cog
            : kind === "line"
              ? Minus
              : kind === "svg"
                ? Upload
                : Route;
const round = (n: number) => Math.round(n * 1000) / 1000;
const time = (s: number) =>
  `${Math.floor(s / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(s % 60)
    .toString()
    .padStart(2, "0")}`;
function initialShapes() {
  try {
    const saved = readStored<unknown>("ngrave.document", null);
    if (saved) return validateShapes(saved);
  } catch {
    /* Invalid stored drafts fall back to the starter. */
  }
  const spiral = createShape("spiral", { radius: 56, turns: 7 });
  spiral.name = "Archimedean spiral";
  spiral.x = 150;
  spiral.y = 100;
  const circle = createShape("ellipse", { width: 128, height: 128 });
  circle.name = "Outer orbit";
  circle.x = 150;
  circle.y = 100;
  const gear = createShape("gear", { radius: 20, teeth: 16 });
  gear.name = "16-tooth gear";
  gear.x = 45;
  gear.y = 45;
  return [spiral, circle, gear];
}
function NumberField({
  label,
  value,
  onChange,
  unit,
  min,
  max,
  step = 1,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(round(value)));
  useEffect(() => setText(String(round(value))), [value]);
  const commit = () => {
    const n = Number(text);
    if (
      text.trim() &&
      Number.isFinite(n) &&
      (min === undefined || n >= min) &&
      (max === undefined || n <= max)
    )
      onChange(n);
    else setText(String(round(value)));
  };
  return (
    <label className="number-field">
      <span>{label}</span>
      <div>
        <input
          aria-label={label}
          type="number"
          value={text}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        {unit && <small>{unit}</small>}
      </div>
    </label>
  );
}
function IconButton({
  children,
  label,
  onClick,
  active,
  disabled,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      title={label}
      aria-label={label}
      className={`icon-button ${active ? "active" : ""}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    ref.current?.focus();
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const elements = ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]',
        );
        if (!elements?.length) return;
        const first = elements[0],
          last = elements[elements.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", fn);
    return () => {
      document.removeEventListener("keydown", fn);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="modal-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`modal ${wide ? "wide" : ""}`}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={19} />
          </IconButton>
        </header>
        {children}
      </div>
    </div>
  );
}
export default function App() {
  const [initialWorkspace] = useState(() => {
    let saved: Layer[] = [];
    try {
      saved = validateLayers(readStored("ngrave.layers", []));
    } catch {
      /* Migrate legacy drafts. */
    }
    return migrateLayers(initialShapes(), saved);
  });
  const [shapes, setShapes] = useState<Shape[]>(initialWorkspace.shapes);
  const [layers, setLayers] = useState<Layer[]>(initialWorkspace.layers);
  const [activeLayerId, setActiveLayerId] = useState(() =>
    readStored("ngrave.layerId", initialWorkspace.layers[0].id),
  );
  const activeLayer = layers.find((l) => l.id === activeLayerId) ?? layers[0];
  const [fixtureId, setFixtureId] = useState<string | null>(null);
  const [fixtureSettings, setFixtureSettings] = useState({
    speed: 1200,
    power: 10,
    passes: 1,
  });
  const [pendingSettings, setPendingSettings] = useState<SettingsBundle | null>(
    null,
  );
  const settingsFileRef = useRef<HTMLInputElement>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>(
    shapes[0] ? [shapes[0].id] : [],
  );
  const selectedId = selectedIds.at(-1) ?? null;
  const setSelectedId = (id: string | null) => setSelectedIds(id ? [id] : []);
  const [guides, setGuides] = useState<Shape[]>(() => {
    try {
      return validateShapes(readStored("ngrave.guides", [])).filter(
        (s) => s.kind === "guide",
      );
    } catch {
      return [];
    }
  });
  const [draftSaved, setDraftSaved] = useState(true);
  const [projectName, setProjectName] = useState(() =>
    readStored("ngrave.name", "Spiral study"),
  );
  const [profiles, setProfiles] = useState<MachineProfile[]>(() => {
    const p = readStored<MachineProfile[]>("ngrave.machines", [
      DEFAULT_MACHINE,
    ]);
    return Array.isArray(p) && p.length && p.every(validMachine)
      ? p.map((m) => ({ ...m, autoHome: m.autoHome !== false }))
      : [DEFAULT_MACHINE];
  });
  const [profileId, setProfileId] = useState(() =>
    readStored("ngrave.machineId", "default"),
  );
  const machine = profiles.find((p) => p.id === profileId) ?? profiles[0];
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const busy = [
    "running",
    "paused",
    "finishing",
    "homing-before",
    "homing-after",
  ].includes(state.job.status);
  const [tool, setTool] = useState<Tool>("select");
  const [rightTab, setRightTab] = useState<"object" | "machine" | "layers">(
    "object",
  );
  const [showGrid, setShowGrid] = useState(() =>
    readStored("ngrave.showGrid", true),
  );
  const [showTravel, setShowTravel] = useState(() =>
    readStored("ngrave.showTravel", false),
  );
  const [fitKey, setFitKey] = useState(0);
  const [renderer, setRenderer] = useState("Initializing");
  const [cursor, setCursor] = useState<Point | null>(null);
  const [target, setTarget] = useState<Point | null>(null);
  const [modal, updateModal] = useState<
    | "machine"
    | "connect"
    | "code"
    | "job"
    | "help"
    | "svg"
    | "settings"
    | "image"
    | null
  >(null);
  const importRequest = useRef(0);
  const setModal = (next: typeof modal) => {
    importRequest.current++;
    if (
      next !== "job" &&
      next !== "connect" &&
      ![
        "running",
        "paused",
        "finishing",
        "homing-before",
        "homing-after",
      ].includes(controller.getSnapshot().job.status)
    )
      setFixtureId(null);
    updateModal(next);
  };
  useEffect(
    () => () => {
      importRequest.current++;
    },
    [],
  );
  const [svgInput, setSvgInput] = useState<SvgInput | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const dragDepth = useRef(0);
  const [machineDraft, setMachineDraft] = useState(machine);
  const [notice, setNotice] = useState<string | null>(null);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleInput, setConsoleInput] = useState("");
  const [jogStep, setJogStep] = useState(10);
  const [dryRun, setDryRun] = useState(false);
  const [code, setCode] = useState(
    examples[0]?.code ?? "circle(150, 100, 40);",
  );
  const [codeError, setCodeError] = useState("");
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [exampleId, setExampleId] = useState(examples[0]?.id ?? "");
  const history = useRef<
    { shapes: Shape[]; guides: Shape[]; layers: Layer[] }[]
  >([]);
  const future = useRef<
    { shapes: Shape[]; guides: Shape[]; layers: Layer[] }[]
  >([]);
  const [, historyVersion] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const imageFileRef = useRef<HTMLInputElement>(null);
  const [imageLayerId, setImageLayerId] = useState<string | null>(null);
  const imageLayer = layers.find((l) => l.id === imageLayerId);
  const openImageAdjustments = (id: string) => {
    setImageLayerId(id);
    setModal("image");
  };
  const logsRef = useRef<HTMLDivElement>(null);
  const activeGuides = guides.filter((s) => s.machineId === machine.id);
  const allShapes = [...activeGuides, ...shapes];
  const selection = allShapes.filter((s) => selectedIds.includes(s.id));
  const selected = selection.length === 1 ? selection[0] : null;
  const selectLayer = (id: string, additive = false) => {
    setSelectedIds((ids) =>
      additive
        ? ids.includes(id)
          ? ids.filter((v) => v !== id)
          : [...ids, id]
        : [id],
    );
    setRightTab("object");
  };
  const commit = (next: Shape[], nextGuides = guides, nextLayers = layers) => {
    next = next.map((s) =>
      s.kind !== "guide" && !nextLayers.some((l) => l.id === s.layerId)
        ? { ...s, layerId: activeLayer.id }
        : s,
    );
    if (busy) return false;
    importRequest.current++;
    try {
      nextLayers = validateLayers(nextLayers);
      validateShapes(next);
      validateShapes(nextGuides);
    } catch (error) {
      report(error);
      return false;
    }
    history.current.push({ shapes, guides, layers });
    if (history.current.length > 70) history.current.shift();
    future.current = [];
    setShapes(next);
    setLayers(nextLayers);
    setGuides(nextGuides);
    historyVersion((n) => n + 1);
    return true;
  };
  const undo = () => {
    if (busy) return;
    const prev = history.current.pop();
    if (prev) {
      future.current.push({ shapes, guides, layers });
      setLayers(prev.layers);
      setShapes(prev.shapes);
      setGuides(prev.guides);
      historyVersion((n) => n + 1);
    }
  };
  const redo = () => {
    if (busy) return;
    const next = future.current.pop();
    if (next) {
      history.current.push({ shapes, guides, layers });
      setLayers(next.layers);
      setShapes(next.shapes);
      setGuides(next.guides);
      historyVersion((n) => n + 1);
    }
  };
  const updateMany = (next: Shape[]) => {
    const byId = new Map(next.map((s) => [s.id, s]));
    return commit(
      shapes.map((s) => byId.get(s.id) ?? s),
      guides.map((s) => byId.get(s.id) ?? s),
    );
  };
  const update = (shape: Shape) => updateMany([shape]);
  const patch = (p: Partial<Shape>) => {
    if (selected) update({ ...selected, ...p });
  };
  const remove = () => {
    if (!selection.length) return;
    if (
      commit(
        shapes.filter((s) => !selectedIds.includes(s.id)),
        guides.filter((s) => !selectedIds.includes(s.id)),
      )
    )
      setSelectedIds([]);
  };
  const duplicate = () => {
    const copies = selection.map(duplicateShape);
    if (
      commit(
        [...shapes, ...copies.filter((s) => s.kind !== "guide")],
        [...guides, ...copies.filter((s) => s.kind === "guide")],
      )
    )
      setSelectedIds(copies.map((s) => s.id));
  };
  const reorder = (direction: -1 | 1) => {
    const next = [...shapes];
    const indices = next.map((_, i) => i);
    if (direction === 1) indices.reverse();
    for (const i of indices) {
      const j = i + direction;
      if (
        j >= 0 &&
        j < next.length &&
        selectedIds.includes(next[i].id) &&
        !selectedIds.includes(next[j].id)
      )
        [next[i], next[j]] = [next[j], next[i]];
    }
    commit(next);
  };
  const addShape = (kind: ShapeKind) => {
    const s = createShape(kind);
    s.x = machine.width / 2;
    s.y = machine.height / 2;
    commit([...shapes, s]);
    setSelectedId(s.id);
    setTool("select");
    setRightTab("object");
  };
  const report = (e: unknown) =>
    setNotice(e instanceof Error ? e.message : String(e));
  const act = (fn: () => Promise<unknown> | unknown) => {
    try {
      Promise.resolve(fn()).catch(report);
    } catch (e) {
      report(e);
    }
  };
  useEffect(() => {
    if (!saveStored("ngrave.layers", layers))
      setNotice("Layer storage is full. Export settings to keep your changes.");
  }, [layers]);
  useEffect(() => {
    saveStored("ngrave.layerId", activeLayer.id);
  }, [activeLayer.id]);
  useEffect(() => {
    saveStored("ngrave.showGrid", showGrid);
    saveStored("ngrave.showTravel", showTravel);
  }, [showGrid, showTravel]);
  useEffect(() => {
    setDraftSaved(saveStored("ngrave.document", shapes));
  }, [shapes]);
  useEffect(() => {
    if (!saveStored("ngrave.guides", guides))
      setNotice("Guide storage is full. Changes could not be saved locally.");
  }, [guides]);
  useEffect(() => {
    saveStored("ngrave.name", projectName);
  }, [projectName]);
  useEffect(() => {
    saveStored("ngrave.machines", profiles);
  }, [profiles]);
  useEffect(() => {
    saveStored("ngrave.machineId", machine.id);
  }, [machine.id]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(null), 9000);
      return () => clearTimeout(t);
    }
  }, [notice]);
  useEffect(() => {
    logsRef.current?.scrollTo(0, logsRef.current.scrollHeight);
  }, [state.logs, consoleOpen]);
  useEffect(() => {
    if (!busy) return;
    const fn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", fn);
    return () => window.removeEventListener("beforeunload", fn);
  }, [busy]);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (
        modal ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(
          (e.target as HTMLElement).tagName,
        )
      )
        return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === "a") {
        e.preventDefault();
        setSelectedIds(
          shapes
            .filter(
              (s) =>
                s.visible &&
                !s.locked &&
                layers.find((l) => l.id === s.layerId)?.enabled !== false,
            )
            .map((s) => s.id),
        );
      } else if (mod && e.key === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (mod && e.key === "d") {
        e.preventDefault();
        duplicate();
      } else if (mod && e.key === "s") {
        e.preventDefault();
        saveProject();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove();
      } else if (e.key.toLowerCase() === "v") setTool("select");
      else if (e.key.toLowerCase() === "h") setTool("pan");
      else if (e.key.toLowerCase() === "r") setTool("rectangle");
      else if (e.key.toLowerCase() === "e") setTool("ellipse");
      else if (e.key.toLowerCase() === "l") setTool("line");
      else if (e.key === "Escape") {
        setSelectedId(null);
        setTool("select");
      }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  });
  const effectiveShapes = useMemo(
    () => applyLayers(shapes, layers),
    [shapes, layers],
  );
  const fixture =
    modal === "job" || modal === "connect" || busy
      ? activeGuides.find((g) => g.id === fixtureId)
      : undefined;
  const jobInput = useMemo<JobInput>(
    () => ({
      shapes: fixture
        ? [
            {
              ...fixture,
              ...fixtureSettings,
              kind: "svg",
              visible: true,
              dimmed: false,
              operation: undefined,
            },
          ]
        : effectiveShapes,
      machine,
      options: {
        dryRun,
        startPosition:
          machine.autoHome === false &&
          state.connected &&
          state.workPositionKnown
            ? state.position
            : undefined,
      },
    }),
    [
      effectiveShapes,
      fixture,
      fixtureSettings,
      machine,
      dryRun,
      modal === "job",
    ],
  );
  const prepared = usePreparedJob(jobInput);
  const exportGcode = () => {
    if (!prepared.job) return;
    const name = fixture
      ? `${projectName || "Untitled"} ${fixture.name}`
      : projectName || "Untitled";
    downloadFile(
      gcodeFileName(name, dryRun),
      gcodeFile(prepared.job, { name, machine, dryRun }),
    );
  };
  const saveProject = () =>
    downloadFile(
      `${projectName || "Untitled"}.ngrave`,
      JSON.stringify(
        { version: 2, name: projectName, shapes, layers },
        null,
        2,
      ),
      "application/json",
    );
  const importFile = async (file: File) => {
    const token = ++importRequest.current;
    if (busy) {
      setNotice("Finish or stop the current job before importing artwork.");
      return;
    }
    try {
      if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name)) {
        const imported = await importImage(file, machine);
        if (
          token !== importRequest.current ||
          [
            "running",
            "paused",
            "finishing",
            "homing-before",
            "homing-after",
          ].includes(controller.getSnapshot().job.status)
        )
          return;
        if (commit([...shapes, imported])) {
          setSelectedId(imported.id);
          setTool("select");
          setRightTab("object");
          setNotice(
            "Image imported. Use Adjust images on its layer to choose grayscale or dithering.",
          );
        }
        return;
      }
      if (file.size > 40_000_000)
        throw new Error("Import project files up to 40 MB.");
      const text = await file.text();
      if (token !== importRequest.current) return;
      if (
        [
          "running",
          "paused",
          "finishing",
          "homing-before",
          "homing-after",
        ].includes(controller.getSnapshot().job.status)
      ) {
        setNotice("Finish or stop the current job before importing artwork.");
        return;
      }
      if (file.name.toLowerCase().endsWith(".svg")) {
        setSvgInput({ text, filename: file.name });
        setModal("svg");
      } else {
        if (!/\.(ngrave|json)$/i.test(file.name))
          throw new Error("Choose an image, SVG or .ngrave project file.");
        const p = JSON.parse(text);
        if (![1, 2].includes(p.version))
          throw new Error("Unsupported project version.");
        const fileLayers = p.version === 2 ? validateLayers(p.layers) : [];
        const remap = new Map<string, string>();
        const merged = [...layers];
        for (const layer of fileLayers) {
          const existing = layers.find((l) => l.id === layer.id);
          if (existing && JSON.stringify(existing) === JSON.stringify(layer)) {
            remap.set(layer.id, layer.id);
            continue;
          }
          const id = existing ? crypto.randomUUID() : layer.id;
          remap.set(layer.id, id);
          merged.push({ ...layer, id });
        }
        const migration = migrateLayers(
          validateShapes(p.shapes).map((s) => ({
            ...s,
            layerId: s.layerId ? remap.get(s.layerId) : undefined,
          })),
          merged,
        );
        const imported = migration.shapes;
        if (!commit(imported, guides, migration.layers)) return;
        setSelectedId(imported[0]?.id ?? null);
        setProjectName(typeof p.name === "string" ? p.name : "Untitled");
        setModal(null);
      }
      setFitKey((k) => k + 1);
    } catch (e) {
      if (token === importRequest.current) report(e);
    }
  };
  const drawShape = (
    kind: "rectangle" | "ellipse" | "line" | "guide",
    a: Point,
    b: Point,
  ) => {
    const w = Math.abs(b.x - a.x),
      h = Math.abs(b.y - a.y);
    if (w < 0.05 && h < 0.05) return;
    const s = createShape(kind, {
      width: Math.max(w, 0.01),
      height: Math.max(h, 0.01),
    });
    s.x = (a.x + b.x) / 2;
    s.y = (a.y + b.y) / 2;
    if (kind === "line")
      s.paths = [
        {
          points: [
            { x: a.x - s.x, y: a.y - s.y },
            { x: b.x - s.x, y: b.y - s.y },
          ],
          closed: false,
        },
      ];
    if (kind === "guide") {
      s.name = `Fixture guide ${activeGuides.length + 1}`;
      s.machineId = machine.id;
      s.locked = true;
      s.power = 0;
      if (!commit(shapes, [...guides, s])) return;
    } else if (!commit([...shapes, s])) return;
    setSelectedId(s.id);
    setRightTab("object");
    setTool("select");
  };
  const runCode = async () => {
    setGenerating(true);
    setCodeError("");
    try {
      const result = await runProcedural(code);
      commit([
        ...(editingGroup
          ? shapes.filter((s) => (s.sourceGroup ?? s.id) !== editingGroup)
          : shapes),
        ...result,
      ]);
      setSelectedId(result[0]?.id ?? null);
      setModal(null);
      setNotice(
        `${editingGroup ? "Updated" : "Generated"} ${result.length} object${result.length === 1 ? "" : "s"}.`,
      );
      setEditingGroup(null);
    } catch (e) {
      setCodeError(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  };
  const connect = async (simulated: boolean) => {
    try {
      await controller.connect(machine, simulated);
      setModal(fixtureId ? "job" : null);
      setRightTab("machine");
      setNotice(
        simulated
          ? "Simulator connected. Motion and progress are simulated."
          : "GRBL connected. Machine controls are ready.",
      );
    } catch (e) {
      report(e);
    }
  };
  const saveMachine = () => {
    if (!validMachine(machineDraft) || !machineDraft.name.trim()) {
      setNotice("Enter a name and positive machine dimensions and settings.");
      return;
    }
    setProfiles((p) =>
      p.some((m) => m.id === machineDraft.id)
        ? p.map((m) => (m.id === machineDraft.id ? machineDraft : m))
        : [...p, machineDraft],
    );
    setProfileId(machineDraft.id);
    setFitKey((k) => k + 1);
    setModal(null);
  };
  const editMachine = () => {
    setMachineDraft({ ...machine });
    setModal("machine");
  };
  const bounds = selected ? getLocalBounds(selected) : null;
  const percentage = state.job.total
    ? Math.floor((state.job.acknowledged / state.job.total) * 100)
    : 0;
  const canMove = state.connected && !busy && state.state === "Idle";
  const canHome =
    state.connected && !busy && ["Idle", "Alarm"].includes(state.state);
  return (
    <div
      className="app-shell"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepth.current++;
        setDraggingFile(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = busy ? "none" : "copy";
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDraggingFile(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDraggingFile(false);
        if (e.dataTransfer.files.length !== 1) {
          setNotice("Import one SVG or project file at a time.");
          return;
        }
        void importFile(e.dataTransfer.files[0]);
      }}
    >
      <header className="topbar">
        <a
          className="brand"
          href="#"
          onClick={(e) => e.preventDefault()}
          aria-label="N GRAVE home"
        >
          <span className="brand-mark">N</span>
          <span>N·GRAVE</span>
          <small>STUDIO</small>
        </a>
        <span className="header-divider" />
        <div className="project-title">
          <input
            aria-label="Project name"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
          />
          <span>
            <i />{" "}
            {draftSaved ? "Saved locally" : "Storage full · export to save"}
          </span>
        </div>
        <div className="top-actions">
          <button
            className="top-quiet"
            disabled={busy}
            onClick={() => {
              setSvgInput(null);
              setModal("svg");
            }}
          >
            <Upload size={15} /> Import SVG
          </button>
          <button
            className="top-quiet"
            disabled={busy}
            onClick={() => imageFileRef.current?.click()}
          >
            <Upload size={15} /> Import image
          </button>
          <button className="top-quiet" onClick={saveProject}>
            <Save size={15} /> Save project
          </button>
          <button
            className="top-quiet"
            disabled={busy}
            onClick={() => {
              setPendingSettings(null);
              setModal("settings");
            }}
          >
            <Settings2 size={15} /> Settings
          </button>
          <span className="header-divider" />
          <button
            className={`connection-pill ${state.connected ? "connected" : ""}`}
            onClick={() =>
              state.connected ? setRightTab("machine") : setModal("connect")
            }
          >
            <span className="status-dot" />
            {state.connected
              ? state.simulated
                ? "Simulator"
                : machine.name
              : "Not connected"}
            <ChevronDown size={13} />
          </button>
          <IconButton
            label="Help and shortcuts"
            onClick={() => setModal("help")}
          >
            <CircleHelp size={19} />
          </IconButton>
        </div>
      </header>
      <div className="editor-body">
        <aside className="left-panel" inert={busy}>
          <div className="section-heading">
            <span>LAYERS</span>
            <span className="count">{layers.length}</span>
            <IconButton
              label="New empty project"
              onClick={() => {
                commit([]);
                setSelectedId(null);
                setProjectName("Untitled");
              }}
            >
              <FilePlus2 size={16} />
            </IconButton>
          </div>
          <LayerList
            shapes={shapes}
            layers={layers}
            onEditLayer={(id) => {
              setActiveLayerId(id);
              setRightTab("layers");
            }}
            guides={activeGuides}
            selectedIds={selectedIds}
            onSelect={selectLayer}
            onChange={update}
            onReorder={reorder}
          />
          <div className="left-section">
            <div className="section-heading">ADD GEOMETRY</div>
            <button
              className={`guide-tool-button ${tool === "guide" ? "active" : ""}`}
              onClick={() => {
                setTool("guide");
                setSelectedId(null);
              }}
            >
              <Ruler />
              <span>Ruler / guide</span>
            </button>
            <div className="shape-grid">
              <button onClick={() => addShape("rectangle")}>
                <Square />
                <span>Rectangle</span>
              </button>
              <button onClick={() => addShape("ellipse")}>
                <Circle />
                <span>Ellipse</span>
              </button>
              <button onClick={() => addShape("spiral")}>
                <Route />
                <span>Spiral</span>
              </button>
              <button onClick={() => addShape("gear")}>
                <Cog />
                <span>Gear</span>
              </button>
            </div>
          </div>
          <div className="generator-card">
            <span className="tiny-label">
              <Braces size={14} /> PROCEDURAL LAB
            </span>
            <h3>
              A little code.
              <br />
              Infinite possibilities.
            </h3>
            <p>Turn JavaScript into geometry.</p>
            <button
              onClick={() => {
                setEditingGroup(null);
                setModal("code");
              }}
            >
              Open code editor <MoveUpRight size={16} />
            </button>
          </div>
          <div className="left-footer">
            <span className="version-mark">N·G</span>
            <span>
              Geometry to motion.<small>WORKSPACE / 01</small>
            </span>
          </div>
        </aside>
        <main className="main-panel">
          <div className="canvas-toolbar">
            <div className="tool-group">
              {(
                [
                  { id: "select", icon: MousePointer2, label: "Select (V)" },
                  { id: "pan", icon: Hand, label: "Pan (H)" },
                  {
                    id: "rectangle",
                    icon: Square,
                    label: "Draw rectangle (R)",
                  },
                  { id: "ellipse", icon: Circle, label: "Draw ellipse (E)" },
                  { id: "line", icon: Minus, label: "Draw line (L)" },
                  {
                    id: "guide",
                    icon: Ruler,
                    label: "Ruler / placement guide",
                  },
                ] as const
              ).map((t) => (
                <IconButton
                  key={t.id}
                  label={t.label}
                  active={tool === t.id}
                  onClick={() => setTool(t.id)}
                >
                  <t.icon size={18} />
                </IconButton>
              ))}
              <span className="toolbar-divider" />
              <IconButton
                label="Select machine target"
                active={tool === "target"}
                onClick={() => {
                  setTool("target");
                  setRightTab("machine");
                }}
              >
                <Crosshair size={18} />
              </IconButton>
              <IconButton
                disabled={busy}
                label="Procedural JavaScript"
                onClick={() => {
                  setEditingGroup(null);
                  setModal("code");
                }}
              >
                <Code2 size={19} />
              </IconButton>
            </div>
            <div className="tool-group">
              <IconButton
                label="Undo"
                disabled={!history.current.length}
                onClick={undo}
              >
                <Undo2 size={17} />
              </IconButton>
              <IconButton
                label="Redo"
                disabled={!future.current.length}
                onClick={redo}
              >
                <Redo2 size={17} />
              </IconButton>
              <span className="toolbar-divider" />
              <IconButton
                label="Toggle travel paths"
                active={showTravel}
                onClick={() => setShowTravel(!showTravel)}
              >
                <Route size={17} />
              </IconButton>
              <IconButton
                label="Toggle grid"
                active={showGrid}
                onClick={() => setShowGrid(!showGrid)}
              >
                <Grid2X2 size={17} />
              </IconButton>
              <IconButton
                label="Fit working area"
                onClick={() => setFitKey((k) => k + 1)}
              >
                <Maximize size={17} />
              </IconButton>
            </div>
          </div>
          <div className="canvas-container">
            <WorkspaceCanvas
              layers={layers}
              shapes={allShapes}
              selectedId={selectedId}
              selectedIds={selectedIds}
              onSelection={(ids) => {
                setSelectedIds(ids);
                setRightTab("object");
              }}
              onChangeMany={updateMany}
              machine={machine}
              tool={busy ? "pan" : tool}
              onSelect={setSelectedId}
              onChange={update}
              onCreate={drawShape}
              onTarget={(p) => {
                setTarget(p);
                setRightTab("machine");
              }}
              onCursor={setCursor}
              onRenderer={setRenderer}
              showGrid={showGrid}
              showTravel={showTravel}
              machinePosition={
                state.connected && state.workPositionKnown
                  ? state.position
                  : null
              }
              fitKey={fitKey}
            />
          </div>
          <div className="canvas-status">
            <span>
              <i
                className={renderer === "WebGPU" ? "gpu-dot" : "fallback-dot"}
              />
              {renderer}
            </span>
            <span>
              mm <b>/</b> 1:1 geometry
            </span>
            <span className="cursor-position">
              X <strong>{cursor ? cursor.x.toFixed(2) : "—"}</strong> Y{" "}
              <strong>{cursor ? cursor.y.toFixed(2) : "—"}</strong>
            </span>
            <span>
              {selection.length
                ? `${selection.length} selected`
                : "No selection"}
            </span>
          </div>
          <section className="job-panel">
            <div className="job-heading">
              <div>
                <span className="tiny-label">JOB CONTROL</span>
                <h3>
                  {busy
                    ? state.job.status === "homing-before"
                      ? "Homing before job"
                      : state.job.status === "homing-after"
                        ? "Homing after job"
                        : "Job in progress"
                    : state.job.status === "completed"
                      ? "Job complete"
                      : state.job.status === "stopped"
                        ? "Job stopped"
                        : "Ready when you are."}
                  {state.simulated && state.connected && (
                    <span className="sim-tag">SIMULATOR</span>
                  )}
                </h3>
              </div>
              <button
                className="text-button console-toggle"
                onClick={() => setConsoleOpen(!consoleOpen)}
              >
                <Terminal size={15} /> Console{" "}
                {consoleOpen ? (
                  <PanelBottomClose size={15} />
                ) : (
                  <PanelBottomOpen size={15} />
                )}
              </button>
            </div>
            {state.job.total > 0 && (
              <div className="job-progress">
                <div className="progress-track">
                  <span style={{ width: `${percentage}%` }} />
                </div>
                <div>
                  <span>
                    {state.job.acknowledged.toLocaleString()} /{" "}
                    {state.job.total.toLocaleString()} commands accepted
                  </span>
                  <strong>
                    {state.job.status.startsWith("homing")
                      ? "Homing"
                      : state.job.status === "finishing"
                        ? "Finishing motion"
                        : state.job.status === "completed"
                          ? "Completed"
                          : `${percentage}%`}
                  </strong>
                </div>
              </div>
            )}
            <div className="job-bottom">
              <div className="job-stat">
                <span>EST. DURATION</span>
                <strong>
                  {prepared.job ? time(prepared.job.estimatedSeconds) : "—"}
                </strong>
              </div>
              <div className="job-stat">
                <span>PATH LENGTH</span>
                <strong>
                  {prepared.job
                    ? (prepared.job.totalDistance / 1000).toFixed(2)
                    : "—"}{" "}
                  <small>m</small>
                </strong>
              </div>
              <div className="job-stat">
                <span>{busy ? "ELAPSED" : "OUTPUT"}</span>
                <strong>
                  {busy
                    ? time(state.job.elapsedSeconds)
                    : `${prepared.job?.previewShapes.length ?? 0} objects`}
                </strong>
              </div>
              <div className="job-actions">
                {busy ? (
                  <>
                    <button
                      className="button secondary"
                      disabled={state.job.status.startsWith("homing")}
                      onClick={() =>
                        act(() =>
                          state.job.status === "paused"
                            ? controller.resume()
                            : controller.pause(),
                        )
                      }
                    >
                      {state.job.status === "paused" ? (
                        <Play size={16} />
                      ) : (
                        <Pause size={16} />
                      )}{" "}
                      {state.job.status === "paused" ? "Resume" : "Pause"}
                    </button>
                    <button
                      className="button danger"
                      onClick={() => act(() => controller.stop())}
                    >
                      <StopIcon size={14} /> Stop job
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="button secondary"
                      disabled={!canMove || !prepared.job}
                      onClick={() =>
                        act(() =>
                          controller.startJob(
                            frameJob(effectiveShapes, machine).lines,
                            { autoHome: false },
                          ),
                        )
                      }
                    >
                      <Scan size={16} /> Frame
                    </button>
                    <button
                      className="button primary"
                      disabled={!shapes.some((s) => s.visible)}
                      onClick={() => {
                        setFixtureId(null);
                        setModal("job");
                      }}
                    >
                      <Play size={15} fill="currentColor" /> Prepare job{" "}
                      <ChevronRight size={15} />
                    </button>
                  </>
                )}
              </div>
            </div>
            {prepared.error && shapes.length > 0 && (
              <p className="inline-error">{prepared.error}</p>
            )}
          </section>
          {consoleOpen && (
            <section className="console-panel">
              <div className="console-logs" ref={logsRef}>
                {state.logs.length === 0 ? (
                  <span className="console-placeholder">
                    Connect a machine or simulator to see GRBL communication.
                  </span>
                ) : (
                  state.logs.map((l) => (
                    <div key={l.id} className={`log-${l.direction}`}>
                      <time>{l.time}</time>
                      <b>
                        {l.direction === "in"
                          ? "←"
                          : l.direction === "out"
                            ? "→"
                            : "·"}
                      </b>
                      <span>{l.text}</span>
                    </div>
                  ))
                )}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  act(() => controller.sendCommand(consoleInput));
                  setConsoleInput("");
                }}
              >
                <span>›</span>
                <input
                  aria-label="GRBL query"
                  placeholder="Read-only GRBL query: $$, $G, $I, $#"
                  value={consoleInput}
                  onChange={(e) => setConsoleInput(e.target.value)}
                  disabled={!state.connected || busy}
                />
                <button
                  disabled={!state.connected || busy || !consoleInput.trim()}
                >
                  Send
                </button>
              </form>
            </section>
          )}
        </main>
        <aside className="right-panel">
          <div className="inspector-tabs">
            <button
              className={rightTab === "layers" ? "active" : ""}
              onClick={() => setRightTab("layers")}
            >
              Layers
            </button>
            <button
              className={rightTab === "object" ? "active" : ""}
              onClick={() => setRightTab("object")}
            >
              <Settings2 size={15} /> Inspector
            </button>
            <button
              className={rightTab === "machine" ? "active" : ""}
              onClick={() => setRightTab("machine")}
            >
              <Cpu size={15} /> Machine
            </button>
          </div>
          <div className="inspector-content" inert={busy}>
            {rightTab === "object" && selection.length > 0 && (
              <SelectionTools
                selection={selection}
                guides={activeGuides}
                layers={layers}
                activeId={activeLayer.id}
                onChange={updateMany}
                onLayer={(id) => {
                  updateMany(
                    selection
                      .filter((s) => s.kind !== "guide")
                      .map((s) => ({ ...s, layerId: id })),
                  );
                  setActiveLayerId(id);
                }}
                onEditLayer={(id) => {
                  setActiveLayerId(id);
                  setRightTab("layers");
                }}
                onTrace={(s) => {
                  setFixtureId(s.id);
                  setDryRun(false);
                  setModal("job");
                }}
                onError={report}
              />
            )}
            {rightTab === "layers" ? (
              <LayerEditor
                imageCount={
                  shapes.filter(
                    (s) => s.kind === "image" && s.layerId === activeLayer.id,
                  ).length
                }
                onAdjustImages={() => openImageAdjustments(activeLayer.id)}
                layers={layers}
                activeId={activeLayer.id}
                onActive={setActiveLayerId}
                onChange={(next) => commit(shapes, guides, next)}
                onError={report}
              />
            ) : rightTab === "object" ? (
              selection.length > 1 ? (
                <MultiSelectionPanel
                  shapes={selection}
                  machine={machine}
                  onChange={updateMany}
                  onDelete={remove}
                  onDuplicate={duplicate}
                  onReorder={reorder}
                />
              ) : selected ? (
                <>
                  <div className="selected-title">
                    <span className="object-type-icon">
                      {(() => {
                        const I = iconFor(selected.kind);
                        return <I size={22} />;
                      })()}
                    </span>
                    <div>
                      <input
                        aria-label="Object name"
                        value={selected.name}
                        onChange={(e) => patch({ name: e.target.value })}
                      />
                      <span>{selected.kind} path</span>
                    </div>
                  </div>
                  <section className="inspector-section">
                    <h4>
                      Transform <span>mm</span>
                    </h4>
                    <div className="field-grid">
                      <NumberField
                        label="Position X"
                        value={selected.x}
                        onChange={(x) => patch({ x })}
                      />
                      <NumberField
                        label="Position Y"
                        value={selected.y}
                        onChange={(y) => patch({ y })}
                      />
                      <NumberField
                        label="Width"
                        value={Math.abs((bounds?.width ?? 0) * selected.scaleX)}
                        min={0.01}
                        onChange={(w) => {
                          if (bounds?.width)
                            patch({
                              scaleX: w / bounds.width,
                              ...(["gear", "spiral"].includes(selected.kind)
                                ? {
                                    scaleY:
                                      (selected.scaleY * (w / bounds.width)) /
                                      selected.scaleX,
                                  }
                                : {}),
                            });
                        }}
                      />
                      <NumberField
                        label="Height"
                        value={Math.abs(
                          (bounds?.height ?? 0) * selected.scaleY,
                        )}
                        min={0.01}
                        onChange={(h) => {
                          if (bounds?.height)
                            patch({
                              scaleY: h / bounds.height,
                              ...(["gear", "spiral"].includes(selected.kind)
                                ? {
                                    scaleX:
                                      (selected.scaleX * (h / bounds.height)) /
                                      selected.scaleY,
                                  }
                                : {}),
                            });
                        }}
                      />
                      <NumberField
                        label="Rotation"
                        value={selected.rotation}
                        unit="°"
                        onChange={(rotation) => patch({ rotation })}
                      />
                      <button
                        className="center-object"
                        onClick={() =>
                          patch({ x: machine.width / 2, y: machine.height / 2 })
                        }
                      >
                        <LocateFixed size={15} /> Center
                      </button>
                    </div>
                    <div className="object-actions">
                      <button onClick={duplicate}>
                        <Copy size={14} /> Duplicate
                      </button>
                      <button onClick={remove}>
                        <Trash2 size={14} /> Delete
                      </button>
                    </div>
                  </section>
                  {selected.kind === "image" && (
                    <button
                      className="button secondary edit-source"
                      onClick={() => openImageAdjustments(selected.layerId!)}
                    >
                      Adjust images in layer
                    </button>
                  )}
                  <ParameterPanel
                    shape={selected}
                    onChange={update}
                    onError={report}
                  />
                  {selected.source && (
                    <button
                      className="button secondary edit-source"
                      onClick={() => {
                        setCode(selected.source!);
                        setEditingGroup(selected.sourceGroup ?? selected.id);
                        setModal("code");
                      }}
                    >
                      <Code2 size={15} /> Edit generator
                    </button>
                  )}
                </>
              ) : (
                <div className="empty-inspector">
                  <MousePointer2 size={27} />
                  <h3>Make your mark.</h3>
                  <p>
                    Select an object to edit its geometry and engraving
                    settings.
                  </p>
                </div>
              )
            ) : (
              <>
                <section className="inspector-section machine-section">
                  <h4>
                    Machine profile{" "}
                    <IconButton
                      label="Edit machine profile"
                      disabled={state.connected || busy}
                      onClick={editMachine}
                    >
                      <Pencil size={14} />
                    </IconButton>
                  </h4>
                  <select
                    aria-label="Active machine"
                    value={machine.id}
                    disabled={state.connected || busy}
                    onChange={(e) => {
                      setProfileId(e.target.value);
                      setFitKey((k) => k + 1);
                    }}
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.width} × {p.height}
                      </option>
                    ))}
                  </select>
                  <div className="machine-details">
                    <span>
                      Controller <strong>GRBL compatible</strong>
                    </span>
                    <span>
                      Working area{" "}
                      <strong>
                        {machine.width} × {machine.height} mm
                      </strong>
                    </span>
                    <span>
                      Connection{" "}
                      <strong>
                        {state.connected
                          ? state.simulated
                            ? "Simulator"
                            : "USB serial"
                          : "USB serial"}
                      </strong>
                    </span>
                  </div>
                  <button
                    className="text-button"
                    disabled={state.connected}
                    onClick={() => {
                      setMachineDraft({
                        ...DEFAULT_MACHINE,
                        id: crypto.randomUUID(),
                        name: "New laser",
                      });
                      setModal("machine");
                    }}
                  >
                    <Plus size={14} /> Add machine
                  </button>
                </section>
                <section className="inspector-section">
                  <h4>
                    Position <span>WORK / mm</span>
                  </h4>
                  <div className="position-readout">
                    {(["x", "y", "z"] as const).map((a) => (
                      <div key={a}>
                        <span>{a.toUpperCase()}</span>
                        <strong>
                          {state.connected && state.workPositionKnown
                            ? state.position[a].toFixed(2)
                            : "—"}
                        </strong>
                      </div>
                    ))}
                  </div>
                  <div className="machine-two-buttons">
                    <button
                      className="button secondary"
                      disabled={!canHome}
                      onClick={() => act(() => controller.home())}
                    >
                      <Home size={15} /> Home
                    </button>
                    <button
                      className="button secondary"
                      disabled={!canMove}
                      onClick={() => act(() => controller.zero())}
                    >
                      <LocateFixed size={15} /> Zero XY
                    </button>
                  </div>
                  <p className="section-note">
                    Canvas coordinates use G54 work zero.
                  </p>
                  {state.connected && !busy && state.state !== "Idle" && (
                    <button
                      className="button danger stop-motion"
                      onClick={() => act(() => controller.stop())}
                    >
                      <StopIcon size={13} /> Stop motion
                    </button>
                  )}
                </section>
                <section className="inspector-section">
                  <h4>
                    Jog controls{" "}
                    <select
                      aria-label="Jog step"
                      value={jogStep}
                      onChange={(e) => setJogStep(Number(e.target.value))}
                    >
                      {[0.1, 1, 10, 50].map((n) => (
                        <option key={n} value={n}>
                          {n} mm
                        </option>
                      ))}
                    </select>
                  </h4>
                  <div className="jog-pad">
                    <button
                      className="jog-up"
                      aria-label="Jog Y positive"
                      disabled={!canMove}
                      onClick={() => act(() => controller.jog(0, jogStep))}
                    >
                      <ArrowUp size={20} />
                    </button>
                    <button
                      className="jog-left"
                      aria-label="Jog X negative"
                      disabled={!canMove}
                      onClick={() => act(() => controller.jog(-jogStep, 0))}
                    >
                      <ArrowLeft size={20} />
                    </button>
                    <div className="jog-center">
                      <Crosshair size={20} />
                    </div>
                    <button
                      className="jog-right"
                      aria-label="Jog X positive"
                      disabled={!canMove}
                      onClick={() => act(() => controller.jog(jogStep, 0))}
                    >
                      <ArrowRight size={20} />
                    </button>
                    <button
                      className="jog-down"
                      aria-label="Jog Y negative"
                      disabled={!canMove}
                      onClick={() => act(() => controller.jog(0, -jogStep))}
                    >
                      <ArrowDown size={20} />
                    </button>
                  </div>
                  <button
                    className={`target-button ${tool === "target" ? "active" : ""}`}
                    onClick={() =>
                      setTool(tool === "target" ? "select" : "target")
                    }
                  >
                    <Crosshair size={15} /> Pick point on canvas
                  </button>
                  {target && (
                    <div className="target-destination">
                      <span>
                        X {target.x.toFixed(2)} · Y {target.y.toFixed(2)}
                      </span>
                      <button
                        className="button secondary"
                        disabled={!canMove}
                        onClick={() =>
                          act(() => controller.goTo(target.x, target.y))
                        }
                      >
                        <MoveUpRight size={14} /> Move here
                      </button>
                    </div>
                  )}
                </section>
                {state.connected && (
                  <section className="inspector-section firmware-info">
                    <h4>
                      Controller status <span>{state.state}</span>
                    </h4>
                    <p>{state.firmware || "GRBL"}</p>
                    <span>
                      Laser mode ($32):{" "}
                      <b>
                        {state.laserMode === null
                          ? "Reading…"
                          : state.laserMode
                            ? "Enabled"
                            : "Disabled"}
                      </b>
                    </span>
                    <span>
                      Max spindle ($30):{" "}
                      <b>{state.firmwareMaxPower ?? "Reading…"}</b>
                    </span>
                    {/alarm/i.test(state.state) && (
                      <button
                        className="button secondary"
                        onClick={() => act(() => controller.unlock())}
                      >
                        Unlock alarm ($X)
                      </button>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
          <div className="connection-card">
            <div className="connection-card-title">
              <span
                className={`status-dot ${state.connected ? "green" : ""}`}
              />
              <strong>
                {state.connected
                  ? state.simulated
                    ? "Simulator connected"
                    : machine.name
                  : "Bring your geometry to life."}
              </strong>
            </div>
            <p>
              {state.connected
                ? `${state.state} · ${state.simulated ? "Virtual GRBL controller" : state.firmware || "GRBL controller"}`
                : "Connect your laser to frame and run a job."}
            </p>
            <button
              className={`button ${state.connected ? "secondary" : "dark"}`}
              disabled={state.connecting || busy}
              onClick={() =>
                state.connected
                  ? act(() => controller.disconnect())
                  : setModal("connect")
              }
            >
              <Cable size={15} />
              {state.connecting
                ? "Connecting…"
                : state.connected
                  ? "Disconnect"
                  : "Connect laser"}
              {!state.connected && <ArrowRight size={15} />}
            </button>
          </div>
        </aside>
      </div>
      {(notice || (state.error && state.error !== dismissedError)) && (
        <div className="toast" role="status">
          <span>{notice || state.error}</span>
          <button
            aria-label="Dismiss message"
            onClick={() => {
              setNotice(null);
              setDismissedError(state.error);
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}
      <input
        type="file"
        ref={fileRef}
        className="hidden"
        accept=".svg,.ngrave,.json,.png,.jpg,.jpeg,.webp,.bmp,.gif"
        onChange={(e) => {
          if (e.target.files?.[0]) void importFile(e.target.files[0]);
          e.target.value = "";
        }}
      />
      <input
        type="file"
        hidden
        ref={imageFileRef}
        accept=".png,.jpg,.jpeg,.webp,.bmp,.gif"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importFile(file);
        }}
      />
      {modal === "image" && imageLayer && (
        <Modal
          title="Image adjustments"
          subtitle={`${imageLayer.name} · layer-wide processing`}
          wide
          onClose={() => setModal(null)}
        >
          <ImageAdjustments
            layer={imageLayer}
            images={shapes.filter(
              (s) => s.kind === "image" && s.layerId === imageLayer.id,
            )}
            selectedIds={selectedIds}
            onClose={() => setModal(null)}
            onApply={(image) => {
              if (
                commit(
                  shapes,
                  guides,
                  layers.map((l) =>
                    l.id === imageLayer.id ? { ...l, image } : l,
                  ),
                )
              )
                setModal(null);
            }}
          />
        </Modal>
      )}
      {draggingFile && (
        <div className="file-drag-overlay">
          <Upload size={45} strokeWidth={1.3} />
          <strong>
            {busy ? "A job is in progress" : "Drop your SVG here"}
          </strong>
          <span>
            {busy
              ? "Import artwork after the job finishes."
              : "Preview and place the artwork before adding it."}
          </span>
        </div>
      )}
      {modal === "settings" && (
        <Modal
          title="Workspace settings"
          subtitle="Transfer machines, fixture guides, operation layers and display preferences."
          onClose={() => setModal(null)}
        >
          <div className="modal-content settings-transfer">
            <p>
              {profiles.length} machines · {guides.length} fixture guides ·{" "}
              {layers.length} layers
            </p>
            <button
              className="button secondary"
              onClick={() =>
                downloadFile(
                  "ngrave-settings.json",
                  JSON.stringify(
                    {
                      type: "ngrave-settings",
                      version: 1,
                      machines: profiles,
                      guides,
                      layers,
                      activeMachineId: machine.id,
                      activeLayerId: activeLayer.id,
                      preferences: { showGrid, showTravel },
                    },
                    null,
                    2,
                  ),
                  "application/json",
                )
              }
            >
              Export settings
            </button>
            <button
              className="button secondary"
              disabled={state.connected || busy}
              onClick={() => settingsFileRef.current?.click()}
            >
              Import settings
            </button>
            <input
              ref={settingsFileRef}
              type="file"
              accept=".json"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const token = ++importRequest.current;
                setPendingSettings(null);
                try {
                  if (file.size > 10000000)
                    throw new Error("Settings file exceeds 10 MB.");
                  const loaded = validateSettings(
                    JSON.parse(await file.text()),
                  );
                  if (
                    token === importRequest.current &&
                    !controller.getSnapshot().connected
                  )
                    setPendingSettings(loaded);
                } catch (error) {
                  report(error);
                }
              }}
            />
            <p className="section-note">
              Settings imports replace the saved machines, guides and layers.
              Artwork stays in this project; unmatched layers are retained to
              preserve its job settings. Project exports include artwork and
              layers. Disconnect the machine before importing settings.
            </p>
            {pendingSettings && (
              <div className="settings-review">
                <h3>Ready to import</h3>
                <p>
                  {pendingSettings.machines.length} machines ·{" "}
                  {pendingSettings.guides.length} guides ·{" "}
                  {pendingSettings.layers.length} layers
                </p>
                <button
                  className="button primary"
                  disabled={state.connected || busy}
                  onClick={() => {
                    try {
                      if (controller.getSnapshot().connected)
                        throw new Error(
                          "Disconnect before importing settings.",
                        );
                      const nextLayers = [...pendingSettings.layers];
                      const remap = new Map<string, string>();
                      for (const l of layers.filter((l) =>
                        shapes.some((s) => s.layerId === l.id),
                      )) {
                        const existing = nextLayers.find((n) => n.id === l.id);
                        if (
                          existing &&
                          JSON.stringify(existing) === JSON.stringify(l)
                        )
                          continue;
                        const retained = {
                          ...l,
                          id: existing ? crypto.randomUUID() : l.id,
                        };
                        nextLayers.push(retained);
                        remap.set(l.id, retained.id);
                      }
                      validateLayers(nextLayers);
                      if (
                        !commit(
                          shapes.map((s) => ({
                            ...s,
                            layerId: remap.get(s.layerId ?? "") ?? s.layerId,
                          })),
                          pendingSettings.guides,
                          nextLayers,
                        )
                      )
                        return;
                      setProfiles(pendingSettings.machines);
                      setProfileId(pendingSettings.activeMachineId);
                      setActiveLayerId(pendingSettings.activeLayerId);
                      setShowGrid(pendingSettings.preferences.showGrid);
                      setShowTravel(pendingSettings.preferences.showTravel);
                      setSelectedIds([]);
                      setFixtureId(null);
                      history.current = [];
                      future.current = [];
                      setPendingSettings(null);
                      setModal(null);
                      setNotice("Workspace settings imported.");
                    } catch (e) {
                      report(e);
                    }
                  }}
                >
                  Apply imported settings
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}
      {modal === "svg" && (
        <Modal
          title="Import SVG"
          subtitle="Bring a vector design into your workspace."
          onClose={() => setModal(null)}
          wide
        >
          <SvgImportPanel
            layerName={activeLayer.name}
            initial={svgInput}
            machine={machine}
            onClose={() => setModal(null)}
            onOpenProject={() => fileRef.current?.click()}
            onImport={(imported) => {
              if (!commit([...shapes, ...imported])) return;
              setSelectedId(imported[0]?.id ?? null);
              setRightTab("object");
              setTool("select");
              setModal(null);
              setFitKey((key) => key + 1);
              setNotice(
                `Imported ${imported.length} editable ${imported.length === 1 ? "object" : "objects"}.`,
              );
            }}
          />
        </Modal>
      )}
      {modal === "connect" && (
        <Modal
          title="Connect your laser"
          subtitle="Choose a machine and open a connection."
          onClose={() => setModal(null)}
        >
          <div className="modal-content">
            <label className="full-label">
              MACHINE
              <select
                aria-label="Connection machine"
                value={machine.id}
                onChange={(e) => setProfileId(e.target.value)}
                disabled={state.connecting}
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.width} × {p.height} mm
                  </option>
                ))}
              </select>
            </label>
            <button
              className="connect-option"
              disabled={state.connecting}
              onClick={() => void connect(false)}
            >
              <span className="connect-option-icon">
                <Usb size={25} />
              </span>
              <div>
                <strong>Connect with USB</strong>
                <p>Select your engraver’s serial port.</p>
                <small>
                  {machine.baudRate.toLocaleString()} baud · GRBL compatible
                </small>
              </div>
              <ArrowRight size={18} />
            </button>
            <div className="or-divider">
              <span>OR EXPLORE FIRST</span>
            </div>
            <button
              className="connect-option simulator-option"
              disabled={state.connecting}
              onClick={() => void connect(true)}
            >
              <span className="connect-option-icon">
                <Cpu size={25} />
              </span>
              <div>
                <strong>Start simulator</strong>
                <p>Try motion, jobs, and live progress.</p>
                <small>No hardware required</small>
              </div>
              <ArrowRight size={18} />
            </button>
            <p className="section-note">
              USB connection requires Chrome or Edge on localhost or HTTPS.
              Close other software using the serial port.
            </p>
          </div>
        </Modal>
      )}
      {modal === "machine" && (
        <Modal
          title="Machine setup"
          subtitle="Define the workspace for your engraver."
          onClose={() => setModal(null)}
        >
          <div className="modal-content">
            <label className="full-label">
              MACHINE NAME
              <input
                aria-label="Machine name"
                value={machineDraft.name}
                onChange={(e) =>
                  setMachineDraft({ ...machineDraft, name: e.target.value })
                }
              />
            </label>
            <div className="machine-bed-diagram">
              <div>
                <span>
                  {machineDraft.width} × {machineDraft.height}
                  <small>WORKING AREA / mm</small>
                </span>
                <i />
              </div>
            </div>
            <div className="field-grid">
              <NumberField
                label="Working width"
                value={machineDraft.width}
                min={1}
                max={5000}
                unit="mm"
                onChange={(width) =>
                  setMachineDraft({ ...machineDraft, width })
                }
              />
              <NumberField
                label="Working height"
                value={machineDraft.height}
                min={1}
                max={5000}
                unit="mm"
                onChange={(height) =>
                  setMachineDraft({ ...machineDraft, height })
                }
              />
              <NumberField
                label="Maximum S ($30)"
                value={machineDraft.maxPower}
                min={1}
                onChange={(maxPower) =>
                  setMachineDraft({ ...machineDraft, maxPower })
                }
              />
              <NumberField
                label="Jog speed"
                value={machineDraft.jogSpeed}
                min={1}
                unit="mm/min"
                onChange={(jogSpeed) =>
                  setMachineDraft({ ...machineDraft, jogSpeed })
                }
              />
            </div>
            <label className="dry-run">
              <input
                aria-label="Auto-home before and after jobs"
                type="checkbox"
                checked={machineDraft.autoHome !== false}
                onChange={(e) =>
                  setMachineDraft({
                    ...machineDraft,
                    autoHome: e.target.checked,
                  })
                }
              />
              <div>
                <strong>Auto-home before and after jobs</strong>
                <span>
                  Requires configured homing switches and GRBL $22=1. Keeps the
                  existing G54 work offset. Frame and manual moves do not
                  auto-home.
                </span>
              </div>
            </label>
            <label className="full-label">
              BAUD RATE
              <select
                aria-label="Baud rate"
                value={machineDraft.baudRate}
                onChange={(e) =>
                  setMachineDraft({
                    ...machineDraft,
                    baudRate: Number(e.target.value),
                  })
                }
              >
                {[115200, 230400, 57600, 38400, 9600].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <p className="section-note">
              Origin is the lower-left corner of the work area. Set G54 work
              zero at this corner. Maximum S must match your controller’s $30
              setting.
            </p>
          </div>
          <footer className="modal-footer">
            <button className="button secondary" onClick={() => setModal(null)}>
              Cancel
            </button>
            <button className="button primary" onClick={saveMachine}>
              <Check size={16} /> Save machine
            </button>
          </footer>
        </Modal>
      )}
      {modal === "code" && (
        <Modal
          title="Procedural lab"
          subtitle="Write JavaScript. Make geometry. All coordinates are in millimeters."
          onClose={() => setModal(null)}
          wide
        >
          <div className="code-layout">
            <div className="code-main">
              <div className="code-toolbar">
                <span>
                  <span className="js-badge">JS</span> generator.js
                </span>
                <select
                  aria-label="Code example"
                  value={exampleId}
                  onChange={(e) => {
                    setExampleId(e.target.value);
                    setCode(
                      examples.find((x) => x.id === e.target.value)?.code ?? "",
                    );
                    setCodeError("");
                  }}
                >
                  {examples.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                spellCheck={false}
                aria-label="Procedural JavaScript code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Tab") {
                    e.preventDefault();
                    const start = e.currentTarget.selectionStart,
                      end = e.currentTarget.selectionEnd;
                    setCode(code.slice(0, start) + "  " + code.slice(end));
                    const input = e.currentTarget;
                    requestAnimationFrame(() => {
                      input.selectionStart = input.selectionEnd = start + 2;
                    });
                  }
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void runCode();
                  }
                }}
              />
              {codeError && (
                <div className="code-error" role="alert">
                  {codeError}
                </div>
              )}
            </div>
            <aside className="code-reference">
              <span className="tiny-label">SHAPE API</span>
              <h3>
                Your next idea,
                <br />
                in a few lines.
              </h3>
              <code>rect(x, y, w, h)</code>
              <p>Position is the bottom-left corner.</p>
              <code>circle(cx, cy, radius)</code>
              <p>A circle at a point.</p>
              <code>path(points, options)</code>
              <p>
                Points as [x, y] pairs.
                <br />
                Use closed: true for a loop.
              </p>
              <code>spiral(options)</code>
              <code>gear(options)</code>
              <p>Explore the examples above.</p>
              <div className="code-note">
                Runs in an isolated worker.
                <br />
                {editingGroup
                  ? "Update replaces objects from this generator."
                  : "Generate adds new objects to your workspace."}
              </div>
            </aside>
          </div>
          <footer className="modal-footer">
            <span className="section-note">⌘ / Ctrl + Enter to generate</span>
            <button
              className="button primary"
              disabled={generating || !code.trim()}
              onClick={() => void runCode()}
            >
              <Play size={15} />
              {generating
                ? "Generating…"
                : editingGroup
                  ? "Update geometry"
                  : "Generate geometry"}
            </button>
          </footer>
        </Modal>
      )}
      {modal === "job" && (
        <Modal
          title={
            fixture ? `Trace fixture · ${fixture.name}` : "Prepare your job"
          }
          subtitle={`${projectName} · ${machine.name}`}
          onClose={() => setModal(null)}
          wide
        >
          <div className="job-review">
            <div className="job-review-summary">
              <span className="tiny-label">JOB SUMMARY</span>
              {prepared.pending && (
                <p className="section-note" role="status">
                  Preparing image pixels and machine paths…
                </p>
              )}
              <h3>Geometry, ready for motion.</h3>
              <div className="review-stats">
                <span>
                  Working area
                  <strong>
                    {machine.width} × {machine.height} mm
                  </strong>
                </span>
                <span>
                  Enabled layers
                  <strong>
                    {fixture
                      ? 1
                      : layers.filter(
                          (l) =>
                            l.enabled &&
                            shapes.some((s) => s.visible && s.layerId === l.id),
                        ).length}
                  </strong>
                </span>
                <span>
                  Estimated duration
                  <strong>
                    {prepared.job ? time(prepared.job.estimatedSeconds) : "—"}
                  </strong>
                </span>
                <span>
                  Commands
                  <strong>
                    {prepared.job?.lines.length.toLocaleString() ?? "—"}
                  </strong>
                </span>
                <span>
                  Connection
                  <strong>
                    {state.connected
                      ? state.simulated
                        ? "Simulator"
                        : "USB serial"
                      : "Not connected"}
                  </strong>
                </span>
              </div>
              {fixture && (
                <div className="fixture-settings">
                  <h4>Fixture engraving</h4>
                  <NumberField
                    label="Fixture speed"
                    value={fixtureSettings.speed}
                    min={1}
                    max={60000}
                    unit="mm/min"
                    onChange={(speed) =>
                      setFixtureSettings((v) => ({ ...v, speed }))
                    }
                  />
                  <NumberField
                    label="Fixture power"
                    value={fixtureSettings.power}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(power) =>
                      setFixtureSettings((v) => ({ ...v, power }))
                    }
                  />
                  <NumberField
                    label="Fixture passes"
                    value={fixtureSettings.passes}
                    min={1}
                    max={100}
                    onChange={(passes) =>
                      setFixtureSettings((v) => ({
                        ...v,
                        passes: Math.round(passes),
                      }))
                    }
                  />
                  <p className="section-note">
                    Engraves only this fixture boundary. The guide stays saved
                    for future jobs.
                  </p>
                </div>
              )}
              {!fixture && (
                <div className="job-layer-summary">
                  {[...layers]
                    .sort((a, b) => a.order - b.order)
                    .filter(
                      (l) =>
                        l.enabled &&
                        shapes.some((s) => s.visible && s.layerId === l.id),
                    )
                    .map((l) => (
                      <p key={l.id}>
                        <i style={{ background: l.color }} />
                        <b>
                          {l.order} · {l.name}
                        </b>
                        <small>
                          {l.mode} · {l.speed} mm/min · {l.power}% · {l.passes}{" "}
                          pass{l.passes === 1 ? "" : "es"}
                        </small>
                      </p>
                    ))}
                </div>
              )}
              <p className="section-note">
                {machine.autoHome !== false
                  ? "Auto-home enabled: home before engraving and after successful completion. Homing motion is controlled by firmware and is not drawn here. The first preview travel starts at work zero; actual post-home position may differ."
                  : "Auto-home disabled for this machine."}
              </p>
              <label className="dry-run">
                <input
                  type="checkbox"
                  checked={dryRun}
                  onChange={(e) => setDryRun(e.target.checked)}
                />
                <div>
                  <strong>Dry run</strong>
                  <span>Follow all paths with the laser off.</span>
                </div>
              </label>
              <p className="section-note">
                Uses G54 work coordinates. Set work zero at the lower-left of
                your material area. Duration is a path estimate; acceleration
                adds time.
              </p>
              {prepared.job && prepared.job.clippedCount > 0 && (
                <p className="clipping-note">
                  {prepared.job.clippedCount} layer
                  {prepared.job.clippedCount === 1 ? "" : "s"} clipped to the
                  working area. Only the paths shown will be engraved.
                </p>
              )}
              {prepared.error && (
                <p className="inline-error">{prepared.error}</p>
              )}
            </div>
            <JobPreview
              job={prepared.job}
              machine={machine}
              guides={activeGuides}
              onExport={exportGcode}
            />
          </div>
          <footer className="modal-footer">
            <span className="section-note">
              {state.simulated && state.connected
                ? "Simulator — no laser will fire."
                : dryRun
                  ? "Laser off for the entire job."
                  : fixture
                    ? "Laser traces the selected fixture."
                    : "Laser uses each layer’s power, speed and mode."}
            </span>
            <button
              className="button secondary"
              disabled={!prepared.job}
              title={
                machine.autoHome !== false
                  ? "Save a .nc G-code file to run from an SD card or another sender. It homes ($H) before and after the job; set G54 work zero once beforehand."
                  : "Save a .nc G-code file to run from an SD card or another sender. Auto-home is off for this machine, so home and set work zero before running."
              }
              onClick={exportGcode}
            >
              <Download size={15} /> Export G-code
            </button>
            {state.connected ? (
              <button
                className="button primary"
                disabled={
                  !prepared.job ||
                  busy ||
                  (state.state !== "Idle" &&
                    !(machine.autoHome !== false && state.state === "Alarm"))
                }
                onClick={() => {
                  if (prepared.job)
                    act(async () => {
                      const task = controller.startJob(prepared.job!.lines);
                      setModal(null);
                      await task;
                    });
                }}
              >
                <Play size={15} />{" "}
                {state.simulated
                  ? "Start simulation"
                  : dryRun
                    ? "Start dry run"
                    : fixture
                      ? "Engrave fixture"
                      : "Start engraving"}
              </button>
            ) : (
              <button
                className="button primary"
                onClick={() => setModal("connect")}
              >
                <Usb size={16} /> Connect to start
              </button>
            )}
          </footer>
        </Modal>
      )}
      {modal === "help" && (
        <Modal
          title="Welcome to N·GRAVE"
          subtitle="A workspace for geometry and laser motion."
          onClose={() => setModal(null)}
        >
          <div className="modal-content help-content">
            <h3>From an idea to a path</h3>
            <p>
              Draw on the canvas, import an SVG, or open the procedural lab.
              Select an object to edit its dimensions and engraving settings.
            </p>
            <h3>Your first machine</h3>
            <p>
              Open Machine → edit the profile for your working area. Connect by
              USB, set G54 zero at the lower-left corner, then Frame or prepare
              a dry run. The simulator lets you explore the complete workflow
              first.
            </p>
            <h3>Keyboard & canvas</h3>
            <div className="shortcut-list">
              {[
                ["V / H", "Select / pan"],
                ["R / E / L", "Rectangle / ellipse / line"],
                ["Scroll", "Zoom around pointer"],
                ["Space + drag", "Pan workspace"],
                ["⌘ / Ctrl + Z", "Undo"],
                ["⌘ / Ctrl + D", "Duplicate"],
                ["Delete", "Remove selected object"],
                ["⌘ / Ctrl + S", "Export project"],
              ].map(([k, v]) => (
                <div key={k}>
                  <span>{v}</span>
                  <kbd>{k}</kbd>
                </div>
              ))}
            </div>
            <p className="section-note">
              SVG import supports vector outlines. Image processing and filled
              engraving are planned for a later milestone.
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
