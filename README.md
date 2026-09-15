# N·GRAVE

A local-first geometry editor and laser sender for the GRBL 1.1 protocol, including Grbl_ESP32 1.3. The first milestone covers vector design, procedural JavaScript, machine profiles, USB connection, and live job control. The initial machine profile is **300 × 200 mm**.

## Run

```sh
npm install
npm run dev
```

Open the printed localhost URL in desktop Chrome or Edge for USB Web Serial support. The editor prefers WebGPU; its status bar shows the active renderer and falls back to Canvas2D when WebGPU is unavailable. No backend, account, or cloud storage is required. Fonts have system fallbacks.

```sh
npm test
npm run build
npm run preview
```

## First session

1. Open **Machine**, edit your profile, and enter the working area, baud rate, jog speed, and maximum S value matching your controller's `$30` setting.
2. Choose **Connect laser → Start simulator** to exercise the complete workflow without hardware, or **Connect with USB** to select your serial port. Close LaserGRBL/UGS or any other program holding the port first.
3. For hardware, use homing if supported, then jog to the lower-left of the intended work area and **Zero XY**. The canvas uses millimeter G54 work coordinates, with X right and Y up. Homing and work zero are separate operations.
4. Draw, import an SVG, or generate geometry. Select objects to change geometry and assign an operation layer. Use Layers to set speed, power, passes and engraving mode.
5. **Frame** traces the design bounds with the laser off. **Prepare job** shows the clipped machine path, laser-off travels, G-code, and a dry-run option. Start, pause, resume, or stop the job from the job panel.

Hardware engraving requires a verified GRBL-compatible connection, `$32=1`, a `$30` value matching the profile, and known work coordinates. This app reads firmware settings; it does not automatically rewrite them. Configure laser mode using your existing setup tool before connecting if needed.

The working-area check is a check against the configured G54 rectangle. Accurate work zero, physical travel limits, and the machine's configuration remain essential. Stop sends GRBL soft reset and requires the controller to reinitialize; it is not a hardware emergency stop.

## Included

- Multiple saved machine profiles; USB connection/disconnection; GRBL status and console.
- Homing, zero XY, relative jogging, and moving to a selected canvas point.
- WebGPU paths, grid, rulers, selection and corner resizing; cursor-centered zoom and pan.
- Rectangles, ellipses, lines, spirals, and decorative gear outlines.
- Position, width/height, rotation, visibility, duplicate/delete, undo/redo.
- Persistent colored layers with execution order, speed, power and passes; line trace, hatch fill and moving dot work.
- Sandboxed JavaScript with editable examples, execution timeout and output limits.
- SVG upload, paste and drop with bed preview, placement, resizing, and editable outlines.
- Locally saved drafts, `.ngrave` JSON import/export, and `.gcode` download.
- Simulator using the same controller/acknowledgement path as USB.

Gear presets are decorative radial tooth profiles, not engineering-grade involute gears. Raster/image processing is intentionally outside this milestone.

## SVG import

Choose **Import SVG** to upload a file or paste SVG markup, or drop an `.svg` file onto the app. The preview starts at the document's original physical size, centered on your machine bed. Adjust width/height or uniform scale, rotation, and the artwork's lower-left X/Y position. **Original size**, **Center on bed**, and **Fit to bed** provide quick placement; artwork outside the working area can be imported with a warning and is clipped when preparing a job.

Choose **One object** to move and resize the whole design together, or **Separate** for independently editable SVG elements. Imported shapes join the active operation layer; reassign them in the inspector. Notes about unsupported content are informational and require no acknowledgement toggle. Importing adds geometry; job preparation and submission remain separate actions.

Supported geometry includes paths, rectangles (including rounded corners), circles, ellipses, lines, polygons, and polylines. Physical units, `viewBox`, nested SVG transforms, local `<use>` references and symbols, and common tag/class/ID styles are respected. Curves use bounded flattening; separate path moves remain separate laser-off travels. Unitless and `px` dimensions use 96 pixels per inch.

The imported geometry contains vector outlines and stroke centerlines; stroke widths are not expanded. Assign closed geometry to a Line fill or Dot work layer to fill it. SVG paint styles do not choose engraving mode automatically. Dashed strokes become continuous paths with a warning. Visible text, raster images, clipping/masks, filters, markers, and unsupported CSS transforms are skipped with warnings while supported geometry remains available. Convert those features to plain paths before importing when they are needed. Advanced CSS rules, percentage lengths, invalid files, and excessive complexity are rejected; files are limited to 2 MB. SVG source stays detached from the page and external resources are not loaded.

