// NodeForge command registry: menu labels, shortcuts, terminal syntax, help and completion.
// Licensed under the GNU General Public License v2 or later. See LICENSE.
// Menu-only actions and terminal-only commands live here alongside actions shared by both.
import { MEASURES } from "./scope-measure";
import type { CommandSpec, MenuCommandSpec } from "forge-shell/app/command-spec";
import { sharedCommands, STANDARD_ACTIONS, type StandardAction } from "forge-shell/app/shared-commands";
import { workspaceCommands } from "forge-shell/app/workspace-commands";
import { standardItem } from "forge-shell/app/standard-items";
import { itemCommand } from "forge-shell/app/item-command";
import { syntaxPattern } from "forge-shell/app/arguments";
import type { ConsoleResult, ConsoleRow } from "forge-shell/app/terminal";
import type { DefinedCommand } from "forge-shell/app/command-definition";
import { OWN_COMMANDS } from "./command-definitions";
import { BLOCKS, ENVIRONMENT, forgeApp } from "./profile";
export type { CommandSpec, MenuCommandSpec } from "forge-shell/app/command-spec";

/** The shell's standard actions NodeForge has; their menu items, keys and Terminal commands come from the shell. */
export const STANDARD: StandardAction[] = [
  "file.new", "file.newWindow", "file.open", "file.save", "file.saveAs", "file.export", "file.exportOptions", "file.close",
  "app.settings",
  "edit.undo", "edit.redo", "edit.cut", "edit.copy", "edit.paste", "edit.duplicate", "edit.delete", "edit.selectAll",
  "view.zoomIn", "view.zoomOut", "view.fit", "view.actualSize", "view.inspector", "view.bottomPanel",
  "about", "about.whatsNew", "about.shortcuts", "about.licenses", "about.support",
];
export const isStandardAction = (id: string): id is StandardAction => (STANDARD_ACTIONS as readonly string[]).includes(id) && STANDARD.includes(id as StandardAction);
/** The standard item's label and key, as the registry records them. */
const standardCommand = (action: StandardAction): MenuCommandSpec => {
  const { label, key, hint } = standardItem(action, { noun: forgeApp.document.noun, product: forgeApp.identity.name });
  return { id: action, label: label ?? action, ...(key ? { key } : {}), ...(hint ? { hint } : {}) };
};

/** Shortcuts kept by a convention of other applications (`CONVENTIONAL_SHORTCUTS`), outside the tiers. */
export const SHORTCUT_CONVENTIONS: Record<string, string> = { "sim.toggle": "run", "sim.reset": "reload" };

/** Shared commands NodeForge accepts further forms of: a library circuit or a path to open, a name to save as, a tab
 * number to close, a magnification in percent and a bottom tab. They are accepted (args) but not documented: the
 * shared commands' help comes only from the shell. */
const EXTENDED: Record<string, Partial<CommandSpec>> = {
  open: { args: syntaxPattern(["open [<file>...]"]) },
  save: { args: syntaxPattern(["save [as [<name>...]]"]) },
  close: { args: syntaxPattern(["close [<number>]"]) },
  zoom: { args: syntaxPattern(["zoom [in|out|fit|actual|<percent>%]"]) },
  panel: { args: syntaxPattern(["panel on|off|terminal|scopes|messages"]), choices: ["on", "off", "terminal", "scopes", "messages"] },
};

/** `scope`: where the scopes sit in the panel. */
export const SCOPE_SUBCOMMANDS = [
  { syntax: "scope stack", description: "Stack all scopes in one column" },
  { syntax: "scope unstack", description: "Give each scope its own column" },
  { syntax: "scope combine", description: "Combine all traces into one scope" },
  { syntax: "scope separate", description: "Separate traces into individual scopes" },
  { syntax: "scope move <number> <side> <number>", description: "Place a scope above, below, left or right of another" },
  { syntax: "scope clear", description: "Remove all scopes" },
  { syntax: "scope linked [state]", description: "Show or change linked scope readout" },
];

