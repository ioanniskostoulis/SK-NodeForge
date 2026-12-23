// NodeForge's own Terminal commands, each defined once (defineCommand): the shell derives the registry entry, `help`,
// `help <command>`, `<command> -h`, the invalid-usage reply and completion from these. The shared commands (`save`,
// `list`, `help`…) and the item commands (`part`, `scope`) are not here; their help comes from the shell.
// Licensed under the GNU General Public License v2 or later. See LICENSE.
import { defineCommand, type CommandDefinition, type CommandOptionDefinition, type DefinedCommand } from "forge-shell/app/command-definition";
import { HEALTH_COMMAND } from "forge-shell/app/health";
import { MEASURES } from "./scope-measure";

type OptionExtras = Partial<Pick<CommandOptionDefinition, "details" | "example" | "listed">>;
/** One option; the details, example and listing are given only when it has them. */
const option = (name: string, value: string, summary: string, extras: OptionExtras = {}): CommandOptionDefinition =>
  ({ name, value, summary, details: [], example: null, listed: true, ...extras });

type CommandBody = Pick<CommandDefinition, "name" | "group" | "summary"> & Partial<CommandDefinition>;
/** One command; a key it does not use takes its empty value. */
const command = (body: CommandBody): DefinedCommand =>
  defineCommand({ alone: null, details: [], example: null, options: [], defaultOption: null, document: true, listed: true, ...body });

/** A command that takes no option and no value. */
const bare = (name: string, group: string, summary: string, more: Partial<CommandDefinition> = {}): DefinedCommand =>
  command({ name, group, summary, alone: { value: "", summary }, ...more });

/** A command that takes one value, or none. */
const valued = (name: string, group: string, summary: string, value: string, more: Partial<CommandDefinition> = {}): DefinedCommand =>
  command({ name, group, summary, alone: { value, summary }, ...more });

// =====================================================================================================================
// FILE                                                                                 @anchor command-definitions.file
// =====================================================================================================================

const EXPORT = command({
  name: "export", group: "File", summary: "Export the active circuit, or its schematic as an image",
  details: [
    "The browser downloads the export.",
    "An image is the schematic as a drawing, with this circuit's options: the defaults (settings export-format, export-dpi, export-quality), with what its export window changed. A selection draws only the selected parts and wires.",
  ],
  example: "export png selection",
  options: [
    option("nfg", "", "NodeForge circuit file"),
    option("xml", "", "CircuitJS XML file"),
    option("txt", "", "CircuitJS text file"),
    option("spice", "", "SPICE netlist", { details: ["Unsupported SPICE components are reported."] }),
    option("png", "[selection]", "The schematic as a PNG image"),
    option("jpeg", "[selection]", "The schematic as a JPEG image"),
    option("svg", "[selection]", "The schematic as an SVG drawing"),
    option("image", "[selection]", "The schematic in the format last chosen"),
  ],
});
const SPICE = bare("spice", "File", "Print the active circuit's SPICE netlist");
const TABS = bare("tabs", "File", "List circuit tabs", { details: ["Tab numbers start at 1. Lists the active tab and unsaved changes."], document: false });
const TAB = valued("tab", "File", "Switch to a circuit tab", "<number>", { details: ["Use a number from tabs. Switching tabs stops scope audio."], example: "tab 2" });

// =====================================================================================================================
// EDIT                                                                                 @anchor command-definitions.edit
// =====================================================================================================================

