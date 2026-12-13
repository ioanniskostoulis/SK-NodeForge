# NodeForge adoption of forge-shell

Pinned shell: 2.7.41 (OPEN-152). One row per part: what NodeForge takes from the shell, what it still draws or reads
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
| Typed numbers and units | format.ts, inspector-rows.ts, console-edit.ts, console-scope.ts, sliders.ts | the shell takes a number only in the chosen format and hands the app plain text | the app reads prefixes and units itself (`parseSI`, `parseTime`, two patterns in console-scope.ts) | OPEN-184 |

## Scopes and schematic

| Part | NodeForge | From the shell | Left in the app | Card |
| --- | --- | --- | --- | --- |
| Scopes pane: time, X-Y, FFT | scope-tiles.ts, scope-nav.ts | `scope-pane`, `graph`, `graph-nav` | measurements and their legend text | |
| DC sweep and Bode tiles | scope-tiles.ts | `graph` | no pan, zoom or fit; runs are not faint to strong; points not found are not legend notes | OPEN-153 |
| Scopes on the schematic | model.ts `SHEET_SCOPES` (off) | `graph` | switched off until one can be navigated | OPEN-186 |
| Model library | model-library-dialog.ts, app.css `.models-*` | `openDialog`, buttons, inputs | its own table, checkbox, address field and file input | OPEN-185 |
| Export as image | schematic-image.ts, plot-style.ts | `raster-export`, `text-math` | written with no preview | OPEN-174 |
| Look of the exported image | schematic-image.ts, plot-style.ts, renderer.ts | ink from the shell's `--mask` token | the figure's look and options | OPEN-163 |
| Sheet and engine | canvas.ts, renderer.ts, model.ts, document.ts, wheel.ts, theme.ts, source/engine | `viewport`, `content-selection`, `canvas-marks`, `canvas-overlay`, `box-handles`, `wheel` | NodeForge's own work: the schematic, its palette (`dataColors` in forge.config.json), CircuitJS and SPICE | none |

## Open shell defects

None.