/** What the `scope` command reads and changes in the open circuit; main.ts binds it. */
export interface ScopeCommandHost<T = unknown> {
  scopes(): readonly T[];
  /** The scope's kind and traces, as `scope list` shows them beside its number. */
  detail(scope: T): string;
  info(scope: T): (string | ConsoleRow)[];
  remove(scope: T): void;
  /** One of NodeForge's own scope subcommands (stack, move, trigger…), run as before. */
  run(words: string[]): Promise<ConsoleResult>;
}
let scopeHost: ScopeCommandHost | null = null;
export function bindScopeCommand<T>(host: ScopeCommandHost<T>): void { scopeHost = host as ScopeCommandHost; }

/** `scope list`, `info` and `remove` come from the shell's list-and-edit command; the rest are NodeForge's. */
export const SCOPE_COMMAND = itemCommand<unknown>({
  noun: "scope",
  description: "List, inspect, remove and place scopes",
  items: () => scopeHost?.scopes() ?? [],
  name: (scope) => `Scope ${(scopeHost?.scopes().indexOf(scope) ?? 0) + 1}`,
  detail: (scope) => scopeHost?.detail(scope) ?? "",
  info: (scope) => scopeHost?.info(scope) ?? [],
  remove: (scope) => scopeHost?.remove(scope),
  extra: SCOPE_SUBCOMMANDS.map((form) => ({ ...form, run: (words: string[]) => scopeHost?.run(words) ?? { lines: [] } })),
  example: "scope stack",
});

/** What `part list`, `info` and `select` read and do in this window's open circuit. */
export interface PartCommandHost<T = unknown> {
  parts(): readonly T[];
  name(part: T): string;
  kind(part: T): string;
  selected(): T | null;
  info(part: T): (string | ConsoleRow)[];
  select(part: T): void;
}
let partHost: PartCommandHost | null = null;
export function bindPartCommand<T>(host: PartCommandHost<T>): void { partHost = host as PartCommandHost; }

/** `part`: the circuit's named parts, which the workspace's list, info and select reach as `list part`, `info R1`. */
export const PART_COMMAND = itemCommand<unknown>({
  noun: "part",
  description: "List, inspect and select named parts",
  items: () => partHost?.parts() ?? [],
  name: (part) => partHost?.name(part) ?? "",
  detail: (part) => partHost?.kind(part) ?? "",
  filter: (part, words) => (partHost?.kind(part) ?? "").toLowerCase().includes(words.join(" ").toLowerCase()),
  filterSyntax: "<type>",
  selected: () => partHost?.selected() ?? null,
  info: (part) => partHost?.info(part) ?? [],
  select: (part) => partHost?.select(part),
  example: "part info R1",
});

/** The workspace's kinds of item, in the order `list` shows them. */
export const ITEMS = [PART_COMMAND, SCOPE_COMMAND];
/** The shell's shared Terminal commands for these actions, blocks and environment (`new`, `undo`, `list`, `about`…). */
export const SHARED = sharedCommands(STANDARD, { blocks: BLOCKS, environment: ENVIRONMENT, items: ITEMS });
/** `list`, `info`, `select` and `remove` over the parts and scopes. */
export const WORKSPACE = workspaceCommands(ITEMS);
const SHARED_SPECS: CommandSpec[] = SHARED.map((entry) => ({ ...entry.spec, ...EXTENDED[entry.spec.name] }));
/** The shared commands that need no circuit. */
export const SHARED_WITHOUT_DOCUMENT = SHARED.filter((entry) => !entry.document).map((entry) => entry.spec.name);

/** `plot`: make graphs, and change what one shows. The older `scope <verb>` forms still work. The forms are the plot
 * command's definition (command-definitions.ts), as `help plot` lists them. */
export const PLOT_SUBCOMMANDS = OWN_COMMANDS.find((entry) => entry.spec.name === "plot")?.spec.subcommands ?? [];

/** What follows `plot` when it changes an existing scope (the rest are made as expressions). */
const PLOT_VERBS = ["list", "remove", "live", "span", "scale", "measure", "trigger", "audio", "export"];

/**
 * `plot`'s forms that act on an existing scope, as the `scope` command's older words:
 * `plot trigger 1 rising` → `scope trigger 1 rising`, `plot mode 1 fft` → `scope plot 1 fft`,
 * `plot V(R1) in 2` → `scope trace 2 V(R1)`, `plot R1 I` → `scope add R1 I`. Null for a plot to create.
 */