const SET = valued("set", "Edit", "Edit a part using inspector property names", "<part> [<property>] [<value>...]", {
  details: [
    "Every property the inspector shows, by its name or symbol: set R1 R 4.7k, set M1 \"Beta tolerance\" 10, set M1 Δβ 10, set M1 heatsink 5, set M1 model IRF540, set M1 vto 2.5 (a custom model's parameter). Without a property, edits the component's primary value; set <part> alone lists what it accepts.",
    "Quote names or values containing spaces. Use \\n inside quoted text for multiple lines.",
    "File-valued properties use the inspector's file picker.",
  ],
  example: "set R1 4.7k",
});
const DELETE = valued("delete", "Edit", "Delete a component", "<part>", { details: ["Deletes only the named component. Supports undo."], example: "delete R1" });
const DUPLICATE = valued("duplicate", "Edit", "Duplicate a component", "<part>", {
  details: ["Creates and selects a copy two grid spaces diagonally from the original. Supports undo."], example: "duplicate R1",
});
const ROTATE = valued("rotate", "Edit", "Rotate a component 90° clockwise", "<part>", { details: ["Rotates and selects the named component. Supports undo."], example: "rotate R1" });
const SWITCH = valued("switch", "Edit", "Toggle or set a switch", "<part> [on|off|status|<position>]", {
  details: [
    "Without a state, advances to the next position. Positions start at 1; use positions for multi-throw switches and logic inputs.",
    "A state of on closes a two-terminal switch and off opens it; status reports the switch's state.",
    "Linked switches operate together. Changes support undo. Momentary switches remain in the selected state until changed again.",
  ],
  example: "switch SW1 on",
});
const MODEL = valued("model", "Edit", "Assign a model or edit a custom parameter", "<part> <model>...", {
  details: [
    "Use models to find model names. Parameter edits require a custom model.",
    "Other forms are model <part> custom, model <part> <parameter> <value> and model <part> save <name>.",
    "The save form keeps a custom model in the model library under a name, and puts the part on it.",
  ],
  example: "model Q1 custom",
});
const MODELS = command({
  name: "models", group: "Edit", summary: "Search, import or check library models", document: false,
  alone: { value: "[<kind>] [<search>...]", summary: "List library models, or search by kind and text" },
  details: ["Checks require desktop ngspice. Review replacements of existing models in the Model library dialog."],
  options: [
    option("import", "[<url>]", "Import models from a file or a URL", { details: ["Import without a URL opens a file picker. Browser URLs require CORS permission."] }),
    option("check", "<name>", "Check a model with ngspice"),
  ],
});
const SLIDER = valued("slider", "Edit", "List, configure or remove adjustable part sliders", "[<part> <property>... <minimum> <maximum> <value> <step>]", {
  details: [
    "Without arguments, lists adjustable sliders. Use inspector property names; quote names with spaces.",
    "Step 0 is continuous. Otherwise, the step must evenly divide the range and include the current value.",
  ],
  example: "slider R1 Resistance 1k 10k 4.7k 100",
  options: [
    option("remove", "<part> <property>...", "Remove a slider"),
    option("help", "", "Show the slider forms", { listed: false }),
  ],
});
const TOLERANCE = command({
  name: "tolerance", group: "Edit", summary: "Toggle variation or set a part's tolerance",
  alone: { value: "[<part> <percent>%]", summary: "Toggle component variation, or set a part's tolerance" },
  details: ["Without an argument, toggles component variation. Component percentages must be between 0% and 100%."],
  options: [
    option("on", "", "Apply component tolerance variation"),
    option("off", "", "Use nominal component values"),
  ],
});
const SEED = command({
  name: "seed", group: "Edit", summary: "Read or change the tolerance seed",
  alone: { value: "[<number>]", summary: "Show the current seed, or set one" },
  details: ["Without an argument, shows the current seed. Accepts 1–99999.", "The same seed reproduces component variation."],
  options: [option("new", "", "Generate another seed")],
});

// =====================================================================================================================
// VIEW                                                                                 @anchor command-definitions.view
// =====================================================================================================================

const SHOW = command({
  name: "show", group: "View", summary: "Configure schematic displays and current markers", document: false,
  alone: { value: "", summary: "List the display settings" },
  details: ["Without arguments, lists display settings. A setting without a state toggles it."],
  example: "show current steady on",
  options: [
    option("current", "[on|off|dot|arrow|square]", "Animated current markers"),
    option("current", "dots|arrows|squares", "Animated current markers", { listed: false }),
    option("current steady", "[on|off]", "The stationary band for fast current", { details: ["Controls the stationary band for fast current."] }),
    option("current direction", "on|off", "Direction arrows for fast current", { details: ["Controls the direction arrows of the stationary band."] }),
    option("voltage", "[on|off]", "Wire voltage colouring"),
    option("values", "[on|off]", "Component values"),
    option("readout", "[on|off]", "Values under the pointer"),
    option("jumps", "[on|off]", "Bridge unconnected conductor crossings"),
  ],
});
const SYMBOLS = command({
  name: "symbols", group: "View", summary: "Choose ANSI or IEC schematic symbols", document: false,
  details: ["Applies to the schematic and toolbar across the app. us and eu remain aliases."],
  options: [
    option("ansi", "", "ANSI schematic symbols"),
    option("iec", "", "IEC schematic symbols"),
    option("us", "", "ANSI schematic symbols", { listed: false }),
    option("eu", "", "IEC schematic symbols", { listed: false }),
  ],
});
const ELECTRON = command({
  name: "electron", group: "View", summary: "Toggle electron-flow direction", document: false,
  alone: { value: "", summary: "Toggle electron-flow direction" },
  details: ["Without an argument, toggles direction."],
  options: [
    option("on", "", "Electron-flow direction"),
    option("off", "", "Conventional-current direction"),
  ],
});
const WHEEL = command({
  name: "wheel", group: "View", summary: "Choose scroll-wheel behaviour", document: false,
  options: [
    option("zoom", "", "Always zoom with the scroll wheel"),
    option("auto", "", "Use the automatic scroll behaviour"),
  ],
});

