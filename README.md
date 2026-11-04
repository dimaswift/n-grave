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

A hosted build is published at <https://dimaswift.github.io/n-grave/>. Every push to `master` runs the tests and deploys through `.github/workflows/pages.yml`, which builds with the repository's Pages base path (`--base=/n-grave/`). Pages is served over HTTPS, so Web Serial works there in Chrome or Edge. Reference public files through `import.meta.env.BASE_URL` rather than root-absolute paths.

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
- Persistent colored layers with execution order, speed, power and passes; line trace, hatch fill and layer-wide raster image processing.
- Sandboxed JavaScript with editable examples, execution timeout and output limits.
- SVG upload, paste and drop with bed preview, placement, resizing, and editable outlines.
- Locally saved drafts, `.ngrave` JSON import/export, and `.gcode` download.
- Simulator using the same controller/acknowledgement path as USB.

Gear presets are decorative radial tooth profiles, not engineering-grade involute gears. Image import, grayscale and dithering are supported.

## SVG import

Choose **Import SVG** to upload a file or paste SVG markup, or drop an `.svg` file onto the app. The preview starts at the document's original physical size, centered on your machine bed. Adjust width/height or uniform scale, rotation, and the artwork's lower-left X/Y position. **Original size**, **Center on bed**, and **Fit to bed** provide quick placement; artwork outside the working area can be imported with a warning and is clipped when preparing a job.

Choose **One object** to move and resize the whole design together, or **Separate** for independently editable SVG elements. Imported shapes join the active operation layer; reassign them in the inspector. Notes about unsupported content are informational and require no acknowledgement toggle. Importing adds geometry; job preparation and submission remain separate actions.

Supported geometry includes paths, rectangles (including rounded corners), circles, ellipses, lines, polygons, and polylines. Physical units, `viewBox`, nested SVG transforms, local `<use>` references and symbols, and common tag/class/ID styles are respected. Curves use bounded flattening; separate path moves remain separate laser-off travels. Unitless and `px` dimensions use 96 pixels per inch.

The imported geometry contains vector outlines and stroke centerlines; stroke widths are not expanded. Assign closed geometry to a Line fill layer to fill it. SVG paint styles do not choose engraving mode automatically. Dashed strokes become continuous paths with a warning. SVG-embedded raster images, visible text, clipping/masks, filters, markers, and unsupported CSS transforms are skipped with warnings while supported geometry remains available. Import raster images separately with **Import image**. Convert other unsupported SVG features to plain paths when they are needed. Advanced CSS rules, percentage lengths, invalid files, and excessive complexity are rejected; files are limited to 2 MB. SVG source stays detached from the page and external resources are not loaded.

## Selection and layers

Use **Select** to drag an empty-area box around shapes. **Shift-click** (or Cmd/Ctrl-click) adds or removes individual shapes, on the canvas or in the layer list. Cmd/Ctrl+A selects unlocked, enabled artwork. A selection can move, uniformly resize using corner handles or a percentage, rotate, duplicate, delete, or be assigned to an operation layer as one undoable edit. The arrows above the object list reorder objects within their layers.

- **Hide** makes a layer semi-transparent on the canvas; it still engraves.
- **Disable** removes a layer from the canvas and the job.
- **Lock** prevents canvas movement and box selection. You can still select it in the layer list and edit its numeric values explicitly.

### Operation layers and fill modes

Open **Layers** to add layers, choose a name and color, set numerical **Run order**, and edit speed (mm/min), power (%) and passes. Shapes use their assigned layer settings. New shapes, SVG imports and raster images use the active layer. Existing drafts migrate their original speed/power/passes into layers without discarding those values.

- **Line trace** follows the original paths.
- **Line fill** generates parallel strokes with spacing in mm. Choose horizontal, vertical, both, or a starting angle and 1–8 orientations spaced over 180°.