export function plotToScope(words: string[], isPart: (name: string) => boolean): string[] | null {
  const [first, second] = words;
  if (!first) return null;
  const verb = first.toLowerCase();
  if (PLOT_VERBS.includes(verb) && !second?.startsWith("(")) return ["scope", verb, ...words.slice(1)];
  if (verb === "mode" && words.length >= 2) return ["scope", "plot", ...words.slice(1)];
  const text = words.join(" ");
  const into = text.match(/^(.+?)\s+in\s+(\d+)$/i);
  if (into) return ["scope", "trace", into[2], ...into[1].split(" ")];
  if (words.length <= 2 && /^\w+$/.test(first) && isPart(first) && (words.length === 1 || /^\w+$/.test(second))) return ["scope", "add", ...words];
  return null;
}

/** The `scope` forms NodeForge checks itself, stricter than the generated pattern: its own subcommands, the forms
 * that `plot`'s verbs become (plot trigger 1 rising → scope trigger 1 rising), and scope help. */
const OLDER_SCOPE_FORMS = syntaxPattern([
  "scope", "scope list|clear|stack|unstack|combine|separate", "scope help [<topic>]",
  "scope add <part> [<quantity>]", "scope trace <number> <expression>...", "scope remove <number>", "scope live [<number>]",
  "scope span <number> <time>", "scope scale <number>", "scope scale <number> auto", "scope scale <number> V|A|W|C <per-division> [<center>]",
  "scope plot <number> time|fft|xy", "scope export <number> csv",
  "scope measure <number>", `scope measure <number> ${MEASURES.map((measure) => measure.key).join("|")} on|off`,
  "scope trigger <number> [rising|falling|off]", "scope trigger <number> level <value>", "scope trigger <number> trace <number>",
  "scope audio <number> [on|off]", "scope audio <number> mode waveform|pitch|realtime", "scope audio <number> trace <number>",
  "scope linked [on|off]", "scope move <number> above|below|left|right <number>",
]);

/** What the registry keeps beside a definition's own entry: the completions typed values have, and a menu item and action. */
const REGISTRY_EXTRAS: Record<string, Partial<CommandSpec>> = {
  reltol: { choices: ["0.0001%", "0.001%", "0.01%", "0.1%"] },
  accuracy: { choices: ["0.0001%", "0.001%", "0.01%", "0.1%", "check"] },
  models: { choices: ["diode", "zener", "nmos", "pmos", "njf", "pjf", "npn", "pnp", "import", "check"] },
  show: { choices: ["current", "voltage", "values", "readout", "jumps"] },
  slider: { choices: ["remove", "help"] },
  plot: { choices: ["fft", "mode", ...PLOT_VERBS] },
  reset: { action: "sim.reset", menu: { id: "sim.reset", label: "Reset", key: "CmdOrCtrl+R" } },
};
/** The registry entry of a defined command; one that is not listed in `help` is a legacy command. */
const registryEntry = (defined: DefinedCommand): CommandSpec =>
  ({ ...defined.spec, ...(defined.definition.listed ? {} : { legacy: true }), ...REGISTRY_EXTRAS[defined.spec.name] });
/** `scope`: the shell's entry, which also accepts the older forms and their completions. */
const SCOPE_SPEC: CommandSpec = {
  ...SCOPE_COMMAND.spec,
  args: new RegExp(`^(?=(?:list|info|remove)(?: |$))(?:${SCOPE_COMMAND.spec.args.source})|${OLDER_SCOPE_FORMS.source}`),
  choices: ["list", "info", "remove", "stack", "unstack", "combine", "separate", "move", "clear", "linked", "help"],
};
const OWN_SPECS = OWN_COMMANDS.map(registryEntry);
const PLOT_AT = OWN_SPECS.findIndex((entry) => entry.name === "plot");

export const CONSOLE_COMMANDS: CommandSpec[] = [
  ...SHARED_SPECS,
  ...OWN_SPECS.slice(0, PLOT_AT),
  PART_COMMAND.spec,
  SCOPE_SPEC,
  ...OWN_SPECS.slice(PLOT_AT),
];