// =====================================================================================================================
// SCOPES                                                                             @anchor command-definitions.scopes
// =====================================================================================================================

const PLOT = command({
  name: "plot", group: "Scopes", summary: "Create graphs and change what they show",
  alone: { value: "<what>...", summary: "Plot quantities or an expression of them in a new scope" },
  details: [
    "Makes a graph in a new scope: plot <expression> over time; plot <Y> vs <X> as Y against X; plot fft <expression> as a spectrum; plot <part> [quantity] for a part's quantity, or its default traces without one.",
    "Quantities are written as in scope legends: V(R1), I(L1), P(M1), Vgs(M1), Ic(Q1); any quantity a part offers in its scope menu: V, I, P; Vbe, Vbc, Vce, Ib, Ic, Ie on a transistor; Vds, Id, Vgs, Ig on a MOSFET; Tj (junction temperature in °C; TjF in °F, TjK in K, to plot it in two units at once) on a diode or MOSFET with a thermal model; R, Q where parts have them.",
    "Expressions combine them: V(D1)*I(D1), abs(I(L1)), Vgs(M1) - 2; + - * / ^, numbers with SI prefixes (10k, 4.7u), pi, and abs, sqrt, exp, ln, log10, sin, cos, tan, min, max, pow.",
    "plot <expression> in <number> adds one to an existing scope. The other forms (list, remove, live, span, scale, measure, trigger, audio, export, mode) change a scope that exists; help plot <form> for each. Supports undo and saves with the circuit (XML).",
  ],
  example: "plot V(D1) vs I(D1)",
  options: [
    option("fft", "<expression>...", "Plot a spectrum in a new scope", { example: "plot fft V(R1)" }),
    option("list", "", "List the scopes with their traces"),
    option("remove", "<number>", "Remove a scope"),
    option("mode", "<number> <type>", "Choose time, FFT or X-Y", {
      details: [
        "The types are time (trace values over time), fft (frequency spectrum) and xy (first visible trace against the second).",
        "X-Y requires two visible traces. Supports undo and saves with the circuit.",
      ],
      example: "plot mode 1 fft",
    }),
    option("live", "[<number>]", "Return to live view; defaults to scope 1"),
    option("span", "<number> <time>", "Set the full time-window duration", {
      details: [
        "Sets the full live time-window duration, not time per division. Requires a time plot and at least one maximum time step.",
        "Session-only. Native time-scale changes clear this override.",
      ],
      example: "plot span 1 10ms",
    }),
    option("scale", "<number>", "Show vertical scale settings", {
      details: [
        "The unit is V for voltage, A for current, W for power or C for charge; auto fits the visible data.",
        "Manual scale applies to time plots and the selected unit. Per-division must be positive; centre defaults to 0.",
        "Session-only. Without a value, reports automatic or manual settings.",
      ],
      example: "plot scale 1 V 2V 5V",
    }),
    option("scale", "<number> auto", "Fit the vertical scale automatically"),
    option("scale", "<number> <unit> <per-division> [<center>]", "Set a manual vertical scale"),
    option("measure", "<number>", "List measurement visibility", {
      details: [
        `The measurements are ${MEASURES.map((measure) => `${measure.key} (${measure.name})`).join(", ")}.`,
        "Without a measurement, lists visibility states. Measurements appear on time plots beside each trace and describe the visible data, or the stretch between cursors A and B when both are placed.",
        "Supports undo and saves with the circuit.",
      ],
      example: "plot measure 1 rise on",
    }),
    option("measure", "<number> <measurement> <state>", "Show or hide a measurement"),
    option("trigger", "<number>", "Show trigger settings", {
      details: [
        "The edge is rising, falling or off, which disables triggering. Applies to time plots.",
        "Use trace numbers from scope list. Changing the trace resets the level to midpoint.",
        "Level accepts signed values in the trace's unit, such as -20mA, or midpoint for an automatic threshold.",
        "Changes support undo and are saved with the circuit.",
      ],
      example: "plot trigger 1 level 2.5V",
    }),
    option("trigger", "<number> <edge>", "Set the trigger edge"),
    option("trigger", "<number> level <value>", "Set the threshold; use midpoint for automatic level"),
    option("trigger", "<number> trace <trace>", "Select a numbered trace; resets the level to midpoint"),
    option("audio", "<number>", "Show audio settings", {
      details: [
        "A state of on starts or resumes audio and off stops it. The modes are waveform (play at simulation speed), pitch (map values to pitch) and realtime (play the recent waveform at real-time speed).",
        "Mode and trace changes preserve the on/off state. First use selects the first visible trace in waveform mode. Use trace numbers from scope list.",
        "Realtime needs at least 20 ms of recorded circuit time. It loops recent samples while the solver runs slower than 1×.",
        "Only one scope plays at a time. Pausing silences playback. Settings last for the session and are not saved.",
      ],
      example: "plot audio 1 mode realtime",
    }),
    option("audio", "<number> <state>", "Enable or disable audio"),
    option("audio", "<number> mode <mode>", "Choose waveform, pitch or realtime audio"),
    option("audio", "<number> trace <trace>", "Choose a numbered trace"),
    option("export", "<number> csv", "Export recorded trace envelopes", {
      details: [
        "Pauses simulation. Exports all recorded time intervals for visible traces as CSV, with minimum and maximum columns in SI units.",
        "Data is the stored envelope, not individual adaptive solver samples. No silent downsampling or omission of expired data.",
        "Limits: 1000000 cells and 64 MB. Ctrl+C cancels. Browser downloads a file; desktop opens a save dialog.",
      ],
      example: "plot export 1 csv",
    }),
  ],
});

