# Milestone 1 validation

Recorded 2026-09-15, local macOS / Chromium, development preview at `http://127.0.0.1:5199/`.

## Automated checks

- `npm test`: 42 passing tests across 5 files.
- `npm run build`: TypeScript and production Vite build pass.
- GRBL tests cover the 120-byte transmit window, exact realtime command bytes, acceptance versus motion completion, startup delays/restarts, G54 work offsets, inch status conversion, homing from Alarm, stale coordinates after zeroing, controller errors, disconnection during motion, and a bounded 16-motion simulator planner.
- Geometry/import tests cover transforms, duplicate independence, bounds rejection, laser-off framing/travel, passes, SVG physical units/nested transforms/curves, output validation and procedural circle extrema.

## Browser checks

| Surface            | Observed result                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| WebGPU             | Active renderer reported WebGPU; paths, grid, selection and rulers inspected visually                                             |
| Shape creation     | Rectangle, ellipse and line matched the drawn millimeter coordinates                                                              |
| Drag / undo        | A 20 mm X / 10 mm Y drag was restored by a single Undo                                                                            |
| Resize             | Rectangle changed from 40 × 30 mm to 60 × 40 mm with a corner handle                                                              |
| View controls      | Zoom preserved coordinates under the pointer; Space-pan and Fit worked                                                            |
| Large geometry     | 100,000-point procedural path rendered and panned; sampled RAF p95 19.9 ms, no browser long-task entries                          |
| Fallback           | Canvas2D drawing inspected with WebGPU forced unavailable                                                                         |
| Procedural runtime | Generated a spiral; source retained for editing; multiple generated objects share a source group                                  |
| Isolation          | DOM, machine/serial, fetch and network constructors unavailable; CSP rejected dynamic imports                                     |
| Infinite loop      | Worker stopped at approximately 3 seconds and iframe was removed                                                                  |
| SVG                | Nested transformed rectangle + Bézier imported; rectangle position 20,55 and size 20 × 10 mm matched source                       |
| Machine profiles   | Edited the default, added a 250 mm secondary profile, restored the 300 × 200 mm default, connected and disconnected the simulator |
| Generator editing  | Regenerated an existing circle without duplicating objects; requested 24 mm diameter retained exact extrema                       |
| Machine simulation | Connection, homing, zero XY, 10 mm jog, selected point navigation and laser-off frame exercised                                   |
| Job lifecycle      | A 1,332-command design started, paused at 24 accepted commands, held progress, resumed, and stopped                               |
| Design lock        | Editor was inert during the active job; live position remained visible                                                            |
| Completion         | 10 × 10 mm dry run completed with 16/16 accepted commands and controller Idle                                                     |
| Runtime errors     | No application errors/warnings during final workflow; React development informational messages only                               |

Performance numbers are a local sample, not a device-independent frame-rate guarantee. Screenshots are available in the ignored local `output/playwright/` directory.

## Initial hardware acceptance status

The initial automated/browser session did not select a USB port or actuate a physical laser. Subsequent user-reported hardware results are recorded below. Physical homing, framing, hold/resume, stop, and position accuracy have not been independently verified by these automated checks.

## Grbl_ESP32 firmware admission fix

The physical controller reported `GRBL 1.3a.20211103:` and was rejected by a literal `1.1` substring check. Admission now parses the leading version and supports GRBL 1.x from minor version 1 onward, including Grbl_ESP32 1.3. Malformed versions, older 0.9/1.0 builds, and unknown major versions are rejected. Status, coordinates, laser-mode and power-setting checks remain enforced.

- `npm test`: 51 passing tests, including the exact reported firmware, a complete mock job, older-build substring regressions, and retained `$30`/`$32` gates.
- `npm run build`: passed.
- Mock-transport unit tests cover connection and job execution with the reported firmware. The attempted browser Web Serial mock was not completed and is not validation evidence.
- The user then confirmed that the fix worked, the physical machine connected, and a spiral was successfully engraved. This is user-reported physical acceptance of connection and a complete engraving job.