/** The groups of `help` after the shell's File, Edit and View, in the menu bar's order; a group missing here comes last. */
const HELP_GROUP_ORDER = ["File", "Edit", "View", "Items", "Help", "Scopes", "Simulation", "Analysis"];
const groupRank = (defined: DefinedCommand): number => {
  const rank = HELP_GROUP_ORDER.indexOf(defined.definition.group);
  return rank < 0 ? HELP_GROUP_ORDER.length : rank;
};
/** Every command of NodeForge's own, defined once (command-definitions.ts and the item commands), as `help` takes them. */
export const APP_COMMANDS: DefinedCommand[] = [...OWN_COMMANDS, PART_COMMAND.defined, SCOPE_COMMAND.defined]
  .sort((a, b) => groupRank(a) - groupRank(b) || a.definition.name.localeCompare(b.definition.name));

// Native menus, HTML menus and shortcuts already dispatch these IDs through run().
// Parameter-free console commands use that same action route, not a second implementation.
const sharedActions: Record<string, string> = {
  run: "sim.start", pause: "sim.pause",
};
for (const command of CONSOLE_COMMANDS) command.action ??= sharedActions[command.name];

/** Actions not exposed as a direct one-word console command. Dynamic tool/circuit entries are generated separately. */
export const MENU_ONLY_COMMANDS: MenuCommandSpec[] = [
  // App tier (Cmd+] and Cmd+[ are the shell's Arrange keys): R for right, L for left
  { id: "edit.rotate-cw", label: "Rotate clockwise", key: "CmdOrCtrl+Shift+R" },
  { id: "edit.rotate-ccw", label: "Rotate counterclockwise", key: "CmdOrCtrl+Shift+L" },
  { id: "edit.flip-h", label: "Flip horizontal" },
  { id: "edit.flip-v", label: "Flip vertical" },
  { id: "edit.properties", label: "Properties" },
  { id: "draw.select", label: "Select", hint: "Escape" },
  { id: "draw.right-angle-wires", label: "Right-angle wires" },
  { id: "scopes.add", label: "View selected part in scope" },
  { id: "scopes.stack", label: "Stack all" },
  { id: "scopes.unstack", label: "Unstack all" },
  { id: "scopes.combine", label: "Combine all" },
  { id: "scopes.separate", label: "Separate all" },
  { id: "scopes.clear", label: "Remove all scopes" },
  { id: "view.show-current", label: "Show current" },
  { id: "view.show-voltage", label: "Show voltage" },
  { id: "view.show-values", label: "Show values" },
  { id: "view.hover-card", label: "Show hover card" },
  { id: "view.show-wire-jumps", label: "Show wire jumps" },
  { id: "scopes.linked-readout", label: "Linked scope readout" },
  { id: "view.temperature.c", label: "Celsius (°C)" },
  { id: "view.temperature.f", label: "Fahrenheit (°F)" },
  { id: "view.temperature.k", label: "Kelvin (K)" },
  { id: "view.symbols.us", label: "ANSI symbols" },
  { id: "view.symbols.iec", label: "IEC symbols" },
  { id: "view.white-background", label: "White background" },
  { id: "view.current.electron", label: "Electron flow" },
  { id: "view.current.dots", label: "Dots" },
  { id: "view.current.arrows", label: "Arrows" },
  { id: "view.current.squares", label: "Squares" },
  { id: "view.current.steady-band", label: "Steady band for fast current" },
  { id: "view.current.steady-arrows", label: "Steady direction arrows" },
  { id: "view.wheel-zooms", label: "Scroll wheel always zooms" },
  { id: "sim.toggle", label: "Run / pause", key: "CmdOrCtrl+Enter" },
  // App tier: Cmd+Right moves to the end of a line in every text field
  { id: "sim.step", label: "Step", key: "CmdOrCtrl+Shift+K" },
  { id: "sim.operating-point", label: "Find DC operating point" },
  { id: "sim.solver.nodeforge", label: "NodeForge solver" },
  { id: "sim.solver.circuitjs", label: "CircuitJS solver" },
  { id: "sim.power", label: "Power report" },
  { id: "file.export-nfg", label: "NodeForge circuit…" },
  { id: "file.export-xml", label: "CircuitJS XML…" },
  { id: "file.export-text", label: "CircuitJS text…" },
  { id: "file.export-spice", label: "SPICE netlist…" },
  { id: "file.export-selection-image", label: "Selection as image…" },
  { id: "sim.recommend", label: "Recommend settings…" },
  { id: "sim.background-analysis", label: "Analyse circuits in background" },
  { id: "models.library", label: "Model library…" },
];