// =====================================================================================================================
// SIMULATION                                                                     @anchor command-definitions.simulation
// =====================================================================================================================

const RUN = command({
  name: "run", group: "Simulation", summary: "Resume simulation or run for a duration",
  alone: { value: "", summary: "Resume continuous simulation" },
  example: "run for 10ms",
  options: [option("for", "<time>", "Run for a duration", {
    details: [
      "Timed runs ignore the speed setting and pause at the first solver step at or after the requested duration.",
      "Ctrl+C cancels. Circuit edits stop the timed run. Partial progress is retained. Limit: 120 seconds of computation.",
    ],
    example: "run for 10ms",
  })],
});
const PAUSE = bare("pause", "Simulation", "Pause simulation");
const STEP = valued("step", "Simulation", "Advance 1–1000 steps while paused", "[<number>]", {
  details: ["Defaults to 1 step. Accepts 1–1000. Pauses the simulation before stepping."], example: "step 10",
});
const RESET = bare("reset", "Simulation", "Reset the simulation", { details: ["Resets simulation time and circuit state."] });
const STATUS = bare("status", "Simulation", "Show simulation state and settings", {
  details: ["Shows the active circuit, simulation state, time, solver, relative tolerance and maximum time step."],
});
const SOLVER = command({
  name: "solver", group: "Simulation", summary: "Show or choose the simulation engine", document: false,
  alone: { value: "", summary: "Show the current engine" },
  details: ["Without an argument, shows the current engine. This is an app setting."],
  options: [
    option("nodeforge", "", "NodeForge's engine: adaptive, error-controlled steps"),
    option("circuitjs", "", "CircuitJS: fixed steps, exactly as CircuitJS"),
    option("accurate", "", "NodeForge's engine, under its older name", { listed: false }),
  ],
});
const RELTOL = valued("reltol", "Simulation", "Show or set the solver's relative tolerance", "[<percent>%]", {
  details: [
    "Without an argument, shows the current tolerance. This app setting applies to the NodeForge solver.",
    "Smaller values require more computation. Relative tolerance does not guarantee total circuit accuracy.",
  ],
  example: "reltol 0.001%", document: false,
});
const ACCURACY = command({
  name: "accuracy", group: "Simulation", summary: "Set relative tolerance or compare with ngspice", listed: false,
  alone: { value: "[<percent>%]", summary: "Set relative tolerance, or compare with ngspice when none is given" },
  details: [
    "Legacy command. Use reltol <percent> to set tolerance or compare to compare with ngspice.",
    "Without an argument, runs the ngspice comparison.",
  ],
  example: "accuracy 0.001%",
  options: [option("check", "", "Compare with ngspice")],
});
const MAXSTEP = valued("maxstep", "Simulation", "Show or set maximum time step", "[<time>]", {
  details: [
    "Without an argument, shows the current value. Use a positive time, such as 50ns.",
    "Limits adaptive steps in the NodeForge solver; sets the fixed step in CircuitJS mode. Also sets the recording interval.",
  ],
  example: "maxstep 50ns",
});
const SPEED = valued("speed", "Simulation", "Show or set simulation speed", "[<multiple>]", {
  details: ["Without an argument, shows the current value. 1x is real time; 0.01x is 100 times slower."], example: "speed 0.01x",
});
const TEMP = command({
  name: "temp", group: "Simulation", summary: "Show or set the circuit's temperature, or the unit it is shown in",
  alone: { value: "[<value> [<unit>]]", summary: "Show or set the circuit's temperature" },
  details: [
    "Without an argument, shows the circuit's temperature (25 °C unless set). A bare number is in the unit shown, which temp unit sets; add C, F or K to use another, as in 185F or 358K. It's saved with the circuit, always in °C.",
    "SPICE device models follow it; parts on CircuitJS models follow it on the NodeForge solver only.",
  ],
  example: "temp 85",
  options: [option("unit", "<unit>", "Choose the temperature display unit")],
});
const SELFHEAT = command({
  name: "selfheat", group: "Simulation", summary: "Toggle self-heating of devices with thermal models",
  alone: { value: "", summary: "Toggle self-heating" },
  details: ["Without an argument, toggles self-heating. Applies to SPICE models with a thermal resistance (diode RTH0, VDMOS RTHJC). It's saved with the circuit."],
  options: [
    option("on", "", "Heat devices by their dissipated power"),
    option("off", "", "Keep devices at the circuit temperature"),
  ],
});
const RAMP = command({
  name: "ramp", group: "Simulation", summary: "Show or set the start-up ramp of the sources",
  alone: { value: "[<time> [<unit>]]", summary: "Show the start-up ramp, or set it over a time" },
  details: [
    "Without an argument, shows the start-up ramp. With a time, every source rises from 0 over it at the start of a run from rest, as if switched on (as LTspice's startup); off (the default) starts them at their values. A run from an operating point has no ramp.",
    "NodeForge solver only. It's saved with the circuit.",
  ],
  example: "ramp 1ms",
  options: [option("off", "", "Start the sources at their values")],
});
const OP = bare("op", "Simulation", "Find the DC operating point", {
  details: ["Finds a DC operating point and resets simulation time. May fail if no solution is found."],
});
const ANALYZE = command({
  name: "analyse", group: "Simulation", summary: "Report settings or control idle analysis",
  alone: { value: "", summary: "Report recommended settings" },
  details: ["Without an option, reports recommended settings; apply runs analysis and applies its recommendations."],
  options: [
    option("apply", "", "Run analysis and apply its recommendations"),
    option("auto", "[on|off]", "Show or change automatic analysis", {
      details: [
        "Without a state, shows the saved app preference. A state of on enables automatic analysis and off disables it.",
        "Automatic analysis starts after 1.5 seconds without edits.",
      ],
    }),
  ],
});