The former procedural **Dot work** mode has been removed. Saved dot layers migrate to disabled trace layers, preserving their shapes; choose the desired vector mode and enable them explicitly.

Fill uses the even-odd rule across closed subpaths, so nested contours form holes regardless of winding. Open paths must be placed on a trace layer; mixed open/closed objects should be separated first. Separate overlapping objects fill independently. Hatch generation is limited to 100,000 strokes; the full job is bounded to 1,000,000 points/moves and 1.5 million commands. Increase spacing or simplify geometry when a limit is reached.

### Overscan

Set **Layers → Overscan** in millimeters. It adds laser-off lead-in and lead-out travel at engraving speed on each hatch or image scanline, allowing acceleration and deceleration outside the mark. Zero disables it. Travel through holes and white image pixels is also laser-off. Overscan is ignored for vector tracing. If the required travel would leave the bed, preparation gives an error: move the artwork inward or reduce overscan. Frame bounds include overscan. See the [LightBurn explanation of overscanning](https://docs.lightburnsoftware.com/2.2/Explainers/Overscanning/) for the motion principle.

## Images and layer adjustments

Use **Import image** or drop a PNG, JPEG, WebP, BMP or GIF onto the workspace. GIF import uses its first frame. Images behave like other artwork: move, resize, rotate, assign layers, fit guides and include them in selections. Their source textures render with WebGPU, with a Canvas 2D fallback.

Choose **Layers → Adjust images** (or **Adjust images in layer** in an image’s inspector). The full-window editor opens the selected image belonging to that layer, or the first image if none is selected. Choose a different preview image from the dropdown. Original and processed images appear side by side with linked dragging and wheel zoom; **Fit images** and **1:1 pixels** provide quick inspection. **Apply to layer** changes every image assigned to the layer; **Cancel** discards the adjustments.

Controls include **brightness**, **contrast**, **gamma**, **DPI**, inversion and the error-diffusion traversal direction. Threshold is adjustable for threshold and error-diffusion modes. Higher gamma brightens midtones. DPI controls output sampling and row spacing; nominal pixel size is `25.4 / DPI` mm. Dimensions are rounded to whole pixels, preserving the physical artwork bounds. Preview processing and engraving use the same deterministic pipeline.

Available processing modes:

| Family                   | Modes                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Continuous tone / binary | Grayscale (variable power), Threshold                                                                                      |
| Error diffusion          | Floyd–Steinberg, False Floyd–Steinberg, Jarvis–Judice–Ninke, Stucki, Atkinson, Burkes, Sierra, Two-row Sierra, Sierra Lite |
| Ordered                  | Bayer 2 × 2, 4 × 4, 8 × 8, 16 × 16                                                                                         |
| Clustered patterns       | Radially ranked clustered dots, 4 × 4 and 8 × 8                                                                            |
| Noise                    | Repeatable random dithering                                                                                                |

The diffusion matrices follow the algorithms documented in [Tanner Helland’s dithering reference](https://tannerhelland.com/2012/12/28/dithering-eleven-algorithms-source-code.html). Black uses the layer’s configured power, white is laser-off, and grayscale varies power proportionally between those endpoints. Image rows alternate direction. Raster processing occurs in workers, and job preparation also runs in a worker; obsolete results cannot be submitted.

Image engraving is independent of a layer’s **vector** trace/fill mode, so images and vectors can share speed, power, passes and overscan while using their appropriate paths. `M4` and motion-associated `S` values change power without stopping at each pixel, following the [GRBL laser-mode protocol](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Laser-Mode).

Import limits: 20 MB per image, normalized to a maximum 2048 px side / 4 million source pixels, with transparency composited on white. Original in the editor means this normalized source. Output is limited to 4 million pixels per image and 500,000 raster runs; reduce DPI or physical size if exceeded. Sources are embedded in project exports (up to 40 MB on import). Browser draft storage has a quota; if the saved indicator reports storage full, export the project before closing. Workspace settings exports contain processing settings, not image artwork.

### Automatic homing

**Machine → Edit machine profile → Auto-home before and after jobs** is enabled by default, including existing profiles without this field. It requires configured homing switches and firmware `$22=1`; the app verifies this setting and does not rewrite it. Homing runs laser-off before any engraving lines are streamed and after successful motion completion. The controller re-establishes G54 and waits for fresh work coordinates, retaining the existing work offset; it does not zero the work area automatically. See [GRBL homing commands](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Commands).

Progress shows the homing phase, and completion waits for final homing. Stop/reset can cancel a homing job; pause is disabled during homing. An error or stopped job does not trigger another home. Manual controls and **Frame** do not auto-home. When streaming, the sender performs homing, so it is not part of the streamed program or drawn in the path preview. Exported `.nc` files include `$H` before and after the job instead (see below). The preview’s first travel starts at work zero with auto-home enabled; actual post-home work position depends on the machine’s homing configuration and G54 offset. Homing time is not included in the path-duration estimate.

### Transferring settings

Use **Settings → Export settings** to save machines (including auto-home), guides, layers (including overscan and image adjustments), active profile/layer, grid and travel preferences. **Import settings** validates a file and shows its counts before applying it. Import while disconnected. It replaces machine/guide settings and retains any layers needed by current artwork so existing engraving settings are not silently changed. Settings do not contain project artwork; **Save project** exports artwork and its layers separately. Version 1 project files remain supported.

## Dynamic shapes and fixture guides

The inspector exposes live dimensions for rectangles and ellipses, circle diameter, spiral diameter/turns, and gear diameter, teeth, tooth depth, and center-hole diameter. Dimensional values use millimeters; teeth and turns are counts. Gear and spiral corner resizing stays proportional. Built-in parameters persist with saved geometry, including migration of older gear/spiral presets.

Choose **Ruler / guide** and drag a measured rectangle over the workspace. Name it, set its guide origin and dimensions, and match those values to a physical fixture or material anchor. New guides are locked and show ruler ticks. Regular artwork jobs exclude guides. Select a guide and choose **Trace fixture** to engrave only its boundary, with dedicated speed, power and passes in the job preview. Guides are saved locally per machine, separately from project artwork, and survive new projects, new jobs, and page reloads. Guide dimension edits preserve its origin. These are measured outline placeholders; raster reference photos are not included in this version.

Dragging artwork snaps its bounding-box corners or center to nearby fixture corners or center. Hold **Alt** to bypass snapping (Shift retains axis-constrained movement). Select one or more shapes, choose the target guide and press **Fit guide** to uniformly scale and center the selection inside it; rotated guides are supported.

## Clipped job preview

Out-of-bounds artwork remains editable. Job generation clips each contour segment to the configured G54 working rectangle, adds laser-off travels between separated pieces, and drops paths wholly outside it. Line trace does not add cuts along the bed boundary. Fill and image strokes are generated from the closed shape interior, including holes, then clipped to the bed. Frame bounds and downloaded G-code use the same clipped geometry.

**Prepare job** opens a full-window review. **Machine path** displays the actual generated sequence, including repeated passes, orange dashed laser-off travels, and direction arrows. With automatic homing enabled, the preview assumes work zero for the initial travel; otherwise it uses the reported work position when connected (work zero when disconnected). Switch to **G-code** to inspect or download the program. Guides remain visible for reference and are excluded from output.

**Export G-code** saves a `.nc` file for an SD card or another sender, without a connection. It contains a comment header (job bounds, estimated time and preconditions), the same program that would be streamed, and `M2`. With auto-home enabled, the file starts with `M5` and `$H` and ends with `$H` after the final `G4` dwell, since GRBL accepts `$H` only once buffered motion has finished. A file cannot verify firmware settings: laser mode (`$32=1`), homing (`$22=1`) and the G54 work offset must already be configured. Some SD-card controllers reject `$` commands inside files; test with a dry-run export first.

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