export const MENU_COMMANDS: MenuCommandSpec[] = [
  ...STANDARD.map(standardCommand),
  ...CONSOLE_COMMANDS.flatMap((command) => command.menu ? [command.menu] : []),
  ...MENU_ONLY_COMMANDS,
];
const menuById = new Map(MENU_COMMANDS.map((command) => [command.id, command]));
export function menuCommand(id: string): MenuCommandSpec {
  const command = menuById.get(id);
  if (!command) throw new Error(`Unregistered menu command: ${id}`);
  return command;
}

// Keep the command catalogue in workflow order for maintainers, but present help alphabetically.
export const HELP_COMMANDS = CONSOLE_COMMANDS.filter((c) => !c.legacy).sort((a, b) => a.name.localeCompare(b.name));

/** Commands usable on the welcome screen. Some commands only have an app-setting form there. */
export const NO_CIRCUIT_COMMANDS = new Set([
  ...SHARED_WITHOUT_DOCUMENT.filter((name) => name !== "panel"),
  ...OWN_COMMANDS.filter((entry) => !entry.definition.document).map((entry) => entry.definition.name),
]);

export function availableWithoutCircuit(name: string, arg = ""): boolean {
  if (NO_CIRCUIT_COMMANDS.has(name)) return true;
  if (name === "analyse") return /^auto(?: (?:on|off))?$/.test(arg);
  if (name === "scope") return /^linked(?: (?:on|off))?$/.test(arg);
  if (name === "temp") return /^unit\s+(?:°?[CFK]|celsius|fahrenheit|kelvin)$/i.test(arg);
  if (name === "panel") return /^(on|off|terminal)$/.test(arg);
  return false;
}