// =====================================================================================================================
// ANALYSIS                                                                         @anchor command-definitions.analysis
// =====================================================================================================================

const DCSWEEP = valued("dcsweep", "Analysis", "Sweep a source's DC value and plot the results", "<source> <start> <stop> <step> <quantity>...", {
  details: [
    "Steps a voltage source's, rail's or current source's DC value from start to stop and finds the operating point at each (from the last), on a copy of the circuit: the running simulation is left as it is.",
    "Plots each quantity (V(R1), I(V1), Ic(Q1) and others, as in plot) against the swept value in a new scope; points without an operating point are gaps. The DC sweep item in a source's right-click menu writes the command for you to edit. NodeForge solver; the result isn't saved with the circuit.",
  ],
  example: "dcsweep V1 0 10 0.1 V(R1) Ic(Q1)",
});
const AC = valued("ac", "Analysis", "Sweep a source's AC frequency and plot a Bode plot", "<source> <fstart> <fstop> [<points>] <quantity>...", {
  details: [
    "Small-signal analysis (SPICE's .ac): linearises the circuit at its operating point and drives it with 1 V (or 1 A) of the source at each frequency, 20 points per decade unless given, on a copy of the circuit: the running simulation is left as it is.",
    "Plots each voltage (V(R2), Vgs(M1) and others, as in plot) in a new scope as a Bode plot: magnitude in dB (relative to 1 V) on the left, phase in degrees dashed on the right. The AC sweep item in a source's right-click menu writes the command for you to edit. NodeForge solver; the result isn't saved with the circuit.",
  ],
  example: "ac V1 10 1Meg V(R2)",
});
const STEPSWEEP = valued("stepsweep", "Analysis", "Run once per value of a part's property and overlay the results", "<part> [<property>] <values>... for <time> <quantity>...", {
  details: [
    "Runs the circuit from the start once per value of the part's property (its main value when none is named, as set does) for the given time, each on a copy: the running simulation is left as it is.",
    "Values: a list (1k,4.7k,10k) or a range (start:stop:step), up to 50 runs. Plots each quantity (as in plot) for every run in one scope, the runs from faint (the first value) to strong (the last). The result isn't saved with the circuit.",
  ],
  example: "stepsweep R1 1k,4.7k,10k for 2ms V(C1)",
});
const POWER = command({
  name: "power", group: "Analysis", summary: "Report average power, losses and efficiency",
  alone: { value: "", summary: "Report average power, losses and efficiency" },
  details: [
    "Averages each part's power over the latest whole cycles (up to 20) of the switch or rectifier whose voltage swings most, or over the run when nothing repeats. MOSFETs split into conduction and switching (both drain voltage and current above 10% of their peaks).",
    "Input is what the sources deliver; output is what the parts marked as loads take; efficiency is output over input.",
  ],
  example: "power load R1 on",
  options: [
    option("reset", "", "Start the averages over"),
    option("load", "<part> [on|off]", "Show or set a part's mark as a load", {
      details: [
        "Without a state, shows the part's mark. A state of on counts the part's power as output and off stops counting it.",
        "The mark is saved with the circuit and supports undo.",
      ],
    }),
  ],
});
const MONTECARLO = valued("montecarlo", "Analysis", "Measure tolerance spread on a circuit copy", "[<runs>]", {
  details: ["Defaults to 20 runs. Accepts 1–200. Measures component tolerance variation on a circuit copy.", "Ctrl+C cancels."],
  example: "montecarlo 20",
});
const COMPARE = bare("compare", "Analysis", "Compare the circuit with ngspice", {
  details: ["Requires ngspice in the desktop app. Compares a copy of the active circuit.", "Ctrl+C cancels the comparison."],
});
const BENCH = valued("bench", "Analysis", "Benchmark a copy of the active circuit", "[<steps>]", {
  details: ["Defaults to 4000 steps. Accepts 1–1000000, with a 10-second computation limit.", "Runs on a circuit copy. Ctrl+C cancels."],
  example: "bench 4000",
});

/** NodeForge's own commands, in the order the registry keeps them (the item commands `part` and `scope` are not here). */
export const OWN_COMMANDS: DefinedCommand[] = [
  SWITCH, STATUS, RELTOL, COMPARE, DELETE, DUPLICATE, ROTATE, TABS, TAB, RUN, PAUSE, STEP, RESET, OP, SOLVER, ACCURACY, SELFHEAT, RAMP,
  TEMP, MAXSTEP, SPEED, ANALYZE, TOLERANCE, SEED, DCSWEEP, AC, STEPSWEEP, POWER, PLOT, SHOW, SYMBOLS, ELECTRON, WHEEL,
  HEALTH_COMMAND, SET, SLIDER, MODEL, MODELS, EXPORT, SPICE, BENCH, MONTECARLO,
];
