# NodeForge adoption of forge-shell

Pinned shell: 2.7.22 (OPEN-071). This page lists which shell parts and modes NodeForge uses, what it still draws or
wires itself and why, the shell defects (DEF) it is waiting on, and what the migration made worse.

Status: `adopted` (from the shell), `domain` (NodeForge's own work, staying in the app), `waits` (app-owned until
the named DEF is fixed).

## Frame and wiring

| NodeForge | Shell part | Status |
| --- | --- | --- |
| main.ts window: menus, keys, tabs, welcome, panels, Terminal, Messages, status bar, Settings, Help, About | `app/create-app` createApp | adopted |
| circuit-documents.ts autosave, draft recovery, close prompt, title, launch files, file drop | createApp `AppDocuments` hooks, `app/file-open`, `app/file-save`, `app/saving`, `app/dialogs` | adopted |
| menus.ts File, Edit, View, Help, plus Draw, Scopes, Simulation | `app/menu-bar` defineMenuBar, `app/shared-commands`, `app/standard-items` | adopted |
| settings.ts, settings-definition.ts | `app/settings`, `app/settings-block` defineSettings, `app/export-settings`, `app/font-choice`, `app/shell-preferences` | adopted |
| commands.ts, command-definitions.ts, command-help.ts | `app/command-definition`, `app/item-command`, `app/workspace-commands`, `app/arguments`, `app/terminal`, `app/command-help`, `app/replies`, `app/health` | adopted |
| profile.ts, domain-profile.ts | `app/profile`, `app/blocks` | adopted |
| about.ts | `app/about` | adopted |
| tool-strip.ts toolbar, flyouts, mode label | `app/toolbar`, `app/tool-flyout`, `app/tool-modes`, `app/tool-icons` | adopted |
| main.ts context menus, export | `app/context-menu`, `app/properties` workspaceMenu, `app/export-files` | adopted |
| dialogs.ts, model-library-dialog.ts | `app/dialogs` openDialog, askToApply, askToSaveAll; `app/builders`, `app/text-field`, `app/select-control`, `app/inputs`, `app/button` | adopted |
| desktop/main.ts, preload.ts | `desktop/*`: bridge, ipc-main, native-menu, title-bar, splash, updater, window-state, settings-folder, shared-settings-file, export-main | adopted |
| main.ts tab keys and canvas cut/paste | createApp standard actions and claims (DEF-099, DEF-100 closed) | adopted |

## Inspector