/** Completions are complete input prefixes, so the command is never lost. */
export function completeConsole(line: string, parts: string[], models: string[] = [], context: { scopeTraces?: number[]; tabs?: number; noCircuit?: boolean } = {}): string[] {
  const words = line.trimStart().split(/\s+/);
  const partial = words.pop() ?? "";
  const welcome = context.noCircuit;
  const rootNames = welcome ? [...NO_CIRCUIT_COMMANDS, "analyse", "panel", "scope", "temp"].sort() : HELP_COMMANDS.map((c) => c.name);
  if (welcome && words.length && words[0] !== "help" && !rootNames.includes(words[0])) return [];
  if (welcome && words[0] === "help" && words.length > 1) return [];
  if (welcome && words.length) {
    const [name, action] = words;
    if (["analyse", "scope", "temp", "panel"].includes(name)) {
      const choices = name === "analyse" ? words.length === 1 ? ["auto"] : action === "auto" && words.length === 2 ? ["on", "off"] : []
        : name === "scope" ? words.length === 1 ? ["linked"] : action === "linked" && words.length === 2 ? ["on", "off"] : []
        : name === "temp" ? words.length === 1 ? ["unit"] : action === "unit" && words.length === 2 ? ["C", "F", "K", "celsius", "fahrenheit", "kelvin"] : []
        : words.length === 1 ? ["on", "off", "terminal"] : [];
      return choices.filter((c) => c.toLowerCase().startsWith(partial.toLowerCase())).map((c) => [...words, c].join(" "));
    }
  }
  // plot's verbs act on a scope: complete them as the scope command's, then say them as plot's
  if (words[0] === "plot" && words.length >= 2 && (PLOT_VERBS.includes(words[1]) || words[1] === "mode")) {
    const mode = words[1] === "mode";
    const alias = ["scope", ...(mode ? ["plot"] : [words[1]]), ...words.slice(2), partial].join(" ");
    return completeConsole(alias, parts, models, context)
      .map((c) => c.split(" ")).map((w) => ["plot", ...(mode ? ["mode"] : [w[1]]), ...w.slice(2)].join(" "));
  }
  let choices: string[] = [];
  if (!words.length || (words[0] === "help" && words.length === 1)) choices = rootNames;
  else if ((words.length === 1 && ["info", "select", "set", "model", "slider", "delete", "duplicate", "rotate", "switch"].includes(words[0])) || (words.length === 2 && words[0] === "scope" && words[1] === "add") || (words.length === 2 && words[0] === "slider" && words[1] === "remove")) choices = parts;
  else if (words[0] === "plot" && words.length === 1) choices = ["fft", "mode", ...PLOT_VERBS, ...parts];
  else if (words[0] === "plot" && words.length === 2 && parts.some((p) => p.toLowerCase() === words[1].toLowerCase())) choices = ["V", "I", "P"];
  else if (words[0] === "scope" && words[1] === "move" && words.length === 3) choices = ["above", "below", "left", "right"];
  else if (words[0] === "scope" && words[1] === "move" && (words.length === 2 || words.length === 4))
    choices = (context.scopeTraces ?? []).map((_, i) => String(i + 1));
  else if (words[0] === "model" && words.length === 2) choices = ["custom", ...models];
  else if (words[0] === "models" && words[1] === "check" && words.length === 2) choices = models;
  else if (words[0] === "scope" && words[1] === "add" && words.length === 3) choices = ["V", "I", "P"];
  else if (words[0] === "switch" && words.length === 2) choices = ["on", "off", "status"];
  else if (words[0] === "power" && words[1] === "load" && words.length === 2) choices = parts;
  else if ((words[0] === "dcsweep" || words[0] === "stepsweep" || words[0] === "ac") && words.length === 1) choices = parts;
  else if (words[0] === "power" && words[1] === "load" && words.length === 3) choices = ["on", "off"];
  else if (words[0] === "scope" && words[1] === "plot" && words.length === 3) choices = ["time", "fft", "xy"];
  else if (words[0] === "scope" && words[1] === "measure" && words.length === 3) choices = MEASURES.map((m) => m.key);
  else if (words[0] === "scope" && words[1] === "measure" && words.length === 4) choices = ["on", "off"];
  else if (words[0] === "scope" && words[1] === "export" && words.length === 3) choices = ["csv"];
  else if (words[0] === "scope" && words[1] === "scale" && words.length === 3) choices = ["auto", "V", "A", "W", "C"];
  else if (words[0] === "scope" && words[1] === "trigger" && words.length === 3) choices = ["rising", "falling", "off", "level", "trace"];
  else if (words[0] === "scope" && words[1] === "audio" && words.length === 3) choices = ["on", "off", "mode", "trace"];
  else if (words[0] === "scope" && words[1] === "audio" && words[3] === "mode" && words.length === 4) choices = ["waveform", "pitch", "realtime"];
  else if (words[0] === "scope" && words[1] === "trigger" && words[3] === "level" && words.length === 4) choices = ["midpoint"];
  else if (words[0] === "scope" && ["audio", "trigger"].includes(words[1]) && words[3] === "trace" && words.length === 4)
    choices = Array.from({ length: context.scopeTraces?.[Number(words[2]) - 1] ?? 0 }, (_, i) => String(i + 1));
  else if (words[0] === "scope" && ["remove", "live", "trigger", "audio", "span", "scale", "plot", "measure", "export", "trace"].includes(words[1]) && words.length === 2)
    choices = (context.scopeTraces ?? []).map((_, i) => String(i + 1));
  else if (["tab", "close"].includes(words[0]) && words.length === 1)
    choices = Array.from({ length: context.tabs ?? 0 }, (_, i) => String(i + 1));
  else if ((words[0] === "help" && words.length === 2) || (words[0] === "scope" && words[1] === "help" && words.length === 2)) {
    const topic = words[0] === "help" ? words[1] : "scope";
    choices = [...new Set(CONSOLE_COMMANDS.find((c) => c.name === topic)?.subcommands?.map((c) => c.syntax.split(" ")[1]).filter((c) => c && /^[a-z]/i.test(c)) ?? [])];
  }
  else if (words[0] === "scope" && words[1] === "linked" && words.length === 2) choices = ["on", "off"];
  else if (words[0] === "analyse" && words[1] === "auto" && words.length === 2) choices = ["on", "off"];
  else if (words[0] === "show" && words.length === 3 && words[1] === "current" && ["direction", "steady"].includes(words[2])) choices = ["on", "off"];
  else if (words[0] === "show" && words.length === 2) choices = words[1] === "current" ? ["on", "off", "dots", "arrows", "squares", "steady", "direction"] : ["on", "off"];
  else if (words.length === 1) choices = CONSOLE_COMMANDS.find((c) => c.name === words[0])?.choices ?? [];
  return choices.filter((c) => c.toLowerCase().startsWith(partial.toLowerCase())).map((c) => [...words, c].join(" "));
}
