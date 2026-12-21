# NodeForge adoption of forge-shell

Pinned shell: 2.8.6 (OPEN-152). One row per part: what NodeForge takes from the shell, what it still draws or reads
itself, and the card that moves what is left.

## Frame and desktop

| Part | NodeForge | From the shell | Left in the app | Card |
| --- | --- | --- | --- | --- |
| Window: menus, keys, tabs, welcome, panels | main.ts, menus.ts | `createApp`, `menu-bar`, `shared-commands`, `standard-items` | NodeForge's Draw, Scopes and Simulation menus | none |
| Documents: autosave, recovery, close prompt, launch files, drop | circuit-documents.ts | `createApp` document hooks, `saving`, `dialogs` | none | |
| File dialogs that open in their last folder | desktop/main.ts | `rememberFolders` for all five dialogs | none | |
| Open recent that follows renamed and moved files | desktop/main.ts | `registerRecentFilesIpc`; `createApp` follows the files | none | |
| Open circuits that follow renamed, moved and deleted files | desktop/main.ts, circuit-documents.ts | `approvals` on `registerRecentFilesIpc`; `createApp` | the `moved` hook | |
| Settings and its window | settings.ts, settings-definition.ts | `settings`, `settings-block`, `installSettingsWindow` | NodeForge's own settings | |
| Shared settings, updates, splash, title bar, window state | desktop/main.ts, preload.ts | `desktop/*` | none | |
| Terminal, commands, Help, About | commands.ts, command-definitions.ts, command-help.ts, about.ts | `command-definition`, `terminal`, `command-help`, `about` | NodeForge's own commands | |
| Messages | main.ts | `createApp` pane | NodeForge's conditions and notes | |
| Toolbar, flyouts, mode label | tool-strip.ts, icons.ts | `toolbar`, `tool-flyout`, `tool-modes`, `tool-icons` | NodeForge's part symbols | |
| Context menus, export of files | main.ts | `context-menu`, `properties`, `export-files` | none | |
| Dialogs | dialogs.ts | `dialogs`, `builders` | see Model library | |

## Inspector and numbers

| Part | NodeForge | From the shell | Left in the app | Card |
| --- | --- | --- | --- | --- |
| Inspector sections, rows, sliders, Part details | inspector.ts, inspector-properties.ts, inspector-rows.ts | `parts`, `controls`, `select-control`, `hover-details` | which rows exist | |
| Typed numbers and units | inspector-rows.ts, format.ts (`readValue`) | `prefixes` on fields; `quantity` (`expandPrefix`, `parseQuantity`) for the Terminal and sliders, which keep the decimal point | its own readers only where the shell has no such unit: temperature in the chosen unit (temperature.ts), the speed ratio ("100×", "2 ms/s", "1/1000"), the marker speed's "×", the seed (a whole number) | |

## Scopes and schematic

| Part | NodeForge | From the shell | Left in the app | Card |
| --- | --- | --- | --- | --- |
| Scopes pane: time, X-Y, FFT | scope-tiles.ts, scope-nav.ts | `scope-pane`, `graph`, `graph-nav` | measurements and their legend text | |
| DC sweep and Bode tiles | scope-tiles.ts | `scope-pane`, `graph` | the ranges kept with the scope, run strength, the notes' words | |
| Scopes on the schematic (off: `SHEET_SCOPES` in model.ts) | sheet-scopes.ts, scope-tiles.ts | `scope-pane` over each scope's box; `graph` in an exported image | where the pane lies, and which presses are the sheet's | |
| Model library | model-library-dialog.ts | `table` in `dialogs` pages, `checkbox`, drop-down, `text-field`, the shell's open dialog | which models are shown, and what an import's review holds | |
| Export as image | main.ts, schematic-image.ts, settings-definition.ts | `export-files` with its window, `exportOptions` in the menu bar, `figureOptionSections`, `raster-export` | the Circuit section of the export window (Show designators, Show values), whose windows are titled Export circuit and Export selection | |
| Look of the exported image | schematic-image.ts, renderer.ts, theme.ts | `figure-style`: paper, border, frame, title, line weights, text size and mathematics | the parts' symbols and where their labels go | |
| Sheet and engine | canvas.ts, renderer.ts, model.ts, document.ts, wheel.ts, theme.ts, source/engine | `viewport`, `content-selection`, `canvas-marks`, `canvas-overlay`, `box-handles`, `wheel` | NodeForge's own work: the schematic, its palette (`dataColors` in forge.config.json), CircuitJS and SPICE | none |

## Open shell defects

None.