## SVG import workflow

Recorded 2026-09-15 in a separate headless Chromium session against the production build at `http://127.0.0.1:5201/`. The user's browser at port 5199 and its machine connection were not used for SVG QA.

- Preview uses the WebGPU renderer and was inspected visually on the 300 × 200 mm bed.
- The included rosette has a 120 × 80 mm document, 116 × 76 mm artwork bounds, 13 paths, and 1,064 flattened points.
- Linked sizing changed it to 58 × 38 mm. Fit retained a 90° rotation and produced placed bounds of 117.931 × 180 mm with a 10 mm margin.
- Empty object names block import without throwing when Fit is used. Cancel preserves the document.
- Pasted markup with CSS visibility and a local `<use>` imports the visible contour. Unsupported text is listed in notes, and the partial import requires acknowledgement.
- A 500 × 300 mm SVG is blocked outside the bed; Fit changes it to 280 × 168 mm and allows import.
- Malformed path commands produce an error before placement.
- File drop opens a staged preview; the document changes only after Add to workspace.
- The Bézier fixture imports as two separately editable objects with its element names preserved. The rosette imports as one combined object. A single Undo removes the entire import in either mode.
- Controlled asynchronous file reads verified that the latest drop wins and Cancel prevents a pending read from reopening the dialog.
- An imported 10 × 10 mm rectangle generated a 16-command dry run using M5/S0 and completed in the simulator with 16/16 acknowledgements and a fresh Idle state.

Browser QA caught a Bézier-flattening failure in `examples/curves.svg`. Direct subdivision of transformed control points fixed it, with the existing 0.08 mm tolerance retained. Both shipped SVG files, C/S/Q/T curves under nonuniform transforms, and a curve that doubles back now have regression coverage. The upload workflow passed after the fix.

Final checks: **104 tests across 6 files pass**; production build and strict unused-code TypeScript checks pass. The final browser session recorded zero console errors or warnings. `output/playwright/svg-preview-final.png` records the final WebGPU preview.

## Selection, layers, guides, and clipped jobs

Recorded 2026-09-15 against the production build in the separate `editor-tools-qa` browser session at port 5201. This update supersedes the import acknowledgement and out-of-bounds blocking behavior recorded in the previous section.

- **114 tests across 8 files pass**, including segment clipping, separated contour pieces, tangent/outside paths, transformed coordinates, rounded boundary points, repeated passes, guide exclusion, and parameter regeneration. TypeScript, unused-code checks, and the Vite build pass.
- SVG containing unsupported text and a 500 mm-wide contour imports with informational notes and no checkbox. Preparation clips its two horizontal contours to X=0…300, with M5 before the intervening rapid. It does not add artificial cuts along the bed edge.
- Gear controls generated 32 teeth, a 60 mm diameter, and an 8 mm hole. Circle diameter set both ellipse dimensions to 50 mm.
- Shift-click selected two layer rows; dragging on the canvas moved both by 10 mm X / 5 mm Y. One Undo restored both. Box selection included enclosed objects and skipped a locked layer.
- Hide dimmed both layers while retaining job eligibility. Disable excluded them; enabling/showing restored them. Reordering moved the selected block earlier in execution order.
- The ruler tool created a 100 × 60 mm guide, locked by default and saved for the active machine. It survived a new empty project and a page reload. Later dimension changes to 120 × 80 mm preserved its explicitly entered origin at (30,25) mm.
- Job preparation rendered clipped contours, direction arrows, guides, and orange dashed travel with WebGPU. The G-code tab matched those paths.
- An imported, partially out-of-bounds rectangle completed a simulator dry run with **15/15 commands accepted**, controller Idle, and the persistent guide retained. No physical machine was used for this validation.

Local screenshots: `output/playwright/layers-guides-final.png`, `output/playwright/job-travel-final.png`, and `output/playwright/clipped-job-preview.png`.