| NodeForge | Shell part | Status |
| --- | --- | --- |
| The Inspector as an `InspectorParts` list (createApp `inspector: { parts() }`): Simulation, Document, Properties, Part details (inspector.ts, inspector-properties.ts, inspector-rows.ts) | `app/parts` | adopted |
| Every number as a value row (`numberRow` in inspector-rows.ts: number+unit, editable step, NodeForge's engineering-prefix `parse`, `reason` to Messages) | `app/controls` createValueRow | adopted (DEF-116, DEF-119) |
| Checkboxes, drop-downs, Expression and Library name text, notes, readouts | `app/controls`, `app/select-control` | adopted |
| Speed and current-marker sliders (1-2-5 `stops`, run `marker`, typed `parse`, function `reset`), circuit sliders typed in part units | SliderSpec | adopted (DEF-115) |
| Run/Pause, Reset and Step icons; Run/Pause toggled with `setButtonIcon` and `setButtonLabel` | ActionSpec `icon`, `setButtonIcon` | adopted (DEF-110); the label with `setButtonLabel` (2.7.23, DEF-121) |
| Data/Audio input file picker | `file` part | adopted (DEF-108) |
| Part details hover text | info part `adopt` over createHoverDetails | adopted (DEF-118) |
| Slider fold: one button row, Remove hidden until the part has a slider | ButtonSpec `hidden` | adopted (2.7.23, DEF-120) |
| Slider fold's Minimum, Maximum, Value and Step as value rows (`numberRow`), right-aligned in tabular figures by the shell | `app/controls` createValueRow | adopted (2.7.23, DEF-124) |

## Console

| NodeForge | Shell part | Status |
| --- | --- | --- |
| Scopes pane: time, X-Y, FFT, DC sweep and Bode tiles (scope-tiles.ts) | `app/scope-pane` scope mode, `app/graph` drawGraph, `app/graph-nav` | adopted |
| Sheet scopes | `app/graph` drawGraph | adopted |
| Terminal and Messages | createApp frame panes; Messages clears through its pane action | adopted; Terminal Clear waits: DEF-111 |
| Sweep runs drawn faint to strong | GraphTrace | waits: DEF-112 |
| Gaps at DC sweep points with no operating point | drawGraph on linear x | waits: DEF-113 |
| Sweep legend notes (runs, points not found) | GraphData | waits: DEF-114 |
| console-scope.ts listing | `app/listing` | adopted |

## Sheet and engine (domain)

These stay app-owned because they are NodeForge's own work, with no shell counterpart:

- canvas.ts, renderer.ts, model.ts, document.ts, wheel.ts: the schematic sheet, its parts, wires and voltage colours.
  They use shell helpers for pointing and marks (`app/viewport`, `app/content-selection`, `app/canvas-marks`,
  `app/canvas-overlay`, `app/box-handles`, `app/wheel`).
- theme.ts: the schematic palette (CircuitJS conventions) and the scope palette, listed under `dataColors` in
  forge.config.json because no shell token reaches canvas code.
- plot-style.ts, schematic-image.ts: the exported image, copied from PlotForge's plot style (the owner's choice: not
  shared through the shell). Its ink is the shell's `--mask` token through `labelInk(paper)`; `plotTheme` takes it from
  `PLOT_STYLE.ink`. Text and raster output use `app/text-math` and `app/raster-export`.
- source/engine: the CircuitJS port and the SPICE devices.

## Open shell defects NodeForge waits on

| DEF | Severity | What NodeForge keeps or lost until it is fixed |
| --- | --- | --- |
| DEF-111 | S4 | No Clear pane action for Terminal, and no stream pane mode |
| DEF-112 | S3 | GraphTrace has no opacity: sweep runs are no longer faint to strong |
| DEF-113 | S3 | drawGraph bridges non-finite y on linear x: failed DC sweep points draw a line, not a gap |
| DEF-114 | S4 | GraphData has no legend lines that are not traces: sweep notes are gone |
| DEF-125 | S4 | A value row's inline edit box opens left-aligned in proportional figures (the bench's too); the shown value reads from the end |

## Bench parity (OPEN-071 step 6)

Checked 2026-12-08 against TestForge on forge-shell 2.7.22, NodeForge on Low-Pass Filter (RC), Dark and Light: menu
bar, toolbar, file tabs, Inspector (Simulation, Document, Properties with the Slider fold open, Part details),
Scopes, Terminal and status bar. Spacing, type, colours, icons, row alignment, value rows, sliders and focus rings
compute the same as the bench's parts; only the brand accent differs, by design. Tips on a label, a value row, a slider
and a button show after the shell's delay (about 0.8 s cold, 0.1 s from one tip to the next), on hover and on keyboard
focus, stay inside the window and go on leave and blur. No app-side differences; the one shell difference, DEF-123, is fixed in 2.7.23 (the detail reads `R1 resistor, I = 0 A`).

## Visual degradations from step 3 (scopes on createScopePane)

- Bode readout: split; it is no longer one readout as ScopeStrip drew it.
- Sweep plots: cannot be navigated (no pan or zoom) on the shell's tiles.
- Mini sheet scope: removed.
- Time axis: typing a range while the simulation is paused is gone for now.

Also lost with step 3, filed above: faint-to-strong sweep runs (DEF-112), gaps at failed sweep points (DEF-113) and
sweep legend notes (DEF-114).