## Selection and layers

Use **Select** to drag an empty-area box around shapes. **Shift-click** (or Cmd/Ctrl-click) adds or removes individual shapes, on the canvas or in the layer list. Cmd/Ctrl+A selects unlocked, enabled artwork. A selection can move, uniformly resize using corner handles or a percentage, rotate, duplicate, delete, or be assigned to an operation layer as one undoable edit. The arrows above the object list reorder objects within their layers.

- **Hide** makes a layer semi-transparent on the canvas; it still engraves.
- **Disable** removes a layer from the canvas and the job.
- **Lock** prevents canvas movement and box selection. You can still select it in the layer list and edit its numeric values explicitly.

### Operation layers and fill modes

Open **Layers** to add layers, choose a name and color, set numerical **Run order**, and edit speed (mm/min), power (%) and passes. Shapes use their assigned layer settings. New shapes and SVG imports use the active layer. Existing drafts migrate their original speed/power/passes into layers without discarding those values.

- **Line trace** follows the original paths.
- **Line fill** generates parallel strokes with spacing in mm. Choose horizontal, vertical, both, or a starting angle and 1–8 orientations spaced over 180°.
- **Dot work** uses a grid with spacing in mm and short powered strokes of a chosen length. Speed and dot length determine nominal exposure; power controls intensity. The laser remains off while moving between dots. Preview markers are enlarged to make small dots visible; G-code retains the specified physical stroke length.

Fill uses the even-odd rule across closed subpaths, so nested contours form holes regardless of winding. Open paths must be placed on a trace layer; mixed open/closed objects should be separated first. Separate overlapping objects fill independently. Dense jobs are bounded to 100,000 generated strokes and 200,000 points/moves across passes; increase spacing or simplify geometry when a limit is reached.

Dot programs use `M4` and motion-associated `S` changes (`S0` in gaps), avoiding a stop/start mode change at every dot. This follows the [GRBL laser-mode protocol](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Laser-Mode). Dots are short moving marks, not stationary timed burns; the material and controller determine their physical appearance.

### Transferring settings

Use **Settings → Export settings** to save machines, guides, layers, active profile/layer, grid and travel preferences. **Import settings** validates a file and shows its counts before applying it. Import while disconnected. It replaces machine/guide settings and retains any layers needed by current artwork so existing engraving settings are not silently changed. Settings do not contain project artwork; **Save project** exports artwork and its layers separately. Version 1 project files remain supported.

## Dynamic shapes and fixture guides

The inspector exposes live dimensions for rectangles and ellipses, circle diameter, spiral diameter/turns, and gear diameter, teeth, tooth depth, and center-hole diameter. Dimensional values use millimeters; teeth and turns are counts. Gear and spiral corner resizing stays proportional. Built-in parameters persist with saved geometry, including migration of older gear/spiral presets.

Choose **Ruler / guide** and drag a measured rectangle over the workspace. Name it, set its guide origin and dimensions, and match those values to a physical fixture or material anchor. New guides are locked and show ruler ticks. Regular artwork jobs exclude guides. Select a guide and choose **Trace fixture** to engrave only its boundary, with dedicated speed, power and passes in the job preview. Guides are saved locally per machine, separately from project artwork, and survive new projects, new jobs, and page reloads. Guide dimension edits preserve its origin. These are measured outline placeholders; raster reference photos are not included in this version.

Dragging artwork snaps its bounding-box corners or center to nearby fixture corners or center. Hold **Alt** to bypass snapping (Shift retains axis-constrained movement). Select one or more shapes, choose the target guide and press **Fit guide** to uniformly scale and center the selection inside it; rotated guides are supported.

## Clipped job preview

Out-of-bounds artwork remains editable. Job generation clips each contour segment to the configured G54 working rectangle, adds laser-off travels between separated pieces, and drops paths wholly outside it. Line trace does not add cuts along the bed boundary. Fill and dot strokes are generated from the closed shape interior, including holes, then clipped to the bed. Frame bounds and downloaded G-code use the same clipped geometry.

**Prepare job** opens a full-window review. **Machine path** displays the actual generated sequence, including repeated passes, orange dashed laser-off travels, and direction arrows. The first travel uses the reported work position when connected (work zero otherwise). Switch to **G-code** to inspect or download the program. Guides remain visible for reference and are excluded from output.

## Procedural JavaScript

Open **Procedural lab** and paste JavaScript. All coordinates are millimeters:

```js
const points = [];
for (let i = 0; i <= 1600; i++) {
  const t = (i / 1600) * Math.PI * 12;
  const r = 3 + (i / 1600) * 50;
  points.push([150 + r * Math.cos(t), 100 + r * Math.sin(t)]);
}
path(points, { name: "My spiral" });
circle(150, 100, 60, { name: "Border" });
```

API:

| Function                                     | Meaning                                        |
| -------------------------------------------- | ---------------------------------------------- |
| `path([[x,y], ...], {name, closed})`         | A polyline or closed outline                   |
| `rect(x, y, width, height, options)`         | Rectangle positioned by its bottom-left corner |
| `circle(cx, cy, radius, options)`            | Centered circle                                |
| `spiral({cx, cy, radius, turns, name})`      | Archimedean spiral                             |
| `gear({cx, cy, radius, teeth, phase, name})` | Decorative gear outline                        |

Generators run in a disposable worker inside an opaque-origin sandbox iframe. Network access is blocked by CSP, and the worker has no access to the editor, DOM, or machine transport. Execution is limited to 3 seconds, accepted output to 100,000 points. The main thread independently validates all returned geometry before it can enter a job.

## Architecture and extension points

| Location                              | Responsibility                                               |
| ------------------------------------- | ------------------------------------------------------------ |
| `src/core/types.ts`                   | Geometry, machine profile, and job data contracts            |
| `src/core/geometry.ts`                | Shape factories, world transforms, bounds                    |
| `src/core/svg.ts`                     | SVG geometry, styles, units, references, and import warnings |
| `src/core/svg-layout.ts`              | SVG measurement, placement, fit, and object combination      |
| `src/core/gcode.ts`                   | Deterministic validated vector job generation                |
| `src/core/project.ts`                 | Project validation, persistence, downloads                   |
| `src/procedural/runtime.ts`           | Shape functions exposed to user JavaScript                   |
| `src/procedural/api.ts`               | Worker isolation and examples                                |
| `src/rendering/workspace-renderer.ts` | WebGPU rendering and Canvas2D fallback                       |
| `src/components/WorkspaceCanvas.tsx`  | Viewport, selection, drawing, dragging, resizing             |
| `src/components/SvgImportPanel.tsx`   | SVG upload/paste, bed preview, and import settings           |
| `src/machine/controller.ts`           | GRBL protocol, state, streaming, controls                    |
| `src/machine/serial.ts`               | Web Serial transport                                         |
| `src/machine/simulator.ts`            | Protocol simulator                                           |
| `src/App.tsx`                         | Editor UI and workflow coordination                          |

A new procedural shape can initially be a saved script using `path()`. To add a reusable built-in generator, extend `executeProcedural` in `runtime.ts` and its API examples. New controller types can implement `MachineTransport` or add a separate controller with the same UI-facing snapshot contract. Geometry is independent of GPU rendering and machine transport.

## Progress semantics

The sender uses a conservative 120-byte character-counting window. Only `ok`/`error` consume queued commands; status reports do not. The progress bar shows **commands accepted**, not exact physical distance engraved. Completion additionally requires a fresh `Idle` report after the final acknowledgement. The canvas marker shows reported work position. Duration is an estimate based on path length and feed rate; acceleration and real rapid settings affect actual time.

`!` pauses, `~` resumes, and byte `0x18` resets/stops. These realtime bytes bypass normal line streaming. Alarms, unexpected startup, malformed responses, timeouts and disconnects interrupt the job and are surfaced in the UI. A stopped or disconnected job is not automatically resumed.

## Protocol references

The user's adjacent Universal G-Code Sender checkout was inspected for its GRBL command and buffered-communication patterns. This is an independent TypeScript implementation; UGS Java source was not copied or bundled.

- [Grbl_ESP32 version/build definitions](https://github.com/bdring/Grbl_Esp32/blob/main/Grbl_Esp32/src/Grbl.h)
- [GRBL 1.1 interface and streaming](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Interface)
- [GRBL 1.1 commands](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Commands)
- [Web Serial API](https://developer.chrome.com/docs/capabilities/serial)
- [WebGPU API](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API)

## Validation status

Unit tests cover geometry, bounds, SVG transforms, procedural output, GRBL handshake/settings, buffer accounting, pause/resume/reset, status parsing, completion, and connection failures. Browser QA covers WebGPU rendering, editor interactions, procedural execution, SVG import, and simulator workflow. See `docs/validation.md` for the recorded acceptance checks.

**User-confirmed hardware result:** the engraver connected with firmware `GRBL 1.3a.20211103` and successfully engraved a spiral. This confirms that connection and engraving flow; homing, pause/resume, and other physical machine behavior have not been independently validated here.
