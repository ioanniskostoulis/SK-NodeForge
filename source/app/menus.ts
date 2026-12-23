// Licensed under the GNU General Public License v2 or later. See LICENSE.
//
// NodeForge's menus as one `defineMenuBar` definition (forge-shell/app/menu-bar): the shell draws every standard menu
// and item (File, Edit, View with Appearance, Help), and NodeForge adds its own items and its Draw, Scopes and
// Simulation menus. The same nodes go to the native menu bar (desktop) and the drawn one (browser, Windows). Labels and
// keys come from the command registry (commands.ts), so menus, toolbar and Terminal name an action alike.

import { portedClassNames } from "../engine";
import { menuCommand } from "./commands";
import { defineMenuBar, menuBarMenus, type DefinedMenuBar, type MenuItemDefinition, type MenuRequires } from "forge-shell/app/menu-bar";
import type { StandardAction } from "forge-shell/app/shared-commands";
import { type DrawItem, drawLabel, type Library, type LibraryEntry } from "./library";
import { settings } from "./settings";
import { BLOCKS, ENVIRONMENT, forgeApp } from "./profile";
import { APP_COMMANDS } from "./commands";

import type { MenuNode } from "forge-shell/app/menus";
export type { MenuNode } from "forge-shell/app/menus";
export { displayKey, matchesKey, renderMenubar, collectShortcuts } from "forge-shell/app/menus";

/** What the menus need to know about the active tab and the window. */
export interface MenuState {
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  /** CircuitJS class name of the active part tool, or null for the select tool. */
  tool: string | null;
  /** False on the welcome screen, where only the items that need no circuit are enabled. */
  hasDocument: boolean;
  /** File › Open recent, newest first (desktop only: the browser has no paths to reopen). */
  recent: string[];
}

/** NodeForge's menu bar with the maps from its generated item ids back to part classes and library files. */
export interface NodeForgeMenuBar {
  defined: DefinedMenuBar;
  /** Draw › <part>: the CircuitJS class it places, by item id. */
  toolClass: ReadonlyMap<string, string>;
  /** File › Open example › <circuit>: its file in public/circuits, by item id. */
  exampleFile: ReadonlyMap<string, string>;
}

/** NodeForge has no stacking order of parts, so the workspace's Arrange items are hidden. */
const HIDDEN: StandardAction[] = ["arrange.bringForward", "arrange.sendBackward", "arrange.bringToFront", "arrange.sendToBack"];

/**
 * Library titles the shell's wording check refuses although they are the circuits' proper names (logic gate names in
 * capitals, n- and p-channel devices); the menu shows these instead (DEF-101). The documents keep their own titles.
 */
const EXAMPLE_MENU_TITLES: Record<string, string> = {
  "Relay AND": "Relay logic gate: and", "Relay OR": "Relay logic gate: or", "Exclusive OR": "XOR gate",
  "n-MOSFET": "N-channel MOSFET", "p-MOSFET": "P-channel MOSFET", "VCVS Op-Amp With Rails": "VCVS op-amp with rails",
};

/** A word of an id: lowercase letters and digits, words joined by dashes. */
const idWord = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";

/** The state the ticks and enabled states read, set before each build of the menus. */
let current: MenuState = { canUndo: false, canRedo: false, hasSelection: false, tool: null, hasDocument: false, recent: [] };

/** The state the next build of the menus shows (createApp draws them: the window gives it through `menuState`). */
export function setMenuState(state: MenuState): void {
  current = state;
}

const separator: MenuItemDefinition = { type: "separator" };
/** An item from the command registry, with its label and key. */
const action = (id: string, requires: MenuRequires = "document"): MenuItemDefinition => {
  const command = menuCommand(id);
  return { type: "action", id, name: command.label, command: null, shortcut: command.key ?? null, requires };
};
/** A ticked item from the command registry; app preferences need no circuit. */
const toggle = (id: string, checked: () => boolean, requires: MenuRequires = "none"): MenuItemDefinition => {
  const command = menuCommand(id);
  return { type: "toggle", id, name: command.label, command: null, shortcut: command.key ?? null, requires, checked };
};
const choice = (id: string, name: string, options: readonly string[], selected: () => string): MenuItemDefinition =>
  ({ type: "choice", id, name, requires: "none", options: options.map((option) => ({ id: option, name: menuCommand(option).label, command: null })), selected });

