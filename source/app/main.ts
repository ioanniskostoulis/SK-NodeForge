// Entry point of the interface. The same code runs in a browser and in the Electron desktop app;
// `desktop` (from the preload script) adds native menus, file dialogs and the terminal.
// The window is built by forge-shell's createApp: NodeForge gives its documents, the Stage, the Inspector, the scopes
// pane and its commands; the frame owns the menus, tabs, panels, Terminal, Messages, status bar, autosave and recovery.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { type CircuitElm, type CircuitFormat, classForName, CurrentElm, CustomCompositeElm, grid as engineGrid, ScopeElm, ScopeFlag, setEditInput, SwitchElm, VoltageElm } from "../engine";
import { ABOUT_SECTIONS, INCLUDED, LICENSE_TEXTS } from "./about";
import { currentShape } from "./current-flow";
import { modelLibrary, saveCustomModel } from "./model-library";
import { openModelLibrary } from "./model-library-dialog";
import { Analyzer } from "./analyzer";
import { analysisInput, analysisKey, createBackgroundAnalysis } from "./background-analysis";
import { createScopeMenus } from "./scope-menus";
import type { Recommendation } from "./recommend";
import { desktop } from "./bridge";
import { CanvasView } from "./canvas";
import { type MenuEntry, showContextMenu } from "forge-shell/app/context-menu";
import { partMenu as shellPartMenu, workspaceMenu } from "forge-shell/app/properties";
import {
  CircuitDocument, copySelection, deleteSelection, flipSelection, gridSize, MoveOperation, newSeed, pasteOffset, pasteText, rotateSelection,
} from "./document";
import { readValue, si, writtenNumbers } from "./format";
import { formatTemperature, parseTemperature, temperatureSymbol } from "./temperature";
import { partGroups } from "./icons";
import { circuitNotes, Inspector } from "./inspector";
import { isDisplaySwitch, presentField, shownFields } from "./properties";
import { type DrawItem, drawLabel, loadText, parseLibrary } from "./library";
import { availableWithoutDocument, CLAIMED, displayKey, itemEnabled, type MenuState, nodeforgeMenuBar, setMenuState } from "./menus";
import { MAX_SPEED_RATIO, MIN_SPEED_RATIO, unitForEditName } from "./model";
import type { ScopeRuntime } from "./scope-runtime";
import type { ScopeTrace } from "./scope-traces";
import { MEASURES, measureOn, setMeasure } from "./scope-measure";
import { audioRange, type ScopeHost, scopeTile, scopeTiles, scopeTraceName, setAutoY } from "./scope-tiles";
import { createSheetScopes, type SheetScopes } from "./sheet-scopes";
import type { ScopePane } from "forge-shell/app/scope-pane";
import { ScopeAudio, type ScopeAudioMode } from "./scope-audio";
import { bindSettingsStore, DEFAULTS, NODEFORGE_APP_SETTINGS, type NodeForgeSettings, onSettingsChange, settings, type Settings, updateSettings } from "./settings";
import { TOOL_ACTIONS, toolStripParts } from "./tool-strip";
import { circuitDocuments, type CircuitDocumentsHost, stampMeta, withoutCircuitExtension } from "./circuit-documents";
import { availableWithoutCircuit, bindPartCommand, bindScopeCommand, CONSOLE_COMMANDS, ITEMS, menuCommand, plotToScope, SCOPE_COMMAND, SHARED, STANDARD, WORKSPACE } from "./commands";
import type { ScopeDropEdge } from "./scope-layout";
import { commandHelp, helpCatalog, invalidUsage } from "./command-help";
import { numberedItem, prepareTrigger, triggerRows, scopeQuantity, preparePlot, scopeCSV } from "./console-scope";
import { runFor } from "./console-run";
import { prepareSwitch, switchState } from "./console-switch";
import { type MessageKind } from "./messages";
import { validateName } from "forge-shell/app/rename";
import { createHoverDetails } from "forge-shell/app/hover-details";
import { numberText, onFormatChange } from "forge-shell/app/formats";
import { consoleTabCommand } from "forge-shell/app/console-tabs";
import { createTextInputState } from "forge-shell/app/text-input";
import { createApp, type ForgeApp } from "forge-shell/app/create-app";
import type { StatusBarState } from "forge-shell/app/status-bar";
import { installWorkspaceKeys } from "forge-shell/app/workspace-keys";
import { IMAGE_FORMATS, type ImageFormat } from "./export-formats";
import { createCircuitExport } from "./circuit-export";
import { createConsoleAnalyses } from "./console-analyses";
import { createHealthTracker, healthCommand } from "forge-shell/app/health";
import { setReply } from "forge-shell/app/replies";
import { NODEFORGE_SETTINGS } from "./settings-definition";
import { partNamed, partsForList, prepareProperty, prepareModel, prepareTolerance, settableName, settableProperties, tokenizeConsole } from "./console-edit";
import { formatPartInfo, formatVerification } from "./console-format";
import { configureSlider, removeSlider, sliderFieldNamed, sliderFields, sliderNumbers } from "./sliders";
import { toSpice } from "../engine";
import { forgeApp } from "./profile";
import { nodeforgeRuntime } from "./domain-profile";
import type { ConsoleResult } from "./terminal";

// =====================================================================================================================
// GIVEN VALUES                                                                                       @anchor main.given
// =====================================================================================================================

declare const __FORGE_VERSION__: string;
const VERSION = desktop?.version ?? __FORGE_VERSION__;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** The View, Scopes and Simulation items that switch one setting. */
const SWITCHES: Record<string, keyof Settings> = {
  "view.show-current": "showCurrent", "view.show-voltage": "showVoltage", "view.show-values": "showValues", "view.hover-card": "hoverCard",
  "view.show-wire-jumps": "showWireJumps", "view.white-background": "whiteBackground", "view.wheel-zooms": "wheelZooms",
  "draw.right-angle-wires": "rightAngleWires",
  "scopes.linked-readout": "linkedReadout", "sim.background-analysis": "backgroundAnalysis",
};

/** Single-key part shortcuts, as in CircuitJS (from the palette). */
const PART_KEYS = new Map(partGroups.flat().filter((t) => t.shortcut).map((t) => [t.shortcut!, t.classes[0]] as const));

/** How long a status-bar hint stays up. */
const HINT_MS = 4000;

/** The shortest time between two status-bar refreshes. */
const STATUS_REFRESH_MS = 100;

/** How often the circuit's standing problems are checked again. */
const CONDITIONS_MS = 500;

/** The menu ids the frame runs itself (files, tabs, panels, appearance, Settings, Help); every other id is NodeForge's (`run` hook). */
const FRAME_ACTIONS = /^(file\.(new|newWindow|open|save|saveAs|close|recent\..+|autosave\..+)|tab\.(next|prev)|view\.(inspector|bottomPanel|theme\.\w+)|app\.settings|about(\..+)?|help\..+)$/;

// =====================================================================================================================
// STARTUP AND FRAME STATE                                                                          @anchor main.startup
// The library and Draw menu are read, then the handles the frame fills in as createApp builds it.
// =====================================================================================================================

