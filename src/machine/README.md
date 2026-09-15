# GRBL machine adapter

This is an independent TypeScript implementation of the public GRBL 1.1 protocol. Universal Gcode Sender's command definitions were consulted as a protocol reference; no UGS source was copied or incorporated.

- [GRBL 1.1 interface](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Interface): acknowledgement accounting, status fields, and the 128-byte receive buffer.
- [GRBL 1.1 jogging](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Jogging): dedicated `$J=` jogging.
- Serial commands are newline-terminated ASCII. Realtime status (`?`), feed hold (`!`), resume (`~`), and reset (`0x18`) are individual bytes without a newline.
- Streaming accounts for every unacknowledged byte, including the newline, and uses a conservative 120-byte budget. `ok` means accepted, not physically finished. Completion additionally requires a subsequent `Idle` report.
- Hardware connections allow a two-second USB bootloader interval, then require a status handshake, GRBL 1.x identification (minor version 1 or later, including Grbl_ESP32 1.3) and firmware settings. The leading version is parsed numerically; the status/settings handshake remains required. A startup banner during initialization restarts that handshake. Jobs require work coordinates, laser mode `$32=1`, and a profile maximum power matching `$30`. The app does not change these firmware settings automatically.
- Coordinates displayed by the controller are G54 work coordinates in millimeters. The `$13` reporting unit setting is read explicitly; inch reports are converted to millimeters. Machine positions are converted with the reported work offset. On Idle connection, the laser is turned off and G54 is selected explicitly. Coordinate changes discard cached offsets; position remains unavailable until a subsequent WCO or WPos report. Homing and unlocking can start from Alarm, then select G54. Jobs and navigation use G54; zeroing sets G54 X/Y zero at the current location.
- Stop resets GRBL and cancels buffered motion. Reset during motion can lose physical position; verify position and home/set zero as appropriate before another job. A serial disconnect cannot prove that physical motion or laser output has stopped.
- The simulator implements the same byte protocol with a 16-motion planner. It acknowledges accepted lines as execution frees planner capacity; acknowledgement progress and physical completion remain distinct. It tests application behavior without claiming to validate USB hardware, firmware timing, limits, optics, or physical positioning.

`MachineController` exposes a stable `getSnapshot` and `subscribe` for React `useSyncExternalStore`. An optional constructor transport factory allows deterministic protocol tests. Read-only console queries are `?`, `$$`, `$G`, `$I`, `$#`; `M5` turns the laser off while idle. Dedicated methods manage movement and jobs.

### Grbl_ESP32

Upstream [Grbl.h](https://github.com/bdring/Grbl_Esp32/blob/main/Grbl_Esp32/src/Grbl.h) defines version `1.3a`, build `20211103`. Its serial interface retains the GRBL 1.1 commands used here. This release is accepted through the same status/settings handshake as AVR GRBL.

Hardware output scaling is still a separate acceptance check: the dedicated ESP32 [Laser spindle](https://github.com/bdring/Grbl_Esp32/blob/main/Grbl_Esp32/src/Spindles/Laser.cpp) uses `$Laser/FullPower`. Matching the profile to `$30` alone does not validate that firmware-specific scale.