## Operation layers, fixture tracing and fills

Recorded 2026-09-15 against the production build in isolated headless Chromium at port 5201. The user's browser and physical serial connection were not operated.

- **127 tests pass** across 9 files; TypeScript build and unused-code checks pass.
- New core coverage: legacy setting migration, numerical layer ordering, disabled/dimmed behavior, even-odd holes in both winding directions, enclosing off-bed fills, multiple angles, clipping, density limits, open-path rejection, dot power/off-gap commands, dry runs and repeated passes, group scaling, rotated-guide fit, snapping, and settings validation.
- Full-window job review measured exactly 1440 × 1000 px in a 1440 × 1000 viewport.
- Fixture trace G-code used 900 mm/min, 12% power and two passes; its persistent guide remained excluded from normal jobs.
- Two rectangles fit and centered in a 100 × 60 mm fixture, scaled together by 50%, resized via a group corner handle and snapped back onto the fixture center. Undo restored the group resize.
- A blue operation layer saved its name, execution order, speed and power. Assigning a group to it generated horizontal/vertical hatching, then moving-dot output after switching modes. Layers and guides survived reload.
- Settings exported to a downloaded JSON file and imported with layer/guide/artwork state retained. Invalid machine data showed an error without altering persisted layers. Disabling the only populated layer produced no prepared engraving paths; dimming kept it in output.
- The dot job completed in the simulator with **110/110 commands accepted**. This verifies streaming/completion, not physical dot quality or laser exposure on material.

Screenshots: `output/playwright/fill-preview-fullscreen.png`, `output/playwright/dots-preview-fullscreen.png`, `output/playwright/layers-editor-final.png`.

## Raster images, overscan and automatic job homing

Recorded 2026-09-24 in isolated headless Chromium against the production build at `http://127.0.0.1:5201/`. No physical engraver was connected or operated.

- **163 tests pass** across 10 files. Production build, strict TypeScript/unused checks and `git diff --check` pass.
- Raster tests cover every processing mode, deterministic binary output, grayscale tonal controls, DPI/physical sizing, orientation and alternating rows, clipping without losing grayscale power, white gaps, dry-run laser suppression, density validation and legacy dot-layer migration.
- Overscan tests cover feed-rate laser-off extensions, machine-bed rejection, inclusion in job/frame bounds and exclusion from line tracing.
- Controller tests cover default-on legacy profile behavior, `$22` admission, pre/post home order, G54 preservation, delayed WCO reports, explicit frame bypass, rejected homing, stop during pre-home, failed final homing and malformed-job rejection before any motion.
- Browser imported two PNG images, displayed them as WebGPU textures and restored them after reload. Selecting the second image opened it in the layer editor; clearing selection opened the first image. All 18 processing choices ran in the preview worker: grayscale retained tones and the remaining choices produced binary pixels.
- Linked pan and zoom produced identical transforms in both preview panes. Brightness, contrast, gamma and DPI applied to the shared layer; Cancel preserved earlier saved settings. Grayscale G-code included varying S values and laser-off overscan/gaps.
- Project export/import restored embedded image assets without duplicating matching layers. Settings transfer retained auto-home, overscan and image-processing settings. The auto-home checkbox was checked by default and persisted when disabled/re-enabled.
- A raster simulator job completed with **287/287 commands accepted**, then performed its post-job `$H`/G54 sequence before reporting completion. A final browser check observed pre-job `$H` before raster streaming and post-job `$H` before completion; controller tests also verify this order.
- No application errors were reported. One Chromium Canvas2D readback performance warning came from the QA script repeatedly reading preview pixels to verify binary output.

Screenshots and reproducible browser scripts are in ignored `output/playwright/`: `image-adjustments-grayscale.png`, `image-adjustments-stucki.png`, `raster-workspace.png`, `raster-job-preview.png`, and the `raster-*-flow.js` scripts. Actual image exposure, overscan margin and homing repeatability on the physical laser still require hardware acceptance.