async function main(): Promise<void> {
  const [list, drawJson, logo] = await Promise.all([
    loadText("circuits/setuplist.txt"),
    loadText("drawmenu.json"),
    loadText(forgeApp.identity.wordmarkPath).catch(() => forgeApp.identity.name),
  ]);
  const library = parseLibrary(list);
  const draw = (JSON.parse(drawJson) as DrawItem[]).filter((d) => d.class || d.items?.length);
  const drawNames = new Map<string, string>();
  const collect = (items: DrawItem[]) => items.forEach((d) => (d.class ? drawNames.set(d.class, drawLabel(d.label)) : collect(d.items ?? [])));
  collect(draw);
  // the menu bar's definition, with its Draw and Open example ids (menus.ts)
  const menuBar = nodeforgeMenuBar(draw, library);
  // active use and the daily break reminder (Settings › Health, `health reminder`); kept in this app's local storage
  const health = createHealthTracker({ storageKey: `${forgeApp.identity.id}.health` });

  // The running frame (createApp, below). The hooks it calls while it is built find it not yet set.
  let app!: ForgeApp<CircuitDocument, NodeForgeSettings>;
  const openDocs = (): readonly CircuitDocument[] => app?.documents() ?? [];
  // With nothing open the welcome screen covers an unlisted blank sheet, which the canvas and inspector stand on.
  let doc = CircuitDocument.empty();
  let canvas!: CanvasView;
  let scopesPane!: ScopePane;
  let sheetScopes!: SheetScopes;
  let inspector!: Inspector;
  let hoverDetails: ReturnType<typeof createHoverDetails> | null = null;

  const hint = { text: "", until: 0 };
  const flash = (msg: string) => {
    hint.text = msg;
    hint.until = performance.now() + HINT_MS;
    refreshStatus(true);
  };
  /** The answer to something the user just did: in the status bar for a moment, and in the circuit's Messages log. */
  const note = (msg: string, kind: MessageKind = "info", d = doc) => {
    // with no circuit open Messages shows the frame's log
    (app && !openDocs().length && d === doc ? app.messages : d.messages).add(kind, msg);
    flash(msg);
  };
  /** Bring a bottom tab to the front. */
  const selectTab = (name: "scopes" | "terminal" | "messages"): void => app.selectPane(name);

  const scopeAudio = new ScopeAudio();
  const lastAudio = new WeakMap<ScopeRuntime, { trace: ScopeTrace; mode: ScopeAudioMode }>();
  const audioTrace = (scope: ScopeRuntime) => {
    const remembered = scopeAudio.listeningScope === scope ? scopeAudio.listeningTrace : lastAudio.get(scope)?.trace;
    return scope.visibleTraces.find((trace) => trace === remembered
      || (trace.elm === remembered?.elm && trace.value === remembered?.value)) ?? scope.visibleTraces[0];
  };
  const listenTo = (scope: ScopeRuntime, trace: ScopeTrace, mode: ScopeAudioMode) => {
    if (scopeAudio.listeningScope === scope && scopeAudio.listeningTrace === trace && scopeAudio.mode === mode) {
      return;
    }
    lastAudio.set(scope, { trace, mode });
    void scopeAudio.listen(scope, trace, mode, audioRange(scope, trace), doc.model)
      .catch((error: unknown) => note(`Couldn't play scope audio: ${error instanceof Error ? error.message : String(error)}`, "error"));
  };
  /** A trace's name as the legend shows it ("V", or "V(R1)" when the scope shows several parts). */
  const traceLabel = (s: ScopeRuntime, t: ScopeTrace) => scopeTraceName(doc.model, s, t);

  // ===================================================================================================================
  // SHOWN DOCUMENT AND MENUS                                                                @anchor main.shown-document
  // ===================================================================================================================

  /** Show a document: canvas, inspector, scopes. The frame calls this with the active tab (null on the welcome screen) after every change. */
  let drawing = false;
  let wasNone = false;
  function show(shown: CircuitDocument | null): void {
    drawing = true;
    try {
      const none = shown === null;
      // behind the welcome screen: the blank sheet already there, or a fresh one once the last tab has closed
      const next = shown ?? (doc.isBlank && !openDocs().includes(doc) ? doc : CircuitDocument.empty());
      if (next !== doc) {
        doc.model.pauseClock();
        scopeAudio.stop();
        doc = next;
        // element geometry snaps to the circuit's grid while it's edited
        engineGrid.size = gridSize(next.model);
        canvas.setDocument(next);
        inspector.setModel(next.model);
        watchConditions(next);
      }
      $("inspector").inert = none;
      if (none && !wasNone) {
        wasNone = true;
        canvas.setTool({ kind: "select" });
        if (app) selectTab("terminal");
      }
      wasNone = none;
      if (app) updateToolStrip();
    } finally {
      drawing = false;
    }
  }

  /** What the menus and the tool strip show of the active tab. */
  function circuitState(): MenuState {
    return {
      canUndo: doc.canUndo, canRedo: doc.canRedo, hasSelection: doc.model.selection.size > 0,
      tool: canvas.tool.kind === "place" ? canvas.tool.className : null,
      hasDocument: openDocs().length > 0,
      recent: [],
    };
  }
  const parts = toolStripParts(draw, (id) => { void run(id); });
  function updateToolStrip(): void {
    const state = circuitState();
    parts.update(app.toolbar, state, state.tool ? drawNames.get(state.tool) ?? null : null);
  }

  /** Draw the frame again (menus, tabs, tool strip, status) when something they show changed. */
  let menuKey = "";
  function refreshMenus(force = false): void {
    if (!app || drawing) return;
    const key = JSON.stringify(circuitState()) + JSON.stringify(settings);
    if (key === menuKey && !force) return;
    menuKey = key;
    app.refresh();
  }

  /** After an edit: the inspector's properties, then the frame's tab marks, title, menus, autosave and recovery. */
  function edited(d: CircuitDocument = doc): void {
    inspector.refreshProperties(true);
    if (app) app.edited(d);
  }

  /** Close a tab, offering to save its changes first. The last tab can close too: the window then shows its welcome screen. */
  async function closeDocument(d: CircuitDocument): Promise<void> {
    if (await circuit.close!(d)) app.removeDocument(d);
  }

  /** A document was read from a file or the library: it replaces an untouched empty tab, starts on the Terminal, and logs what it found. */
  function opened(d: CircuitDocument): void {
    const current = app.active();
    if (current?.isBlank) app.removeDocument(current);
    // a newly opened circuit starts on the terminal, with no command history
    selectTab("terminal");
    app.terminal.clearHistory();
    if (d.model.loadError) return note(`Couldn't read the circuit: ${d.model.loadError}`, "error", d);
    // every warning goes to the log; the status bar shows the first
    const warnings = d.model.circuit.warnings;
    for (const w of warnings) d.messages.add("warning", w);
    if (warnings.length) flash(warnings.length === 1 ? warnings[0] : `${warnings[0]} ${warnings.length - 1} more in Messages.`);
  }

  const host: CircuitDocumentsHost = {
    library, desktop: desktop ?? null, version: `${forgeApp.identity.name} ${VERSION}`,
    documents: openDocs,
    add: (d) => app.addDocument(d),
    note: (message, kind, d) => note(message, kind, d),
    opened,
    beforeSave: () => canvas.cancelGesture(),
    dispose: (d) => {
      d.model.pauseClock();
      d.model.clearScopes();
    },
  };
  const circuit = circuitDocuments(host);

  let clipboard: string | null = null;
  // A field where text is typed, and whether something was typed in it since it took focus or was
  // last committed (Enter, leaving it, a console command run): only then do undo and redo act on its
  // text; otherwise on the circuit (a checkbox just ticked, the console prompt after a command)
  const { isTextEntry } = createTextInputState();
  const grid = () => gridSize(doc.model);
  const sel = () => doc.model.selection;

  // ===================================================================================================================
  // COMMAND DISPATCH                                                                      @anchor main.command-dispatch
  // Every menu, tool-strip and key command NodeForge runs itself (the frame runs FRAME_ACTIONS).
  // ===================================================================================================================

  async function run(id: string, fromConsole = false): Promise<void> {
    const consoleSelection = window.getSelection();
    if ((id === "edit.copy" || id === "edit.cut") && consoleSelection && !consoleSelection.isCollapsed && $("terminal-pane").contains(consoleSelection.anchorNode)) {
      document.execCommand("copy");
      return;
    }
    if (!fromConsole && (id === "view.zoomIn" || id === "view.zoomOut") && $("terminal-pane").contains(document.activeElement)) {
      app.terminal.zoom(id === "view.zoomIn" ? 1 : -1);
      return;
    }
    // no tabs: only commands that open a circuit or change app options
    if (!openDocs().length && !availableWithoutDocument(id)) return;
    if (id.startsWith("view.temperature.")) {
      updateSettings({ temperatureUnit: id.slice(17).toUpperCase() as Settings["temperatureUnit"] });
      if (openDocs().length) inspector.setModel(doc.model);
      return;
    }
    if (id === "view.symbols.us" || id === "view.symbols.iec") {
      updateSettings({ symbolStyle: id.slice(13) as Settings["symbolStyle"] });
      return;
    }
    const switched = SWITCHES[id];
    if (switched) {
      const key = switched;
      if (key === "backgroundAnalysis") return analysis.setEnabled(!settings.backgroundAnalysis);
      updateSettings({ [key]: !settings[key] } as Partial<Settings>);
      if (key === "showValues") doc.model.labelLayout = null;
      return;
    }
    if (id === "view.current.electron") return updateSettings({ conventionalCurrent: !settings.conventionalCurrent });
    if (id === "view.current.steady-arrows") return updateSettings({ currentSteadyArrows: !settings.currentSteadyArrows });
    if (id === "view.current.steady-band") return updateSettings({ currentSteadyBand: !settings.currentSteadyBand });
    if (id === "view.current.dots" || id === "view.current.arrows" || id === "view.current.squares") {
      const shape = currentShape(id.slice("view.current.".length));
      if (shape) updateSettings({ currentShape: shape });
      return;
    }
    if (id === "sim.solver.nodeforge" || id === "sim.solver.circuitjs") {
      updateSettings({ solver: id === "sim.solver.nodeforge" ? "nodeforge" : "circuitjs" });
      inspector.setModel(doc.model);
      return;
    }
    // Export… writes the schematic with the circuit's options; the others open the export window first. The status bar says
    // what was written, or why not
    if (id === "file.export" || id === "file.exportOptions" || id === "file.export-selection-image") {
      try {
        const { lines = [] } = await exportImage(null, id === "file.export-selection-image", id !== "file.export");
        note(lines.join(" "));
      } catch (error) {
        note(error instanceof Error ? error.message : String(error), "error");
      }
      return;
    }
    // menu items the console does: run there, where the result (or why not) shows
    const consoleLine = { "file.export-nfg": "export nfg", "file.export-xml": "export xml", "file.export-text": "export txt", "file.export-spice": "export spice", "sim.power": "power" }[id];
    if (consoleLine) {
      selectTab("terminal");
      await app.terminal.run(consoleLine);
      return;
    }
    const example = menuBar.exampleFile.get(id);
    if (example) return openLibraryCircuit(example);
    // Draw › <part> from the menus; tool:<class> from the toolbar and the part keys
    const placed = menuBar.toolClass.get(id) ?? (id.startsWith("tool:") ? id.slice(5) : null);
    if (placed) {
      const name = placed;
      const cls = classForName(name) ?? (name.startsWith("CustomCompositeElm:") ? CustomCompositeElm : undefined);
      if (!cls) return note(`${drawNames.get(name) ?? name}: unsupported component`, "error");
      canvas.setTool({ kind: "place", cls, className: name });
      return;
    }
    // focus in the terminal's text (not its prompt): select all and paste stay with the terminal
    const terminalPane = $("terminal-pane");
    if (!fromConsole && /^edit\.(selectAll|paste)$/.test(id) && terminalPane.contains(document.activeElement)) {
      const prompt = terminalPane.querySelector("input");
      if (id === "edit.paste") {
        if (prompt && !prompt.readOnly) { prompt.focus(); document.execCommand("paste"); }
      } else {
        // the prompt's text while one is typed there, otherwise the transcript, also while a command runs
        app.terminal.selectAll();
      }
      return;
    }
    // text fields keep the usual editing keys: cut, copy, paste and select all whenever one has the focus
    if (!fromConsole && isTextEntry(document.activeElement) && /^edit\.(cut|copy|paste|selectAll)$/.test(id)) {
      document.execCommand(id === "edit.selectAll" ? "selectAll" : id.slice(5));
      return;
    }
    // the welcome screen: Cut, Copy, Paste, Delete and Select all act only on text, never on the blank sheet behind it
    if (!openDocs().length && /^edit\./.test(id)) return;
    const m = doc.model;
    switch (id) {
      case "edit.undo":
        canvas.cancelGesture();
        doc.undo();
        edited();
        inspector.setModel(doc.model);
        break;
      case "edit.redo":
        canvas.cancelGesture();
        doc.redo();
        edited();
        inspector.setModel(doc.model);
        break;
      case "edit.copy":
      case "edit.cut": {
        const text = copySelection(m);
        if (!text) break;
        clipboard = text;
        navigator.clipboard?.writeText(text).catch(() => {});
        if (id === "edit.cut") {
          doc.edit(() => deleteSelection(m));
          edited();
        }
        break;
      }
      case "edit.paste": {
        let text = clipboard;
        try {
          const sys = await navigator.clipboard?.readText();
          if (sys && /^\s*(\$|<cir|[a-zA-Z0-9]+ -?\d+ -?\d+ -?\d+ -?\d+ -?\d+)/.test(sys)) text = sys;
        } catch {
          // no permission: use our own clipboard
        }
        if (!text) break;
        const [dx, dy] = pasteOffset(text, canvas.mouseWorld, grid());
        doc.edit(() => pasteText(m, text!, dx, dy));
        canvas.setTool({ kind: "select" });
        edited();
        break;
      }
      case "edit.duplicate": {
        const text = copySelection(m);
        if (!text) break;
        doc.edit(() => pasteText(m, text, grid() * 2, grid() * 2));
        edited();
        break;
      }
      case "edit.delete":
        if (!sel().size) break;
        doc.edit(() => deleteSelection(m));
        edited();
        break;
      case "edit.selectAll":
        sel().clear();
        for (const e of m.circuit.elements) sel().add(e);
        refreshStatus(true);
        refreshMenus();
        break;
      case "edit.rotate-cw":
      case "edit.rotate-ccw":
        if (!sel().size) break;
        doc.edit(() => rotateSelection(m, id === "edit.rotate-cw", grid()));
        edited();
        break;
      case "edit.flip-h":
      case "edit.flip-v":
        if (!sel().size) break;
        doc.edit(() => flipSelection(m, id === "edit.flip-h", grid()));
        edited();
        break;
      case "edit.properties":
        if (m.selected) {
          updateSettings({ showInspector: true });
          inspector.focusProperties();
        }
        break;
      case "draw.select":
        canvas.setTool({ kind: "select" });
        break;
      // sweep scopes follow the circuit: Run and Reset run their sweeps again
      case "sim.toggle":
        m.running = !m.running;
        if (m.running) m.rerunSweeps();
        break;
      case "sim.start": m.running = true; m.rerunSweeps(); break;
      case "sim.pause": m.running = false; break;
      case "sim.step":
        if (!m.running) m.step();
        break;
      case "sim.reset":
        m.reset();
        m.rerunSweeps();
        break;
      case "sim.recommend":
        await analysis.recommend();
        break;
      case "models.library":
        openModelLibrary();
        break;
      case "sim.operating-point": {
        let method: string | null = null;
        doc.edit(() => (method = m.findOperatingPoint()));
        edited();
        if (method) note(`DC operating point found${method === "newton" ? "" : ` (${method})`}. Simulation time reset to 0.`);
        else note("No DC operating point found. The circuit may not have a stable equilibrium.", "warning");
        break;
      }
      case "view.zoomIn":
        canvas.zoom(1.25);
        break;
      case "view.zoomOut":
        canvas.zoom(0.8);
        break;
      case "view.fit":
        canvas.zoomToFit();
        break;
      case "view.actualSize":
        canvas.zoomTo(1);
        break;
      case "scopes.add":
        if (m.selected) addScope(m.selected);
        break;
      case "scopes.clear":
        doc.edit(() => m.clearScopes()); edited();
        break;
      case "scopes.stack":
        doc.edit(() => m.stackScopes()); edited();
        break;
      case "scopes.unstack":
        doc.edit(() => m.unstackScopes()); edited();
        break;
      case "scopes.combine":
        doc.edit(() => m.combineScopes()); edited();
        break;
      case "scopes.separate":
        doc.edit(() => m.separateScopes()); edited();
        break;
    }
    refreshStatus(true);
  }

  /** A library circuit as a tab. */
  async function openLibraryCircuit(file: string): Promise<void> {
    try {
      const text = await loadText(`circuits/${file}`);
      const d = new CircuitDocument(text, { name: file, title: library.titles.get(file) ?? null, sample: true });
      opened(d);
      app.addDocument(d);
    } catch (err) {
      note((err as Error).message, "error");
    }
  }

  // ===================================================================================================================
  // BACKGROUND ANALYSIS                                                                @anchor main.background-analysis
  // Recommended settings (background-analysis.ts); the console's analyse command shares its key and input.
  // ===================================================================================================================

  const analysis = createBackgroundAnalysis({
    documents: openDocs,
    active: () => doc,
    scopesWidthPx: () => scopesPane.canvas.clientWidth,
    setRecommendState: (state) => inspector.setRecommendState(state),
    applied: (d) => { inspector.setModel(d.model); edited(); },
    note: (message, kind, d) => note(message, kind, d),
  });

  // ===================================================================================================================
  // PART AND SCOPE MENUS                                                                          @anchor main.menus
  // The part and empty-sheet menus; the scope menus are scope-menus.ts.
  // ===================================================================================================================

  const scopeMenus = createScopeMenus({
    active: () => doc,
    edited: () => edited(),
    fitView: () => run("view.fit"),
    selectTab: (name) => selectTab(name),
    audio: scopeAudio,
    lastAudio,
    audioTrace,
    listenTo,
  });

  function addScope(elm: CircuitElm): void {
    let s: ScopeRuntime | null = null;
    doc.edit(() => { s = doc.model.addScope(elm); });
    edited();
    if (!s) return;
    updateSettings({ showBottomPanel: true });
    selectTab("scopes");
  }

  function partMenu(x: number, y: number, elm: CircuitElm | null): void {
    const m = doc.model;
    const k = (key: string) => displayKey(key);
    // a menu command's label and key, as the menus show them
    const entry = (id: string) => { const { label, key, hint } = menuCommand(id); return { label, key: key ? k(key) : hint ? k(hint) : undefined }; };
    if (!elm) {
      // the empty sheet: the shell's workspace menu, ending with the circuit's own section
      showContextMenu(x, y, workspaceMenu({
        edit: [{ ...entry("edit.paste"), action: () => run("edit.paste") }, { ...entry("edit.selectAll"), action: () => run("edit.selectAll") }],
        view: [{ ...entry("view.fit"), action: () => run("view.fit") }],
        project: () => { updateSettings({ showInspector: true }); inspector.reveal("circuit"); },
      }));
      return;
    }
    const many = m.selection.size > 1;
    // a scope on the sheet: its scope settings
    const sheet = !many && elm instanceof ScopeElm ? m.sheetScopes.get(elm) : undefined;
    if (sheet) return scopeMenus.scopeMenu(x, y, sheet, elm as ScopeElm);
    const items: MenuEntry[] = [
      { label: many ? `${m.selection.size} parts selected` : [m.designator(elm), m.kindName(elm)].filter(Boolean).join("  "), header: true },
    ];
    if (!many) {
      if (elm instanceof SwitchElm) items.push({ label: "Toggle switch", action: () => { doc.edit(() => doc.model.toggle(elm)); edited(); } });
      items.push({ label: "View in scope", action: elm.isPlaceholder() ? undefined : () => addScope(elm) });
      // a source: a DC sweep of it, as a command to edit (range, step, what to plot)
      if (elm instanceof VoltageElm || elm instanceof CurrentElm) {
        const name = m.designator(elm);
        if (name) items.push({ label: "DC sweep…", action: () => {
          const now = elm instanceof VoltageElm ? elm.maxVoltage + elm.bias : elm.currentValue;
          const hi = now ? Math.abs(now) * 2 : 10, unit = elm instanceof VoltageElm ? "" : "A";
          selectTab("terminal");
          app.terminal.prefill(`dcsweep ${name} 0 ${si(hi, unit)} ${si(hi / 100, unit)} I(${name})`);
        } });
        if (name) items.push({ label: "AC sweep…", action: () => {
          selectTab("terminal");
          app.terminal.prefill(`ac ${name} 10 1Meg V(${name})`);
        } });
      }
      // display switches (Show current value, Show voltage value…), ticked when on
      const switches = shownFields(elm).map(([n, ei]) => ({ n, ei, pres: presentField(elm, ei, unitForEditName) })).filter(({ ei, pres }) => isDisplaySwitch(ei, pres));
      if (switches.length) items.push({ separator: true, label: "" }, ...switches.map(({ n, ei, pres }) => ({
        label: pres.label, title: pres.hint, checked: ei.checked,
        action: () => { doc.edit(() => setEditInput(elm, n, { value: ei.value, checked: !ei.checked, selected: ei.selected, text: ei.text })); edited(); },
      })));
      m.scopes.forEach((s, i) => items.push({ label: `Add to scope ${i + 1}`, action: elm.isPlaceholder() ? undefined : () => { doc.edit(() => m.addToScope(s, elm)); edited(); } }));
    }
    // the shell's part menu: the part's own actions, editing, placing, then Properties…
    showContextMenu(x, y, shellPartMenu({
      actions: items,
      edit: [
        { ...entry("edit.cut"), action: () => run("edit.cut") },
        { ...entry("edit.copy"), action: () => run("edit.copy") },
        { ...entry("edit.duplicate"), action: () => run("edit.duplicate") },
        { ...entry("edit.delete"), action: () => run("edit.delete") },
      ],
      arrange: [
        { ...entry("edit.rotate-cw"), action: () => run("edit.rotate-cw") },
        { ...entry("edit.rotate-ccw"), action: () => run("edit.rotate-ccw") },
        { label: "Flip horizontal", action: () => run("edit.flip-h") },
        { label: "Flip vertical", action: () => run("edit.flip-v") },
      ],
      properties: many ? undefined : () => run("edit.properties"),
    }));
  }

  /** The `scope` command's list, info and remove (the shell's) over this window's open circuit. */
  const scopeKind = (s: ScopeRuntime) => (s.isXY ? "X-Y plot" : s.has(ScopeFlag.fft) ? "FFT spectrum" : "Time plot");
  const scopeTraces = (s: ScopeRuntime) => s.visibleTraces.map((t) => [doc.model.designator(t.elm) ?? doc.model.kindName(t.elm), traceLabel(s, t)]);
  bindScopeCommand<ScopeRuntime>({
    scopes: () => (openDocs().length ? doc.model.scopes : []),
    detail: (s) => [scopeKind(s), ...scopeTraces(s).map(([, quantity], i) => `${i + 1} ${quantity}`)].join(", "),
    info: (s) => [
      scopeKind(s),
      ...triggerRows(s).map(([label, value]) => ({ type: "entry" as const, label, comment: value })),
      ...scopeTraces(s).map(([part, quantity], i) => ({ type: "numbered" as const, number: i + 1, label: part, comment: quantity })),
    ],
    remove: (s) => {
      if (scopeAudio.listeningScope === s) scopeAudio.stop();
      doc.edit(() => doc.model.removeScope(s.id)); edited();
    },
    run: async (words) => await consoleCommand("scope", words.join(" ")) ?? { lines: [] },
  });

  /** The `part` command (and the workspace's list, info and select of parts) over this window's open circuit. */
  bindPartCommand<CircuitElm>({
    parts: () => (openDocs().length ? partsForList(doc.model, "") : []),
    name: (elm) => doc.model.designator(elm) ?? "?",
    kind: (elm) => doc.model.kindName(elm),
    selected: () => (doc.model.selection.size === 1 ? [...doc.model.selection][0] as CircuitElm : null),
    info: (elm) => {
      const { lines = [], tables = [] } = formatPartInfo(doc.model.infoLines(elm));
      return [...lines, ...tables.flatMap((table) => table.rows.map(([label, comment]) => ({ type: "entry" as const, label, comment })))];
    },
    select: (elm) => { doc.model.selection.clear(); doc.model.selection.add(elm); refreshMenus(); },
  });

  // ===================================================================================================================
  // IMAGE AND TEXT EXPORT                                                                        @anchor main.export
  // The schematic as an image and the Terminal's text files (circuit-export.ts).
  // ===================================================================================================================

  const { exportImage, exportText } = createCircuitExport({ active: () => doc, documents: openDocs });

  // ===================================================================================================================
  // CONSOLE COMMANDS                                                                            @anchor main.console
  // The Terminal's commands; the sweeps, power report, models and tools are console-analyses.ts.
  // ===================================================================================================================

  const { dcSweepCommand, acSweepCommand, stepSweepCommand, powerCommand, consoleModels, consoleTool } = createConsoleAnalyses({
    active: () => doc,
    edited: () => { edited(); inspector.setModel(doc.model); },
    selectTab: (name) => selectTab(name),
  });

  /**
   * NodeForge's Terminal commands (createApp's `command` hook), after the frame has checked the name and syntax: null leaves the
   * command to the frame, which runs help, clear and the shared commands (new, open, save, close, recent, settings, panel…).
   */
  async function consoleCommand(name: string, rest: string, signal?: AbortSignal): Promise<ConsoleResult | null> {
    let [command, ...args] = tokenizeConsole(`${name} ${rest}`.trim());
    // plot's verbs on an existing scope (plot trigger 1 rising, plot V(R1) in 2) run as the scope command's
    if (command === "plot") {
      const designators = new Set(doc.model.circuit.elements.map((e) => doc.model.designator(e)?.toLowerCase()));
      const alias = plotToScope(args, (name) => designators.has(name.toLowerCase()));
      if (alias) [command, ...args] = alias;
    }
    const arg = args.join(" ");
    const spec = nodeforgeRuntime.commands.find((entry) => entry.name === command);
    const switchStatus = (label: string, before: boolean, after: boolean): string =>
      before === after ? `${label[0].toUpperCase()}${label.slice(1)} is already ${after ? "on" : "off"}.` : `${label[0].toUpperCase()}${label.slice(1)} ${after ? "enabled" : "disabled"}.`;
    const sliderHelp = () => commandHelp("slider");
    if (!spec) return null;
    const noCircuit = openDocs().length === 0;
    if (noCircuit && !availableWithoutCircuit(command, arg) && !(command === "scope" && (!arg || args[0] === "help")))
      return { lines: ["Open a circuit first."] };
    if (command === "scope" && (!arg || args[0] === "help")) return commandHelp(args[1] ? `scope ${args[1]}` : "scope", noCircuit);
    if (!spec.args.test(arg)) return invalidUsage(spec);
    if (command === "slider" && arg === "help") return sliderHelp();
    const tabResult = await consoleTabCommand(command, arg, {
      documents: openDocs, activeDocument: () => doc, activate: (d) => app.activate(d), close: closeDocument,
      documentNoun: forgeApp.document.noun,
    });
    if (tabResult) return tabResult;
    // the shell's shared commands (new, open, recent, save, close, settings, panel, version…) are the frame's;
    // NodeForge's further forms (open <file>, save as <name>, zoom <percent>, zoom alone) are handled below
    const extended = (command === "open" && !!arg) || (command === "save" && args.length > 1) || (command === "zoom" && (!arg || arg.endsWith("%")));
    // Undo, Redo and Zoom in or out typed in the Terminal act on the circuit, though the focus is in the Terminal
    if (command === "undo" || command === "redo") { await run(`edit.${command}`, true); return { lines: [] }; }
    if (command === "zoom" && (arg === "in" || arg === "out")) { await run(arg === "in" ? "view.zoomIn" : "view.zoomOut", true); return { lines: [] }; }
    if (!extended && SHARED.some((entry) => entry.spec.name === command)) return null;
    // the workspace's list, info, select and remove, over parts and scopes
    const workspace = WORKSPACE.run(command, arg, signal);
    if (workspace) return workspace;
    if (command === "status") {
      if (!openDocs().length) return { lines: ["No circuit open."] };
      const m = doc.model;
      return { tables: [{ headers: [], rows: [
        ["Circuit", doc.displayTitle], ["State", m.sim.stopMessage ? "Stopped" : m.running ? "Running" : "Paused"],
        ["Time", si(m.sim.t, "s", true, 4)], ["Solver", settings.solver === "nodeforge" ? "NodeForge" : "CircuitJS"],
        ["Relative tolerance", `${Number((settings.relTol * 100).toPrecision(6))}%${settings.solver === "circuitjs" ? " (inactive)" : ""}`],
        ["Maximum time step", si(m.sim.maxTimeStep, "s", true)], ["Simulation speed", `${Number(m.speedRatio.toPrecision(6))}×`],
        ...(m.sim.stopMessage ? [["Stopped because", m.sim.stopMessage]] : []),
      ] }] };
    }
    if (command === "run" && args[0] === "for") {
      if (!openDocs().length) return { lines: ["Open a circuit first."] };
      const duration = scopeQuantity(args[1], "s", true);
      const target = doc, revision = target.revision, sim = target.model.sim, solver = settings.solver, relTol = settings.relTol;
      const elapsed = await runFor(target.model, duration, signal, () => doc === target && target.revision === revision && target.model.sim === sim && settings.solver === solver && settings.relTol === relTol);
      return { lines: [`Advanced ${si(elapsed, "s", true, 6)}. Paused at ${si(target.model.sim.t, "s", true, 6)}.`] };
    }
    if (spec.action && !openDocs().length && command !== "new") return { lines: ["Open a circuit first."] };
    if (spec?.action) { await run(spec.action, true); return { lines: command === "run" ? ["Simulation running."] : command === "pause" ? ["Simulation paused."] : command === "reset" ? ["Simulation reset."] : [] }; }
    if (command === "open") {
      if (library.titles.has(arg)) await openLibraryCircuit(arg);
      else if (desktop) {
        // an open circuit comes to the front, any other is read from its path
        const open = openDocs().find((d) => d.path === arg);
        const d = open ?? await circuit.open(arg);
        if (open) app.activate(open);
        else if (d) app.addDocument(d);
      } else return { lines: ["That is not a bundled circuit. Use open without a path to choose a local file."] };
      return { lines: [] };
    }
    if (command === "models") return await consoleModels(args, signal);
    if (command === "analyse" && args[0] === "auto") {
      const before = settings.backgroundAnalysis;
      if (args[1]) analysis.setEnabled(args[1] === "on");
      return { lines: [args[1] ? switchStatus("automatic analysis", before, settings.backgroundAnalysis) : `Automatic analysis is ${settings.backgroundAnalysis ? "on" : "off"}.`] };
    }
    if (command === "scope" && args[0] === "linked") {
      const before = settings.linkedReadout;
      if (args[1]) updateSettings({ linkedReadout: args[1] === "on" });
      return { lines: [args[1] ? switchStatus("linked scope readout", before, settings.linkedReadout) : `Linked scope readout is ${settings.linkedReadout ? "on" : "off"}.`] };
    }
    if (command === "switch") {
      const part = partNamed(doc.model, args[0]);
      if (!(part instanceof SwitchElm)) throw new Error("This component is not a switch or logic input.");
      if (args[1] !== "status") {
        const change = prepareSwitch(doc.model, part, args[1]);
        doc.edit(change); edited();
      }
      return { lines: [`${args[0]}: ${switchState(part)}.`] };
    }
    if (["delete", "duplicate", "rotate"].includes(command)) {
      const elm = partNamed(doc.model, arg);
      canvas.cancelGesture();
      doc.model.selection.clear();
      doc.model.selection.add(elm);
      await run(command === "rotate" ? "edit.rotate-cw" : `edit.${command}`, true);
      inspector.refreshProperties(true);
      return { lines: [`${command === "delete" ? "Deleted" : command === "duplicate" ? "Duplicated" : "Rotated"} ${arg}${command === "rotate" ? " 90° clockwise" : ""}.`] };
    }
    if (command === "slider") {
      if (!args.length) {
        return { lines: doc.model.sliders.length ? [] : ["No adjustable sliders."],
          tables: doc.model.sliders.length ? [{ headers: ["Part", "Property", "Minimum", "Maximum", "Value", "Step"], rows: doc.model.sliders.map((s) => {
            const field = sliderFields(s.elm).find((f) => f.index === s.adj.editItem);
            const unit = field?.unit ?? "";
            return [doc.model.designator(s.elm) ?? doc.model.kindName(s.elm), field?.name ?? s.adj.label,
              si(s.adj.minValue, unit), si(s.adj.maxValue, unit), field ? si(field.value, unit) : doc.model.sliderValueText(s), si(s.adj.step, unit)];
          }) }] : [] };
      }
      if (args[0] === "remove") {
        if (args.length < 3) return sliderHelp();
        const e = partNamed(doc.model, args[1]);
        const field = sliderFieldNamed(e, args.slice(2).join(" "));
        doc.edit(() => removeSlider(doc.model, e, field));
        edited(); inspector.setModel(doc.model);
        return { lines: [`Removed ${args[1]} ${field.name} slider.`] };
      }
      if (args.length < 6) return sliderHelp();
      const e = partNamed(doc.model, args[0]);
      const field = sliderFieldNamed(e, args.slice(1, -4).join(" "));
      const [min, max, value, step] = sliderNumbers(field, args.slice(-4));
      const before = doc.model.snapshot();
      try { doc.edit(() => configureSlider(doc.model, e, field, min, max, value, step)); }
      catch (error) { doc.model.restore(before); inspector.setModel(doc.model); throw error; }
      edited(); inspector.setModel(doc.model);
      return { lines: [`${args[0]} ${field.name} slider set to ${doc.model.sliderValueText(doc.model.sliders.find((s) => s.elm === e && s.adj.editItem === field.index)!)}.`] };
    }
    if (command === "model" && args[1]?.toLowerCase() === "save") {
      // model PART save NAME: a custom model kept in the library, the part put on it
      const e = partNamed(doc.model, args[0]);
      if (!doc.model.isCustomModel(e)) throw new Error("Only a custom model can be saved. Use model PART custom first.");
      const name = args.slice(2).join(" ");
      const card = doc.model.modelCard(e);
      const problem = card ? await saveCustomModel(card, name) : "This part has no model card.";
      if (problem) throw new Error(problem);
      doc.edit(() => doc.model.setSpiceModel(e, name)); edited(); inspector.setModel(doc.model);
      return { lines: [`Saved ${name} to the model library.`] };
    }
    if (command === "set" && args.length === 1) {
      const e = partNamed(doc.model, args[0]);
      const props = settableProperties(e, doc.model);
      return { lines: [props.length ? `${doc.model.designator(e)}: ${props.map(settableName).join(", ")}` : `${doc.model.designator(e)} has no editable properties.`] };
    }
    if (command === "set" || command === "model" || (command === "tolerance" && args.length === 2)) {
      const e = partNamed(doc.model, args[0]);
      const change = command === "set" ? prepareProperty(e, args.slice(1), doc.model) : command === "model" ? prepareModel(doc.model, e, args.slice(1)) : prepareTolerance(e, args[1]);
      const before = doc.model.snapshot();
      try { doc.edit(change); } catch (error) { doc.model.restore(before); inspector.setModel(doc.model); throw error; }
      edited(); inspector.setModel(doc.model);
      return { lines: [] };
    }
    if (command === "save") {
      const name = args.slice(1).join(" ");
      if (name && /[/\\]/.test(name)) throw new Error("Use a filename, not a path; the save dialog chooses the folder.");
      const oldName = doc.name;
      if (name) doc.name = name;
      if (!desktop) {
        stampMeta(doc, host.version);
        const { text, format } = doc.model.serialize("nfg");
        const filename = withoutCircuitExtension(doc.name) + ".nfg";
        doc.name = oldName;
        // (a circuit with parts only the text format keeps comes back as text: not an .nfg file)
        if (format !== "nfg") throw new Error("This circuit has parts that only CircuitJS text can keep. Export it with export txt.");
        return { download: { name: filename, text } };
      }
      const as = args[0] === "as";
      await circuit.save!(doc, as, as ? "saveAs" : "save");
      const saved = !doc.dirty;
      if (!saved) doc.name = oldName;
      else app.edited(doc);
      return { lines: [saved ? "Saved." : "Save cancelled or failed."] };
    }
    if (command === "export" && /^(png|jpeg|svg|image)\b/.test(arg)) {
      return exportImage(args[0] === "image" ? null : args[0] as ImageFormat, args[1] === "selection", false);
    }
    if (command === "export" || command === "spice") {
      const spice = command === "spice" || arg === "spice";
      const kind = spice ? "spice" : arg === "nfg" ? "nfg" : arg === "txt" ? "txt" : "xml";
      doc.model.serialize("xml"); // Synchronize edited settings before exporting.
      const net = spice ? toSpice(doc.model.circuit) : null;
      if (net?.unsupported.length) throw new Error(`SPICE export does not support: ${net.unsupported.join(", ")}`);
      if (kind === "nfg") stampMeta(doc, host.version);
      const wanted: CircuitFormat = kind === "nfg" ? "nfg" : kind === "txt" ? "text" : "xml";
      const written = net ? null : doc.model.serialize(wanted);
      // a format that can't keep the circuit is refused, never written under another format's name
      if (written && written.format !== wanted) {
        throw new Error(wanted === "text"
          ? "The CircuitJS text format can't keep this circuit's settings. Export it as xml or nfg."
          : "This circuit has parts that only CircuitJS text can keep. Export it with export txt.");
      }
      const text = net?.text ?? written!.text;
      if (command === "spice") return { lines: text.trimEnd().split("\n") };
      const name = doc.name.replace(/\.[^.]+$/, "") + (spice ? ".cir" : `.${kind}`);
      if (!desktop) return { download: { name, text } };
      if (kind === "nfg") {
        // a circuit file is saved, never exported
        const path = await desktop.saveDialog(name, kind);
        if (!path) return { lines: ["Export cancelled."] };
        await desktop.writeFile(path, text);
        return { lines: [`Exported ${name}.`] };
      }
      return exportText(name, kind, text);
    }
    if (command === "compare" || (command === "accuracy" && (!arg || arg === "check"))) {
      if (!openDocs().length) throw new Error("Open a circuit first.");
      if (!desktop) return { lines: ["Comparison with ngspice requires the desktop app. No comparison was run."] };
      const cancel = () => desktop?.cancelChecks();
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        const output = await desktop.verifyCircuit(doc.model.serialize("xml").text, settings.solver === "nodeforge", settings.relTol);
        if (signal?.aborted) throw new Error("Cancelled.");
        return formatVerification(output);
      } finally { signal?.removeEventListener("abort", cancel); }
    }
    if (command === "bench" || command === "montecarlo") {
      const count = Number(arg || (command === "bench" ? 4000 : 20));
      const max = command === "bench" ? 1000000 : 200;
      if (!Number.isInteger(count) || count < 1 || count > max) throw new Error(`${command}: use an integer from 1 to ${max}`);
      return await consoleTool(command, count, signal);
    }
    if (command === "analyse") {
      const target = doc, key = analysisKey(target);
      const worker = new Analyzer();
      const cancel = () => worker.cancel();
      signal?.addEventListener("abort", cancel, { once: true });
      let rec: Recommendation;
      try { rec = await worker.run(analysisInput(target.model)); } finally { signal?.removeEventListener("abort", cancel); worker.dispose(); }
      if (signal?.aborted) throw new Error("Cancelled.");
      if (target !== doc || key !== analysisKey(target)) throw new Error("Circuit changed during analysis; run the command again.");
      if (arg === "apply") analysis.apply(target, rec);
      return { lines: [...rec.findings,
        `Maximum time step: ${si(rec.timeStep, "s", true)}`, `Simulation speed: ${Number(rec.speedRatio.toPrecision(4))}×`, ...(rec.relTol === null ? [] : [`Relative tolerance: ${rec.relTol * 100}%`]),
        ...(arg === "apply" ? ["Recommended settings applied."] : ["Use analyse apply to apply these settings."])] };
    }
    if (command === "step") { const n = Number(args[0] ?? 1); if (!Number.isInteger(n) || n < 1 || n > 1000) return { lines: ["step: use an integer from 1 to 1000"] }; doc.model.running = false; for (let i = 0; i < n; i++) doc.model.step(); return { lines: [`Advanced ${n} time step${n === 1 ? "" : "s"}.`] }; }
    if (command === "op") { await run("sim.operating-point"); return { lines: [] }; }
    if (command === "solver" && !arg) return { lines: [`Solver: ${settings.solver === "nodeforge" ? "NodeForge" : "CircuitJS"}.`] };
    if (command === "solver" && (arg === "nodeforge" || arg === "accurate" || arg === "circuitjs")) {
      // ("accurate": the NodeForge engine's name before it had one)
      const want = arg === "circuitjs" ? "circuitjs" : "nodeforge";
      if (settings.solver !== want) await run(`solver.${want}`);
      return { lines: [`${want === "nodeforge" ? "NodeForge" : "CircuitJS"} solver selected.`] };
    }
    if (command === "accuracy" || command === "reltol") {
      if (!arg) return { lines: [`Relative tolerance: ${Number((settings.relTol * 100).toPrecision(6))}%.`] };
      const value = Number(arg.replace("%", "")) / (arg.includes("%") ? 100 : 1);
      if (![0.001, 0.0001, 0.00001, 0.000001].some((choice) => Math.abs(choice - value) < choice * 1e-9)) return { lines: ["Unsupported relative tolerance. Type help reltol for available values."] };
      const percent = (tolerance: number) => `${Number((tolerance * 100).toPrecision(6))}%`;
      const before = percent(settings.relTol);
      updateSettings({ relTol: value }); return { lines: [setReply("relative tolerance", before, percent(settings.relTol))] };
    }
    if (command === "temp") {
      if (!arg) return { lines: [`Temperature: ${formatTemperature(doc.model.circuit.options.temperature)}.`] };
      const unit = arg.match(/^unit\s+(?:°?([CFK])|celsius|fahrenheit|kelvin)$/i);
      if (unit) {
        const key = (unit[1] ?? arg.trim().split(/\s+/)[1][0]).toUpperCase() as Settings["temperatureUnit"];
        updateSettings({ temperatureUnit: key });
        if (openDocs().length) inspector.setModel(doc.model);
        return { lines: [`Temperatures are shown in ${temperatureSymbol(key)}.`] };
      }
      const value = parseTemperature(arg);
      if (!Number.isFinite(value) || value <= -273.15) return { lines: [`temp: use a temperature above absolute zero, such as 85, 185F or 358K (a bare number is in ${temperatureSymbol()})`] };
      const before = formatTemperature(doc.model.circuit.options.temperature);
      doc.edit(() => doc.model.setTemperature(value)); edited(); inspector.setModel(doc.model); return { lines: [setReply("temperature", before, formatTemperature(value))] };
    }
    if (command === "maxstep") {
      if (!arg) return { lines: [`Maximum time step: ${si(doc.model.sim.maxTimeStep, "s", true)}.`] };
      const value = readValue(arg, "s");
      if (!Number.isFinite(value) || value <= 0) return { lines: ["maxstep: use a positive time such as 50ns"] };
      const before = si(doc.model.sim.maxTimeStep, "s");
      doc.edit(() => doc.model.setTimeStep(value)); edited(); inspector.setModel(doc.model); return { lines: [setReply("maximum time step", before, si(value, "s"))] };
    }
    if (command === "speed") {
      if (!arg) return { lines: [`Simulation speed: ${Number(doc.model.speedRatio.toPrecision(6))}×.`] };
      const value = Number(arg.replace(/[x×]$/i, ""));
      if (!Number.isFinite(value) || value < MIN_SPEED_RATIO || value > MAX_SPEED_RATIO) return { lines: [`speed: use ${MIN_SPEED_RATIO}x to ${MAX_SPEED_RATIO}x`] };
      const before = `${doc.model.speedRatio}x`;
      doc.edit(() => { doc.model.speedRatio = value; }); edited(); return { lines: [setReply("speed", before, `${value}x`)] };
    }
    if (command === "ramp") {
      const m = doc.model, now = () => m.circuit.options.startupRamp;
      if (arg) {
        const v = arg.toLowerCase() === "off" ? 0 : readValue(arg, "s");
        if (!(v >= 0)) return { lines: [`${arg}: not a time`] };
        doc.edit(() => m.setStartupRamp(v)); edited(); inspector.setModel(m);
      }
      return { lines: [now() > 0 ? `Start-up ramp: ${si(now(), "s", true)}.` : "Start-up ramp: off."] };
    }
    if (command === "selfheat") { const before = doc.model.circuit.options.selfHeating; doc.edit(() => doc.model.setSelfHeating(arg ? arg === "on" : !before)); edited(); inspector.setModel(doc.model); return { lines: [switchStatus("self-heating", before, doc.model.circuit.options.selfHeating)] }; }
    if (command === "tolerance") { const before = doc.model.tolerance.enabled; doc.edit(() => doc.model.setTolerance(arg ? arg === "on" : !before)); edited(); return { lines: [switchStatus("part tolerances", before, doc.model.tolerance.enabled)] }; }
    if (command === "seed") {
      if (!arg) return { lines: [`seed: ${doc.model.tolerance.seed}`] };
      const seed = arg === "new" ? newSeed() : Number(arg);
      if (!Number.isInteger(seed) || seed < 1 || seed > 99999) return { lines: ["seed: use 1–99999 or new"] };
      const before = String(doc.model.tolerance.seed);
      doc.edit(() => doc.model.setTolerance(doc.model.tolerance.enabled, seed)); edited(); return { lines: [setReply("seed", before, String(seed))] };
    }
    if (command === "zoom" && !arg) return { lines: [`Zoom: ${Number((canvas.viewport.scale * 100).toFixed(1))}%.`] };
    if (command === "zoom") { const value = Number(arg.replace(/%$/, "")) / 100; if (!Number.isFinite(value) || value <= 0) return { lines: ["zoom: use a positive percentage"] }; const zoomText = () => `${Number((canvas.viewport.scale * 100).toFixed(1))}%`; const before = zoomText(); canvas.zoomTo(value); return { lines: [setReply("zoom", before, zoomText())] }; }
    const displays: { name: string; key: "showCurrent" | "showVoltage" | "showValues" | "hoverCard" | "showWireJumps"; comment: string }[] = [
      { name: "Current", key: "showCurrent", comment: "animate current flow" },
      { name: "Voltage", key: "showVoltage", comment: "colour wires by voltage" },
      { name: "Values", key: "showValues", comment: "show part values" },
      { name: "Readout", key: "hoverCard", comment: "show the hover card beside the pointer" },
      { name: "Jumps", key: "showWireJumps", comment: "bridge unconnected conductor crossings" },
    ];
    if (command === "show") {
      if (args[0] === "current" && args[1]) {
        if (args[1] === "steady") {
          updateSettings({ currentSteadyBand: args[2] ? args[2] === "on" : !settings.currentSteadyBand });
          return { lines: [`Fast-current steady band ${settings.currentSteadyBand ? "on" : "off"}.`] };
        }
        if (args[1] === "direction") {
          updateSettings({ currentSteadyArrows: args[2] === "on" });
          return { lines: [`Steady direction arrows ${settings.currentSteadyArrows ? "on" : "off"}.`] };
        }
        const shape = currentShape(args[1]);
        if (shape) { const before = settings.currentShape; updateSettings({ currentShape: shape }); return { lines: [setReply("current marker shape", before, shape)] }; }
      }
      const display = displays.find((x) => x.name.toLowerCase() === args[0]?.toLowerCase());
      if (display && (args[1] === "on" || args[1] === "off")) { const before = settings[display.key]; updateSettings({ [display.key]: args[1] === "on" }); return { lines: [switchStatus(`${display.name.toLowerCase()} display`, before, settings[display.key])] }; }
      if (display) { const before = settings[display.key]; updateSettings({ [display.key]: !before }); return { lines: [switchStatus(`${display.name.toLowerCase()} display`, before, settings[display.key])] }; }
      return { lines: displays.map((x) => ({ type: "state" as const, on: settings[x.key], label: x.name, comment: x.comment })) };
    }
    if (command === "symbols") {
      const requested = arg.toLowerCase();
      const style = (requested === "eu" ? "iec" : requested === "ansi" ? "us" : requested) as Settings["symbolStyle"];
      updateSettings({ symbolStyle: style });
      return { lines: [`${style === "us" ? "ANSI" : "IEC"} symbols selected.`] };
    }
    if (command === "electron") { const before = !settings.conventionalCurrent; updateSettings({ conventionalCurrent: arg ? arg !== "on" : !settings.conventionalCurrent }); return { lines: [switchStatus("electron flow", before, !settings.conventionalCurrent)] }; }
    if (command === "health") return healthCommand(arg, health);
    if (command === "wheel" && (arg === "zoom" || arg === "auto")) { const before = settings.wheelZooms ? "zoom" : "auto"; updateSettings({ wheelZooms: arg === "zoom" }); return { lines: [setReply("wheel mode", before, arg)] }; }
    // plot <expression> [vs <expression>] / plot fft <expression>: a new scope of them
    if (command === "plot") {
      const fft = args[0]?.toLowerCase() === "fft";
      const parts = (fft ? args.slice(1) : args).join(" ").split(/\s+vs\s+/i);
      if (!parts[0] || parts.length > 2 || (fft && parts.length > 1)) return invalidUsage(spec);
      let traces: ScopeTrace[];
      try { traces = parts.map((p) => doc.model.traceFor(p)); } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
      // "Y vs X": X first, as X-Y plots it
      const ordered = parts.length === 2 ? [traces[1], traces[0]] : traces;
      let scope: ScopeRuntime | null = null;
      doc.edit(() => { scope = doc.model.addPlotScope(ordered, parts.length === 2 ? "xy" : fft ? "fft" : "time"); }); edited();
      const s = scope!, name = (t: ScopeTrace) => traceLabel(s, t);
      const what = parts.length === 2 ? `${name(ordered[1])} vs ${name(ordered[0])}` : `${fft ? "spectrum of " : ""}${name(ordered[0])}`;
      return { lines: [`Scope ${doc.model.scopes.indexOf(s) + 1}: ${what}.`] };
    }
    if (command === "scope") {
      if (["list", "info", "remove"].includes(args[0])) return SCOPE_COMMAND.run(arg, signal);
      const index = Number(args[1]) - 1;
      if (args[0] === "add" && args[1]) {
        const elm = doc.model.circuit.elements.find((e) => doc.model.designator(e)?.toLowerCase() === args[1].toLowerCase());
        if (!elm) return { lines: [`${args[1]}: no such part`] };
        let scope: ScopeRuntime | null | undefined;
        // a quantity: any the part offers (V, I, P, Vgs, Ic…)
        let trace: ScopeTrace | null = null;
        if (args[2]) {
          try { trace = doc.model.traceFor(`${args[2]}(${args[1]})`); } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
        }
        doc.edit(() => { scope = trace ? doc.model.addPlotScope([trace], "time") : doc.model.addScope(elm); }); edited();
        return { lines: [scope ? `scope ${doc.model.scopes.indexOf(scope) + 1} added` : "that part cannot be scoped"] };
      }
      const scope = doc.model.scopes[index];
      if (["span", "scale", "plot", "measure", "export", "trace"].includes(args[0])) {
        const target = numberedItem(doc.model.scopes, args[1], "Scope");
        if (args[0] === "span") {
          if (target.isXY || target.has(ScopeFlag.fft)) throw new Error("Time span requires a time plot.");
          const span = scopeQuantity(args[2], "s", true);
          if (span < doc.model.sim.maxTimeStep) throw new Error("Time span must be at least one maximum time step.");
          target.view.liveSpan = span;
          target.goLive();
          return { lines: [`Scope ${args[1]} time span set to ${si(span, "s", true)}.`] };
        }
        if (args[0] === "scale") {
          const automatic = target.isXY || target.has(ScopeFlag.fft) || target.view.autoY;
          if (!args[2]) return {
            lines: [`Vertical scale: ${automatic ? "automatic" : "manual"}.`],
            tables: automatic ? [] : [{ headers: ["Unit", "Per division", "Centre"],
              rows: [...target.view.scales].map(([unit, scale]) => [unit, si(scale.perDiv, unit, true), si(scale.center, unit, true)]) }],
          };
          if (target.isXY || target.has(ScopeFlag.fft)) throw new Error("Manual vertical scale requires a time plot.");
          if (args[2] === "auto") setAutoY(target, true);
          else {
            const unit = args[2];
            if (!target.visibleTraces.some((t) => t.unit === unit)) throw new Error(`No visible trace uses ${unit}.`);
            const perDiv = scopeQuantity(args[3], unit, true), center = scopeQuantity(args[4] ?? "0", unit);
            setAutoY(target, false);
            target.view.scales.set(unit, { perDiv, center });
          }
          return { lines: [`Scope ${args[1]} vertical scale updated.`] };
        }
        if (args[0] === "plot") {
          const change = preparePlot(target, args[2]);
          doc.edit(change); edited();
          return { lines: [`Scope ${args[1]} plot set to ${args[2]}.`] };
        }
        if (args[0] === "trace") {
          let trace: ScopeTrace;
          try { trace = doc.model.traceFor(args.slice(2).join(" ")); } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
          doc.edit(() => { target.addTrace(trace); target.reset(); }); edited();
          return { lines: [`Scope ${args[1]}: added ${traceLabel(target, trace)}.`] };
        }
        if (args[0] === "measure") {
          if (!args[2]) return { lines: MEASURES.map((m) => ({ type: "state" as const, on: measureOn(target, m.key), label: m.name, comment: "" })) };
          const measurement = MEASURES.find((m) => m.key === args[2])!;
          const enabled = args[3] === "on";
          doc.edit(() => setMeasure(target, measurement.key, enabled)); edited();
          return { lines: [`${measurement.name} ${enabled ? "enabled" : "disabled"} for scope ${args[1]}.`] };
        }
        const owner = doc, revision = doc.revision;
        owner.model.running = false;
        const text = await scopeCSV(target, target.visibleTraces.map((t) => `${doc.model.designator(t.elm) ?? doc.model.kindName(t.elm)} ${traceLabel(target, t)}`), signal);
        if (doc !== owner || owner.revision !== revision || owner.model.running) throw new Error("Circuit changed during export. Run the export again.");
        const name = `${owner.name.replace(/\.[^.]+$/, "")}-scope-${args[1]}.csv`;
        if (!desktop) return { download: { name, text, mimeType: "text/csv" } };
        return exportText(name, "csv", text, "CSV export cancelled.");
      }
      if (args[0] === "clear") {
        if (scopeAudio.listeningScope && doc.model.scopes.includes(scopeAudio.listeningScope)) scopeAudio.stop();
        await run("scopes.clear", true);
        return { lines: ["Scopes cleared."] };
      }
      if (args[0] === "trigger") {
        const target = numberedItem(doc.model.scopes, args[1], "Scope");
        if (!args[2]) return { tables: [{ headers: [], rows: triggerRows(target) }] };
        const change = prepareTrigger(target, args[2], args[3]);
        doc.edit(change); edited();
        return { lines: ["Trigger updated."] };
      }
      if (args[0] === "audio") {
        const target = numberedItem(doc.model.scopes, args[1], "Scope");
        const active = scopeAudio.listeningScope === target;
        let trace = audioTrace(target);
        let mode = active ? scopeAudio.mode : lastAudio.get(target)?.mode ?? "signal";
        if (!args[2]) return { tables: [{ headers: [], rows: [
          ["Audio", active ? "On" : "Off"], ["Mode", mode === "signal" ? "Waveform" : mode === "realtime" ? "Real-time speed" : "Pitch"],
          ["Trace", trace ? String(target.visibleTraces.indexOf(trace) + 1) : "None"],
        ] }] };
        if (args[2] === "off") {
          if (active) scopeAudio.stop();
          return { lines: [`Scope ${args[1]} audio disabled.`] };
        }
        if (args[2] === "trace") trace = numberedItem(target.visibleTraces, args[3], "Trace");
        if (args[2] === "mode") mode = args[3] === "waveform" ? "signal" : args[3] === "realtime" ? "realtime" : "graph";
        if (!trace) throw new Error("This scope has no visible traces.");
        if (args[2] === "on" || active) {
          await scopeAudio.listen(target, trace, mode, audioRange(target, trace), doc.model);
        }
        lastAudio.set(target, { trace, mode });
        return { lines: [args[2] === "on" ? `Scope ${args[1]} audio enabled.` : `Scope ${args[1]} audio ${args[2]} set to ${args[3]}.`] };
      }
      if (args[0] === "move") {
        const source = numberedItem(doc.model.scopes, args[1], "Scope"), target = numberedItem(doc.model.scopes, args[3], "Scope");
        if (source === target) return { lines: ["A scope can't be placed beside itself."] };
        let changed = false;
        doc.edit(() => { changed = doc.model.moveScope(source, target, args[2] as ScopeDropEdge); }); edited();
        return { lines: [changed ? `Scope ${args[1]} placed ${args[2]} scope ${args[3]}.` : `Scope ${args[1]} is already there.`] };
      }
      if (args[0] === "combine" || args[0] === "separate") { await run(args[0] === "combine" ? "scopes.combine" : "scopes.separate"); return { lines: [] }; }
      if (args[0] === "live") { const target = args[1] ? scope : doc.model.scopes[0]; if (!target) return { lines: ["scope: no such scope"] }; target.goLive(); return { lines: [] }; }
      if (args[0] === "stack" || args[0] === "unstack") { await run(`scopes.${args[0]}`, true); return { lines: [] }; }
      return { lines: ["Invalid scope command. Type scope help for available actions."] };
    }
    if (command === "power") return powerCommand(args);
    if (command === "dcsweep") return dcSweepCommand(args);
    if (command === "stepsweep") return stepSweepCommand(args);
    if (command === "ac") return acSweepCommand(args);
    return { lines: [`${command}: unknown command. Type help to list commands.`] };
  }

  // ===================================================================================================================
  // STATUS BAR AND CONDITIONS                                                                       @anchor main.status
  // The circuit's standing problems, the details of the part under the pointer and the status bar's part.
  // ===================================================================================================================

  const partKeys = new WeakMap<object, number>();
  let nextPartKey = 0;
  const partKey = (e: object) => {
    let k = partKeys.get(e);
    if (k === undefined) partKeys.set(e, k = nextPartKey++);
    return k;
  };
  /** Log a circuit's standing problems (unsupported parts, model problems, a stopped run) as they appear. */
  function watchConditions(d: CircuitDocument): void {
    const m = d.model;
    const now: [string, MessageKind, string, object?][] = [];
    for (const type of [...m.circuit.unsupportedTypes.keys()].sort()) now.push([`unsupported ${type}`, "warning", `${type}: unsupported component, left out of the simulation.`]);
    for (const e of m.circuit.elements) {
      const { problems, warnings } = m.partIssues(e);
      for (const p of problems) now.push([`${partKey(e)} ${p}`, "error", p, e]);
      for (const w of warnings) now.push([`${partKey(e)} ${w}`, "warning", w, e]);
    }
    if (m.sim.stopMessage) now.push([`stop ${m.sim.stopMessage}`, "error", `Simulation stopped: ${m.sim.stopMessage}`]);
    // the inspector's notes on settings and the run (it shows none itself)
    now.push(...circuitNotes(m));
    d.conditions.update(d.messages, now);
  }
  let lastConditions = 0;

  /** The part or wire under the pointer, or else the selection, described once: in the inspector, the status bar's
   * detail and the hover card beside the pointer. A simulation that stopped keeps its reason in the status bar. */
  function showDetails(): void {
    // (the frame draws its status bar once while it is built, before `app` is set)
    if (!hoverDetails || !app) return;
    const m = doc.model;
    const hovered = canvas.hover && canvas.pointerClient && !canvas.marquee ? canvas.hover : null;
    const focus = hovered ?? m.selected;
    const lines = focus ? m.infoLines(focus) : m.selection.size > 1 ? [`${m.selection.size} parts selected`] : null;
    hoverDetails.show(lines?.map(writtenNumbers) ?? null, hovered ? canvas.pointerClient! : undefined);
    inspector.update(numberText(si(m.sim.t, "s", true, 4)));
  }

  /** The status bar's part (createApp's `status` hook): the run state and time, a stop's reason, the status flash and the pointer's readouts. */
  function circuitStatus(): Partial<StatusBarState> {
    const now = performance.now();
    // the circuit's problems are seen while its Messages tab is shown
    if (!$("bottom").hidden && !$("messages-pane").hidden) doc.messages.markSeen();
    const m = doc.model;
    const stopped = m.sim.stopMessage;
    showDetails();
    return {
      stateLabel: m.running ? "Running" : "Paused",
      stateColor: stopped ? "var(--error)" : m.running ? "var(--accent-light)" : "var(--text3)",
      summary: numberText(si(m.sim.t, "s", true, 4)),
      detail: stopped ?? "",
      hint: hint.text && now < hint.until ? hint.text : null,
      problemKind: doc.messages.worstUnseen ?? undefined,
      // the sheet's places, which the shell writes; parts snap to the grid on every open circuit
      readouts: openDocs().length ? {
        position: canvas.mouseWorld ? { x: Math.round(canvas.mouseWorld[0]), y: Math.round(canvas.mouseWorld[1]) } : null,
        selection: m.selection.size || null,
        grid: gridSize(m),
        zoom: Math.round(canvas.viewport.scale * 100),
      } : {},
    };
  }

  let lastStatus = 0;
  /** The log Messages last drew, and its revision: the frame draws Messages again when the shown log changed. */
  let drawnLog: unknown = null, drawnRevision = -1;
  function refreshStatus(force = false): void {
    const now = performance.now();
    if (!app || (!force && now - lastStatus < STATUS_REFRESH_MS)) return;
    lastStatus = now;
    if (now - lastConditions > CONDITIONS_MS) { lastConditions = now; watchConditions(doc); }
    const log = openDocs().length ? doc.messages : app.messages;
    if (!$("bottom").hidden && !$("messages-pane").hidden && (log !== drawnLog || log.revision !== drawnRevision)) {
      drawnLog = log;
      drawnRevision = log.revision;
      app.refresh();
      return;
    }
    app.refreshStatus();
  }

  // ===================================================================================================================
  // FRAME WIRING                                                                                     @anchor main.frame
  // Settings watch, inspector, createApp, keys and the animation loop: the frame NodeForge runs in (the result).
  // ===================================================================================================================

  // Menu state follows the sheet: the settings that menus tick, the paper colour, the solver and the tool strip's symbols.
  onSettingsChange(() => {
    document.body.classList.toggle("paper", settings.whiteBackground);
    if (!app) return;
    for (const d of openDocs()) d.model.applySolverSettings();
    doc.model.applySolverSettings();
    updateToolStrip();
  });

  // The Inspector's parts and the hover details its Part details adopt exist before the frame draws them.
  hoverDetails = createHoverDetails({
    noun: "part",
    statusBar: { showItem: (text) => app?.status.showItem(doc.model.sim.stopMessage ? null : text) },
    card: () => settings.hoverCard,
  });
  inspector = new Inspector(doc.model, {
    run: (id) => run(id),
    edit: (change) => {
      doc.edit(change);
      edited();
    },
    beginChange: () => doc.beginChange(),
    // (a slider that moved parts has the Inspector draw them again itself)
    endChange: () => {
      doc.endChange(true);
      app?.edited(doc);
    },
    // the blank sheet behind the welcome screen has no name to show
    circuitName: () => openDocs().length ? doc.circuitTitle ?? doc.name.replace(/\.(txt|xml)$/, "") : "",
    circuitNameProblem: (name) => doc.path || doc.circuitTitle ? "Use Save as to give this circuit another name."
      : validateName(name, { taken: openDocs().filter((d) => d !== doc).map((d) => d.name) }),
    renameCircuit: (name) => {
      doc.name = name.trim();
      app.refresh();
      note(`Circuit renamed to ${doc.name}.`);
    },
    report: (kind, text) => note(text, kind),
    selectNone: () => canvas.clearSelection(),
    redraw: () => app?.redrawInspector(),
    part: (id) => app?.inspectorPart(id) ?? null,
    reveal: (key) => app?.revealInspector(key),
    details: () => hoverDetails,
  });

  /** What a scope's tile asks of the app, in the Scopes pane and on the sheet. */
  const scopeHost: ScopeHost = {
    model: () => doc.model,
    listeningTrace: (scope) => scopeAudio.listeningScope === scope ? scopeAudio.listeningTrace : null,
    toggle: (scope, tile) => scopeMenus.toggleTile(scope, tile),
    panel: scopeMenus.scopePanel,
    traceMenu: (scope, trace, x, y, top) => {
      canvas.cancelGesture(); // a press on a sheet scope's legend began as the sheet's
      scopeMenus.traceMenu(scope, trace, x, y, top);
    },
    beginTriggerEdit: () => doc.beginChange(),
    endTriggerEdit: (changed) => { doc.endChange(changed); if (changed) edited(); },
  };

  app = createApp<CircuitDocument, NodeForgeSettings>(forgeApp, {
    menuBar: menuBar.defined, settings: NODEFORGE_SETTINGS, logo: logo.trimEnd(), version: VERSION,
    commands: { catalog: { ...helpCatalog, commands: CONSOLE_COMMANDS }, actions: STANDARD, items: ITEMS, shared: SHARED, workspace: WORKSPACE },
    // create, open, save, close, autosave, recovery, launch files and drops are circuit-documents.ts; the frame shows the active tab through `show`
    documents: { ...circuit, show },
    stage: (stage) => {
      stage.append($("canvas-wrap"));
      canvas = new CanvasView($<HTMLCanvasElement>("schematic"), doc, {
        onFocusChange: () => {
          refreshStatus(true);
          refreshMenus();
        },
        // The hover card follows the pointer across the part it describes.
        onPointerMove: () => showDetails(),
        onEdit: () => edited(),
        onToolChange: () => refreshMenus(),
        editProperties: () => {
          updateSettings({ showInspector: true });
          inspector.focusProperties();
        },
        contextMenu: (x, y, elm) => partMenu(x, y, elm),
      });
      sheetScopes = createSheetScopes($("canvas-wrap"), {
        tile: (scope) => scopeTile(scope, scopeHost),
        press: (e) => canvas.takePress(e),
        wheel: (e) => canvas.takeWheel(e),
        menu: (elm, scope) => {
          doc.model.selected = elm;
          refreshStatus(true);
          refreshMenus();
          return scopeMenus.scopeMenuEntries(scope, elm);
        },
      });
      // labels are measured and kept with their text: lay them out again in a newly chosen number format
      onFormatChange($("schematic"), () => { for (const d of openDocs()) d.model.labelLayout = null; });
    },
    // the Inspector as parts: the shell draws them again when their key changes (`refresh()`) or when the Inspector says so
    inspector: { parts: () => inspector.parts() },
    // the scopes pane: the shell's scope pane draws the tiles and does the pointing; NodeForge gives each scope's data and view
    consolePanes: [{
      name: "scopes", mode: "scope" as const,
      scope: {
        tiles: () => scopeTiles(scopeHost),
        noun: "scopes", hint: "Right-click a component and choose View in scope.",
        move: (places) => {
          let changed = false;
          doc.edit(() => { changed = doc.model.placeScopes(places); });
          if (changed) edited();
        },
        linked: () => settings.linkedReadout,
        onContextMenu: (id) => {
          const s = id === null ? undefined : doc.model.scopes.find((x) => String(x.id) === id);
          return s ? scopeMenus.scopeMenuEntries(s) : [];
        },
      },
      ready: (pane: ScopePane) => { scopesPane = pane; },
    }],
    // NodeForge's own menu ids and tools; the frame runs the files, tabs, panels, appearance, Settings and Help
    run: (raw) => {
      const id = TOOL_ACTIONS[raw] ?? raw;
      if (FRAME_ACTIONS.test(id)) return false;
      void run(id);
      return true;
    },
    command: (name, arg, signal) => consoleCommand(name, arg, signal),
    toolbar: parts.toolbar,
    status: circuitStatus,
    // NodeForge acts itself on Cut, Copy, Paste and Select all (the sheet's parts, or the focused text); Undo and Redo follow the circuit's history
    menuState: () => {
      const state = circuitState();
      setMenuState(state);
      return { hasSelection: state.hasDocument && state.hasSelection, enabled: (id) => itemEnabled(state, id), claim: CLAIMED };
    },
    messages: (d) => d.messages,
    settingsHosts: {
      health,
      figures: {
        font: { value: () => settings.imageFont, set: (name) => updateSettings({ imageFont: name }), default: DEFAULTS.imageFont },
        mathFont: { value: () => settings.imageMathFont, set: (name) => updateSettings({ imageMathFont: name }), default: DEFAULTS.imageMathFont },
      },
      export: {
        value: () => settings.exportExists, set: (next) => updateSettings({ exportExists: next }), default: DEFAULTS.exportExists,
        figure: { value: () => settings.figureDefaults, set: (change) => updateSettings({ figureDefaults: { ...settings.figureDefaults, ...change } }), formats: IMAGE_FORMATS },
      },
    },
    appSettings: NODEFORGE_APP_SETTINGS,
    about: { sections: ABOUT_SECTIONS, included: INCLUDED, extraTexts: LICENSE_TEXTS },
  });
  bindSettingsStore(app.store);

  // the model library: parts' SPICE model choices follow it
  modelLibrary.onChange(() => {
    for (const d of openDocs()) d.model.toleranceChanged();
    inspector.refreshProperties(true);
  });
  void modelLibrary.load();
  // debugging handle for the browser console
  Object.assign(window, {
    nodeforgeDebug: {
      get doc() { return doc; }, get docs() { return openDocs(); }, canvas, run: (id: string) => run(id),
      open: (text: string, name?: string) => { const d = new CircuitDocument(text, { name }); opened(d); app.addDocument(d); },
    },
  });

  window.addEventListener("focus", () => refreshMenus(true));
  installWorkspaceKeys({
    // the frame routes the menu shortcuts (Cmd+Z, Cmd+N, tabs…); these are the sheet's own keys
    desktop: true, hasDocuments: () => openDocs().length > 0, shortcuts: () => [],
    run: (id) => { void run(id); },
    escape: () => {
      if (canvas.tool.kind !== "select") canvas.setTool({ kind: "select" });
      else canvas.clearSelection();
      canvas.cancelGesture();
    },
    domainKeyDown: (e) => {
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key === " " && plain) {
        if (!e.repeat) {
          canvas.spaceHeld = true;
          canvas.spacePanned = false;
          canvas.refreshCursor();
        }
        return true;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && (plain || (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey))) {
        void run("edit.delete");
        return true;
      }
      if (plain && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") && sel().size) {
        const g = (e.shiftKey ? 4 : 1) * grid();
        const [dx, dy] = { ArrowLeft: [-g, 0], ArrowRight: [g, 0], ArrowUp: [0, -g], ArrowDown: [0, g] }[e.key];
        doc.edit(() => { const op = new MoveOperation(doc.model, [...sel()]); op.apply(dx, dy); });
        edited();
        return true;
      }
      const part = plain ? PART_KEYS.get(e.key) : null;
      if (part) { void run(`tool:${part}`); return true; }
      return false;
    },
    domainKeyUp: (e) => {
      if (e.key !== " ") return;
      const tapped = !(e.target instanceof Element && e.target.closest("input, textarea, select"));
      // A tap fits the sheet; a hold pans it (over the scopes pane the shell takes Space itself).
      if (tapped && canvas.spaceHeld && !canvas.spacePanned) void run("view.fit");
      canvas.spaceHeld = false;
      canvas.refreshCursor();
    },
  });
  // The browser has no close guard of the frame's: leaving the page with unsaved circuits asks first.
  window.addEventListener("beforeunload", (e) => {
    if (!desktop && openDocs().some((d) => d.dirty)) e.preventDefault();
  });

  const requestedPanel = new URLSearchParams(location.search).get("panel");
  selectTab(requestedPanel === "scopes" ? "scopes" : "terminal");
  updateToolStrip();

  const drawSheet = () => {
    canvas.draw();
    sheetScopes.draw(doc.model, canvas.viewport, canvas.tool.kind === "select");
  };
  const frame = (t: number) => {
    doc.model.advance(t / 1000);
    const audible = scopeAudio.listeningScope;
    if (audible && doc.model.allScopes.includes(audible)
      && !audible.visibleTraces.includes(scopeAudio.listeningTrace!)) {
      const trace = audioTrace(audible);
      if (trace) listenTo(audible, trace, scopeAudio.mode);
    }
    scopeAudio.frame(doc.model);
    drawSheet();
    if (!$("bottom").hidden && !$("scopes-pane").hidden) scopesPane.redraw();
    refreshStatus();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // redraw immediately on resize, so the canvas never shows a frame laid out for the old size
  new ResizeObserver(() => {
    drawSheet();
    scopesPane.redraw();
  }).observe($("workspace"));

  // The browser's ?c= circuit opens as a tab (a desktop window starts on the files it was given, or the welcome screen).
  const example = new URLSearchParams(location.search).get("c");
  if (example && !desktop) {
    try {
      const d = new CircuitDocument(await loadText(`circuits/${example}`), { name: example, title: library.titles.get(example) ?? null, sample: true });
      opened(d);
      app.addDocument(d);
    } catch { /* an unreadable example leaves the welcome screen open */ }
  }
}

main().catch((err) => {
  document.body.innerHTML = `<pre class="startup-error">NodeForge failed to start:\n${(err as Error).stack ?? err}</pre>`;
});