/** Build NodeForge's menu bar from the Draw tree (drawmenu.json) and the circuit library (setuplist.txt). */
export function defineNodeForgeMenuBar(draw: DrawItem[], library: Library): NodeForgeMenuBar {
  const toolClass = new Map<string, string>();
  const exampleFile = new Map<string, string>();
  const unique = (base: string, taken: Map<string, string>, value: string): string => {
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.set(id, value);
    return id;
  };
  let group = 0;
  // only what can be placed: CircuitJS's own modes (Select/Drag Sel, the Drag submenu) are left out (Select is the
  // first item), and so is a group left empty; the old wattmeter stays only for files that have one
  const drawItems = (items: DrawItem[]): MenuItemDefinition[] => items.flatMap((d): MenuItemDefinition[] => {
    if (d.items) {
      const sub = drawItems(d.items);
      return sub.length ? [{ type: "submenu", id: `draw.group-${++group}`, name: drawLabel(d.label), requires: "document", items: sub }] : [];
    }
    if (!d.class || !portedClassNames.has(d.class) || /\(old\)$/.test(d.label)) return [];
    const cls = d.class;
    const id = unique(`draw.${idWord(cls.replace(/Elm$/, ""))}`, toolClass, cls);
    return [{ type: "toggle", id, name: drawLabel(d.label), command: null, shortcut: null, requires: "document", checked: () => current.tool === cls }];
  });
  let folder = 0;
  const exampleItem = (e: LibraryEntry): MenuItemDefinition => {
    const name = EXAMPLE_MENU_TITLES[e.title] ?? e.title;
    if (!e.file) return { type: "submenu", id: `file.examples.folder-${++folder}`, name, requires: "none", items: e.children.map(exampleItem) };
    const id = unique(`file.examples.${idWord(e.file.replace(/\.txt$/, ""))}`, exampleFile, e.file);
    return { type: "action", id, name, command: null, shortcut: null, requires: "none" };
  };

  const defined = defineMenuBar({
    environment: ENVIRONMENT, blocks: BLOCKS, product: forgeApp.identity.name, noun: forgeApp.document.noun,
    items: {
      file: [
        // the CircuitJS circuit library (was its own Circuits menu)
        ...(library.root.length ? [{ type: "submenu", id: "file.examples", name: "Open example", requires: "none", items: library.root.map(exampleItem) } as const] : []),
        { type: "submenu", id: "file.export-as", name: "Export as", requires: "document", items: [
          action("file.export-nfg"), action("file.export-xml"), action("file.export-text"), action("file.export-spice"), separator,
          action("file.export-selection-image", "selection"),
        ] },
      ],
      edit: [
        action("edit.rotate-cw", "selection"), action("edit.rotate-ccw", "selection"), action("edit.flip-h", "selection"), action("edit.flip-v", "selection"),
        separator,
        action("edit.properties", "selection"),
      ],
      // what the schematic shows (was CircuitJS's Options)
      view: [
        toggle("view.show-current", () => settings.showCurrent),
        toggle("view.show-voltage", () => settings.showVoltage),
        toggle("view.show-values", () => settings.showValues),
        toggle("view.hover-card", () => settings.hoverCard),
        toggle("view.show-wire-jumps", () => settings.showWireJumps),
        separator,
        { type: "submenu", id: "view.current", name: "Current markers", requires: "none", items: [
          toggle("view.current.dots", () => settings.currentShape === "dots"),
          toggle("view.current.arrows", () => settings.currentShape === "arrows"),
          toggle("view.current.squares", () => settings.currentShape === "squares"),
          separator,
          toggle("view.current.electron", () => !settings.conventionalCurrent),
          toggle("view.current.steady-band", () => settings.currentSteadyBand),
          toggle("view.current.steady-arrows", () => settings.currentSteadyArrows),
        ] },
        toggle("view.white-background", () => settings.whiteBackground),
        choice("view.symbols", "Symbols", ["view.symbols.us", "view.symbols.iec"], () => `view.symbols.${settings.symbolStyle}`),
        choice("view.temperature", "Temperature unit", ["view.temperature.c", "view.temperature.f", "view.temperature.k"], () => `view.temperature.${settings.temperatureUnit.toLowerCase()}`),
        toggle("view.wheel-zooms", () => settings.wheelZooms),
      ],
      help: [],
    },
    menus: [
      { id: "draw", name: "Draw", items: [toggle("draw.select", () => current.tool === null, "document"), toggle("draw.right-angle-wires", () => settings.rightAngleWires, "document"), separator, ...drawItems(draw)] },
      { id: "scopes", name: "Scopes", items: [
        action("scopes.stack"), action("scopes.unstack"), action("scopes.combine"), action("scopes.separate"),
        separator,
        toggle("scopes.linked-readout", () => settings.linkedReadout),
        separator,
        action("scopes.add", "selection"), action("scopes.clear"),
      ] },
      { id: "sim", name: "Simulation", items: [
        action("sim.toggle"), action("sim.step"), action("sim.reset"),
        separator,
        toggle("sim.solver.nodeforge", () => settings.solver === "nodeforge"),
        toggle("sim.solver.circuitjs", () => settings.solver !== "nodeforge"),
        separator,
        action("sim.operating-point"), action("sim.power"),
        separator,
        action("sim.recommend"),
        toggle("sim.background-analysis", () => settings.backgroundAnalysis),
        separator,
        action("models.library"),
      ] },
    ],
    hide: HIDDEN, exportOptions: true, commands: APP_COMMANDS,
  });
  return { defined, toolClass, exampleFile };
}

/** The ids of every item and choice option that needs no circuit, from the definition's `requires`. */
function withoutDocumentIds(defined: DefinedMenuBar): Set<string> {
  const ids = new Set<string>();
  const { items, menus } = defined.definition;
  const walk = (list: readonly MenuItemDefinition[]) => {
    for (const item of list) {
      if (item.type === "separator" || item.requires !== "none") continue;
      ids.add(item.id);
      if (item.type === "submenu") walk(item.items);
      if (item.type === "choice") for (const option of item.options) ids.add(option.id);
    }
  };
  walk([...items.file, ...items.edit, ...items.view, ...items.help, ...menus.flatMap((menu) => menu.items)]);
  return ids;
}

/**
 * Standard items that run with no circuit open: they open one or change an app preference, and the shell's text
 * editing items, which act on a text field or the Terminal (main.ts keeps them off the blank sheet behind the welcome).
 */
const STANDARD_WITHOUT_DOCUMENT = /^(file\.(new|newWindow|open|recent|autosave)|app\.settings|edit\.(cut|copy|paste|delete|selectAll)$|view\.(inspector|bottomPanel|fullScreen|theme\.\w+)$|about(?:\.|$))/;

let builtFrom: { draw: DrawItem[]; library: Library; bar: NodeForgeMenuBar; free: Set<string> } | null = null;
/** The menu bar for this Draw tree and library, defined once. */
export function nodeforgeMenuBar(draw: DrawItem[], library: Library): NodeForgeMenuBar {
  if (builtFrom?.draw !== draw || builtFrom.library !== library) {
    const bar = defineNodeForgeMenuBar(draw, library);
    builtFrom = { draw, library, bar, free: withoutDocumentIds(bar.defined) };
  }
  return builtFrom.bar;
}

/** Whether an item runs with no circuit open (the welcome screen). */
export function availableWithoutDocument(id: string): boolean {
  return STANDARD_WITHOUT_DOCUMENT.test(id) || !!builtFrom?.free.has(id);
}

/** The application's own state of an item: Undo and Redo by the circuit's history, Export with a circuit open, the steady arrows with the band. */
export function itemEnabled(state: MenuState, id: string): boolean | undefined {
  if (id === "edit.undo") return state.hasDocument && state.canUndo;
  if (id === "edit.redo") return state.hasDocument && state.canRedo;
  if (id === "file.export" || id === "file.exportOptions") return state.hasDocument;
  if (id === "view.current.steady-arrows") return settings.currentSteadyBand;
  return undefined;
}

/** NodeForge performs Cut, Copy, Paste and Select all itself (parts on the sheet, or the focused text). */
export const CLAIMED = ["edit.cut", "edit.copy", "edit.paste", "edit.selectAll"] as const;

/** The menus in a state, as the shell builds them from the definition. */
export function buildMenus(draw: DrawItem[], library: Library, desktop: boolean, state: MenuState): MenuNode[] {
  const { defined } = nodeforgeMenuBar(draw, library);
  current = state;
  return menuBarMenus(defined, {
    hasDocument: state.hasDocument, hasSelection: state.hasDocument && state.hasSelection, enabled: (id) => itemEnabled(state, id), claim: CLAIMED,
    recent: state.recent, autosave: settings.autosave,
    appearance: settings.appearance, showInspector: settings.showInspector, showBottomPanel: settings.showBottomPanel,
    desktop, nativeAppMenu: desktop && isMac,
  });
}

const isMac = /Mac/.test(navigator.platform);
