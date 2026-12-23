// Licensed under the GNU General Public License v2 or later. See LICENSE.
// NodeForge's Inspector, stated as data: `Inspector.parts()` gives forge-shell's `InspectorParts` (the Simulation and Document
// sections and Part details here, Properties in inspector-properties.ts) and the shell draws them. What moves while the
// circuit runs (the Time readout, Run and Pause, the speed marker, the sliders' readouts) is shown in place through the
// parts' ids; what changes which rows exist (the selection, the solver, the start-up ramp, component variation, the models)
// changes the parts' `key`, or goes through `invalidate` and `host.redraw`.

import { setButtonIcon, setButtonLabel } from "forge-shell/app";
import { setButtonState } from "forge-shell/app/controls";
import { numberText } from "forge-shell/app/formats";
import type { InspectorParts, RowPart, SectionPart } from "forge-shell/app/parts";
import { setTip } from "forge-shell/app/tips";
import { spiceModelOf, WireElm } from "../engine";
import { readValue, si } from "./format";
import { formatTemperature, parseTemperature, temperatureSymbol } from "./temperature";
import { MAX_SPEED_RATIO, MIN_SPEED_RATIO, type SimulationModel } from "./model";
import { onSettingsChange, settings, updateSettings } from "./settings";
import { newSeed } from "./document";
import { buttonsRow, checkRow, type Choice, choiceRow, numberRow, readRow } from "./inspector-rows";
import { hasPartSlider, type LiveSlider, type PropertiesContext, propertiesSection, type SliderFold } from "./inspector-properties";

/** The keys of the Inspector's sections. */
type SectionKey = "simulation" | "circuit" | "properties" | "pointer";
export const SECTION_KEYS: SectionKey[] = ["simulation", "circuit", "properties", "pointer"];

/** SPEED_STOPS: 1-2-5 steps from 10⁻⁸ to 100 × real time (log₁₀ values), ticked at each decade, real time marked. */
const SPEED_LOW = Math.log10(MIN_SPEED_RATIO), SPEED_HIGH = Math.log10(MAX_SPEED_RATIO);
const SPEED_STOPS: number[] = (() => {
  const stops: number[] = [];
  for (let d = SPEED_LOW; d <= SPEED_HIGH; d++) {
    stops.push(d);
    if (d < SPEED_HIGH) stops.push(d + Math.log10(2), d + Math.log10(5));
  }
  return stops;
})();
const SPEED_TICKS = Array.from({ length: SPEED_HIGH - SPEED_LOW + 1 }, (_, i) => SPEED_LOW + i).map((value) => ({ value, major: value === 0 || value === SPEED_LOW || value === SPEED_HIGH }));
/** Scale labels under the speed dial: every other decade, real time and the top. */
const SPEED_LABELS = [-8, -6, -4, -2, 0, 2].map((d) => ({ value: d, text: d === 0 ? "1×" : d === 2 ? "100×" : `10${superscript(d)}` }));

function superscript(n: number): string {
  return String(n).replace(/[-0-9]/g, (c) => "⁻⁰¹²³⁴⁵⁶⁷⁸⁹"["-0123456789".indexOf(c)]);
}

/**
 * A typed speed: a multiple of real time ("1", "0.01×", "1/1000", "2·10⁻⁶", "10%") or circuit time
 * per second ("2 ms/s"). NaN if it isn't one.
 */
export function parseSpeed(text: string): number {
  let s = text.trim().replace(/\s*(×|x|real ?time)$/i, "");
  if (s.endsWith("%")) return readValue(s.slice(0, -1), "") / 100;
  const perSecond = s.match(/^(.*?)\s*\/\s*s$/);
  if (perSecond) return readValue(perSecond[1], "s");
  const fraction = s.match(/^([\d.e+-]+)\s*\/\s*([\d.e+-]+)$/);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  // superscript powers of ten: "10⁻⁶", "2·10⁻⁶"
  s = s.replace(/[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => "e" + m.replace(/./g, (c) => "-0123456789"["⁻⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(c)]));
  s = s.replace(/^(\d*\.?\d*)\s*[·*]?\s*10e/, (_, m: string) => `${m || "1"}e`);
  return readValue(s, "");
}

/** The start-up ramp's time when it's switched on (LTspice's `startup`: 20 µs). */
export const DEFAULT_STARTUP_RAMP = 20e-6;

/** NodeForge solver tolerances offered (relative error per step), smallest first. */
export const RELTOL_CHOICES: [number, string][] = [
  [1e-6, "0.0001%"],
  [1e-5, "0.001%"],
  [1e-4, "0.01%"],
  [1e-3, "0.1%"],
];

/** Dot speed range, as 1-2-5 multipliers of the reference speed (the stops and labels are their log₁₀). */
const DOT_MIN = 0.1, DOT_MAX = 5;
const DOT_MULTIPLES = [0.1, 0.2, 0.5, 1, 2, 5];
const DOT_STOPS = DOT_MULTIPLES.map((m) => Math.log10(m));
const DOT_TICKS = DOT_MULTIPLES.map((m) => ({ value: Math.log10(m), major: m === 1 }));
const DOT_LABELS = DOT_MULTIPLES.map((m) => ({ value: Math.log10(m), text: `${m}×` }));

/** A circuit-time ratio as a multiple of real time: 100×, 1×, 0.004×, 2·10⁻⁶×. */
export function timesRealTime(r: number): string {
  if (!(r > 0)) return "0×";
  if (r >= 0.001) return `${+r.toPrecision(2)}×`;
  const e = Math.floor(Math.log10(r));
  const sup = String(e).replace(/[-0-9]/g, (c) => "⁻⁰¹²³⁴⁵⁶⁷⁸⁹"["-0123456789".indexOf(c)]);
  const m = +(r / 10 ** e).toPrecision(2);
  return `${m === 1 ? "" : `${m}·`}10${sup}×`;
}

export type RecommendState = "ready" | "waiting" | "analyzing" | "empty";

/** How the Recommend settings… button looks in each state: enabled, busy label and tip. */
const RECOMMEND = {
  ready: { disabled: false, busy: null, tip: "Recommend time step, simulation speed and scope scale." },
  waiting: { disabled: true, busy: null, tip: "Waiting for editing to finish." },
  analyzing: { disabled: false, busy: "Analysing circuit…", tip: "Analysing the circuit." },
  empty: { disabled: true, busy: null, tip: "Add components to analyse the circuit." },
} as const;

/** What the shell hands back for a part by its id (`app.inspectorPart`). */
interface SliderHandle { set(value: number): void; marker(value: number | null): void }
interface ValueHandle { set(value: string | number): void }
interface CheckHandle { set(checked: boolean): void }

export interface InspectorHost {
  run(id: string): void;
  /** Apply a change to the circuit as one undoable step; the Inspector is drawn again after it. */
  edit(change: () => void): void;
  /** A change made over time (a slider dragged): from begin to end, one undoable step. */
  beginChange(): void;
  endChange(): void;
  /** Circuit name for the Circuit section. */
  circuitName(): string;
  /** Why the circuit cannot take this name, or null. */
  circuitNameProblem(name: string): string | null;
  /** Clear the selection (the circuit's link in a part's Properties path). */
  selectNone(): void;
  /** Give the circuit this name (it has passed `circuitNameProblem`). */
  renameCircuit(name: string): void;
  /** A message for the Messages log (the inspector shows none of its own, so it never changes size). */
  report(kind: "error" | "warning", text: string): void;
  /** The frame's: draw the parts again (`app.redrawInspector`), a part by its id (`app.inspectorPart`), open a section (`app.revealInspector`). All do nothing before the frame exists. */
  redraw(): void;
  part<T = unknown>(id: string): T | null;
  reveal(sectionKey: SectionKey): void;
  /** The shell's hover details (`createHoverDetails`), which Part details adopts, or null. */
  details(): { element: HTMLElement; show(lines: readonly string[] | null): void } | null;
}

/**
 * The notes about the circuit's settings and run that the inspector used to show under its
 * fields, as [key, kind, text]: they go to the Messages log, logged when they appear.
 */
export function circuitNotes(model: SimulationModel): [string, "warning" | "info", string][] {
  const notes: [string, "warning" | "info", string][] = [];
  const r = model.speedRatio, reached = model.achievedRatio;
  if (model.running && reached !== null && reached < 0.7 * r && model.circuit.simulatedElements.length > 0 && !model.sim.stopMessage) {
    notes.push(["speed limited", "info", `Simulation speed limited to ${si(reached, "s", true)} per second (${timesRealTime(reached)}).`]);
  }
  if (model.running && settings.showCurrent && model.circuit.simulatedElements.length && !model.currentsVisible) {
    notes.push(["currents small", "info", "All currents are below the 1 nA display threshold."]);
  }
  const step = stepWarningText(model);
  if (step) notes.push([`step ${step}`, "warning", step]);
  const loose = model.sim.looseSteps;
  if (loose) notes.push(["loose steps", "warning", "Steps accepted without full convergence (as CircuitJS would), so results there are less certain."]);
  if (settings.solver !== "nodeforge" && !model.sim.adjustTimeStep && model.circuit.elements.some((e) => spiceModelOf(e))) {
    notes.push(["fixed steps", "warning", "Use the NodeForge solver for SPICE models. Fixed steps may fail during fast switching."]);
  }
  return notes;
}

/** A warning when the time step is too long for the fastest source to be followed (fewer than ~20 steps a cycle). */
function stepWarningText(model: SimulationModel): string | null {
  const src = model.fastestSource();
  const dt = model.sim.maxTimeStep;
  if (src === null || dt <= 1 / (20 * src.frequency)) return null;
  const name = model.designator(src.elm);
  const need = si(1 / (20 * src.frequency), "s", true, 2);
  return dt >= 1 / src.frequency
    ? `Longer than a cycle of the ${si(src.frequency, "Hz", true)} source${name ? ` ${name}` : ""}: it can't be followed. Use ≤ ${need}.`
    : `Too coarse for the ${si(src.frequency, "Hz", true)} source${name ? ` ${name}` : ""}: use ≤ ${need} for an accurate waveform.`;
}

/** A stable number for an object, to tell one model or part from another in the parts' key. */
const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (thing: object): number => {
  let id = ids.get(thing);
  if (id === undefined) ids.set(thing, id = nextId++);
  return id;
};

/**
 * The right-hand panel, after CircuitJS's side panel: run controls and speeds, circuit details, the properties of the
 * selected part with its sliders, and the info box for the part in focus.
 */
export class Inspector {
  private revision = 0;
  private cache: InspectorParts | null = null;
  private recommendState: RecommendState = "ready";
  /** The Slider fold's selection, and the sliders of the drawn Properties that follow the part. */
  private readonly fold: SliderFold = { part: null, index: 0 };
  private live: LiveSlider[] = [];
  /** The id of the Properties row the focus goes to (`focusProperties`). */
  private firstField: string | null = null;
  /** What the parts in place last showed, so a tick that changes nothing writes nothing. */
  private shown = { running: false, speed: 0, marker: null as number | null, dot: 0, text: new Map<string, string>() };
  private time = "0 s";
  private showingText = "Part under pointer";

  constructor(private model: SimulationModel, private readonly host: InspectorHost) {
    onSettingsChange(() => {
      this.host.part<CheckHandle>("electron-flow")?.set(!settings.conventionalCurrent);
      this.showSpeeds();
      // the solver or the temperature unit changed elsewhere: the rows that follow them
      if (this.cache && this.key() !== this.cache.key) this.host.redraw();
    });
  }

  /** The parts of the Inspector now; the frame draws them again when the key changes. */
  parts(): InspectorParts {
    const key = this.key();
    if (this.cache?.key !== key) this.cache = this.build(key);
    return this.cache;
  }

  setModel(model: SimulationModel): void {
    this.model = model;
    this.redraw();
  }

  /** Everything the parts say may have changed: build them again at the next draw. */
  private invalidate(): void {
    this.revision++;
    this.cache = null;
  }

  private redraw(): void {
    this.invalidate();
    this.host.redraw();
  }

  /** What the rows that exist depend on: when it changes, the Inspector is drawn again. */
  private key(): string {
    const { model, host } = this;
    const selected = model.selected;
    return [
      this.revision, idOf(model), selected ? idOf(selected) : "-", host.circuitName(), settings.solver, settings.temperatureUnit,
      model.circuit.options.startupRamp > 0, model.tolerance.enabled,
      selected ? model.sliders.filter((slider) => slider.elm === selected).length : 0, hasPartSlider(selected),
      numberText("0.5"), // the number format, for the drop-down's labels
    ].join("|");
  }

  /**
   * A change from one of the Inspector's own rows. The row already shows what was typed or ticked, so the Inspector is not drawn
   * again (its field would be destroyed under the person's hands): the parts keep their key, and a row whose change decides
   * which rows exist (or that the model refused) asks for a redraw itself. Anything else that edits the circuit (the sheet, undo,
   * the Terminal) reaches `refreshProperties(true)` and draws it again.
   */
  private quiet = 0;
  private edit = (change: () => void): void => {
    this.quiet++;
    try { this.host.edit(change); } finally { this.quiet--; }
  };
  /** An edit that may be refused (a value out of range): a refusal draws the row's real value again. */
  private tryEdit = (change: () => boolean): void => {
    let accepted = true;
    this.edit(() => { accepted = change(); });
    if (!accepted) this.redraw();
  };

  private build(key: string): InspectorParts {
    const { model } = this;
    this.shown = { running: model.running, speed: Math.log10(model.speedRatio), marker: this.reachedMarker(), dot: Math.log10(settings.dotSpeed), text: new Map() };
    const selected = model.selected;
    const context: PropertiesContext = {
      model, edit: this.edit, tryEdit: this.tryEdit, redraw: () => this.redraw(), report: (kind, text) => this.host.report(kind, text), selectNone: () => this.host.selectNone(),
      circuitName: () => this.host.circuitName(), undo: () => this.sliderUndo(true), show: (id, position) => this.host.part<SliderHandle>(id)?.set(position),
      live: [], fold: this.fold,
    };
    const props = propertiesSection(context, selected);
    this.live = context.live;
    const sections: SectionPart[] = [this.simulation(), this.circuit(), ...(props.section ? [props.section] : []), this.details()];
    this.firstField = props.first;
    return { key, sections };
  }

  // ===================================================================================================================
  // SIMULATION                                                                             @anchor inspector.simulation
  // ===================================================================================================================

  /** Where the speed really runs when the computer can't keep up, on the dial (the note itself goes to the Messages log: circuitNotes). */
  private reachedMarker(): number | null {
    const { model } = this;
    const reached = model.achievedRatio;
    // an empty circuit, or one stopped by an error, doesn't advance: that's not the computer's limit
    const limited = model.running && reached !== null && reached < 0.7 * model.speedRatio && model.circuit.simulatedElements.length > 0 && !model.sim.stopMessage;
    return limited && reached > 0 ? Math.min(SPEED_HIGH, Math.max(SPEED_LOW, Math.log10(reached))) : null;
  }

  /** Undo for a slider of the circuit's: each drag or step one change; `redraw` shows the part's values after it. */
  private sliderUndo(redraw: boolean): { begin(): void; end(): void } {
    return {
      begin: () => this.host.beginChange(),
      end: () => {
        this.host.endChange();
        if (redraw) this.refreshProperties(true);
      },
    };
  }

  private simulation(): SectionPart {
    const { model, host } = this;
    const tolerance = model.tolerance;
    const rows: RowPart[] = [
      buttonsRow("simulation-actions", [
        { label: model.running ? "Pause" : "Run", icon: model.running ? "pause" : "play", primary: true, onClick: () => host.run("sim.toggle") },
        { label: "Reset", icon: "reset", onClick: () => host.run("sim.reset") },
        { label: "Step", icon: "step", disabled: model.running, onClick: () => host.run("sim.step") },
      ]),
      // speed on a log scale around real time, snapping to 1-2-5 steps, ticks at each decade and labels at every other one;
      // the readout can be typed into, double-click goes back to the circuit's own speed
      {
        id: "speed", part: "slider",
        spec: {
          label: "Simulation speed", value: Math.log10(model.speedRatio), min: SPEED_LOW, max: SPEED_HIGH, step: 1, scale: "linear", stops: SPEED_STOPS,
          ticks: SPEED_TICKS, labels: SPEED_LABELS, marker: this.shown.marker,
          reset: () => (model.fileSpeedRatio > 0 ? Math.log10(model.fileSpeedRatio) : null),
          format: (v) => timesRealTime(10 ** v), typeable: true,
          // a speed ratio or a rate ("0.01×", "2 ms/s"), kept to the dial's range as the model keeps it
          parse: (text) => {
            const ratio = parseSpeed(text);
            return ratio > 0 ? Math.min(SPEED_HIGH, Math.max(SPEED_LOW, Math.log10(ratio))) : null;
          },
          disabled: false, undo: this.sliderUndo(false),
          onChange: (v) => {
            model.speedRatio = 10 ** v;
            this.shown.speed = Math.log10(model.speedRatio);
          },
          tip: "Set simulation speed relative to real time. 1× is real time.",
        },
      },
      {
        id: "dot-speed", part: "slider",
        spec: {
          label: "Current marker speed", value: Math.log10(settings.dotSpeed), min: Math.log10(DOT_MIN), max: Math.log10(DOT_MAX), step: 1, scale: "linear", stops: DOT_STOPS,
          ticks: DOT_TICKS, labels: DOT_LABELS, reset: 0, format: (v) => `${+(10 ** v).toPrecision(2)}×`, typeable: true,
          parse: (text) => {
            const multiple = readValue(text.trim().replace(/\s*(×|x)$/i, ""), "");
            return multiple > 0 ? Math.log10(Math.min(DOT_MAX, Math.max(DOT_MIN, multiple))) : null;
          },
          disabled: false, undo: null,
          onChange: (v) => {
            this.shown.dot = v;
            updateSettings({ dotSpeed: 10 ** v });
          },
          tip: "Set animation speed. The largest current sets the reference speed; smaller currents move proportionally slower.",
        },
      },
      // dots move with conventional current (+ to −) unless electron flow is ticked
      checkRow("Electron flow", !settings.conventionalCurrent, (on) => updateSettings({ conventionalCurrent: !on }), null, "electron-flow"),
      // component tolerances: how the run varies the parts (part of the circuit, saved with it, so undoable edits)
      checkRow("Ideal parts", !tolerance.enabled, (ideal) => this.edit(() => model.setTolerance(!ideal, tolerance.seed)),
        "Use nominal component values. Disable to apply tolerances set in each component's properties."),
    ];
    if (tolerance.enabled) {
      rows.push(
        // a seed is an integer, not a quantity: no unit and no SI prefixes
        numberRow("Seed", tolerance.seed, "", {
          show: (v) => String(v), read: (text) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN), expects: "Enter a whole number, 0 or more.", step: 1,
          commit: (v) => this.edit(() => model.setTolerance(true, Math.max(0, Math.round(v)))),
          tip: "Set the random seed for reproducible component variation.",
        }),
        buttonsRow("new-seed", [{ label: "New seed", tip: "Generate another set of component values within their tolerances.", onClick: () => this.edit(() => model.setTolerance(true, newSeed())) }]),
      );
    }
    return { key: "simulation", title: "Simulation", place: "workspace", rows };
  }

  /** Availability of the on-demand recommendation while background analysis runs. */
  setRecommendState(state: RecommendState): void {
    this.recommendState = state;
    const button = this.host.part<HTMLElement>("recommend")?.querySelector("button");
    if (!button) return;
    const look = RECOMMEND[state];
    setButtonState(button, { disabled: look.disabled, busy: look.busy });
    setTip(button, look.tip);
  }

  // ===================================================================================================================
  // DOCUMENT                                                                                 @anchor inspector.document
  // ===================================================================================================================

  private circuit(): SectionPart {
    const { model, host } = this;
    const name = host.circuitName();
    const accurate = settings.solver === "nodeforge";
    const options = model.circuit.options;
    const look = RECOMMEND[this.recommendState];
    const rows: RowPart[] = [
      // the facts first: its name (the blank sheet behind the welcome screen has none to rename), how far it has run, how many parts it has
      name
        ? {
          id: "name", part: "value",
          spec: {
            label: "Name", type: "text", value: name, unit: null, editable: "rename", step: null, width: "fill", disabled: false, tip: null,
            // a name the circuit cannot take says why in Messages
            onCommit: (value) => {
              const problem = host.circuitNameProblem(String(value));
              if (problem) return problem;
              host.renameCircuit(String(value));
              return true;
            },
          },
        }
        : readRow("Name", "", "name"),
      readRow("Time", this.time, "time"),
      readRow("Parts", String(this.partCount()), "parts"),
      // then its options
      // solver: NodeForge's error-controlled steps, or CircuitJS's fixed ones (app settings)
      choiceRow("Solver", settings.solver, [["nodeforge", "NodeForge"], ["circuitjs", "CircuitJS"]], (v) => {
        updateSettings({ solver: v as "nodeforge" | "circuitjs" });
        this.redraw();
      }, "NodeForge controls the step by its error. CircuitJS uses fixed steps, as the original does."),
    ];
    if (accurate) {
      rows.push(choiceRow("Relative tolerance", String(settings.relTol), RELTOL_CHOICES.map(([v, text]): Choice => [String(v), numberText(text)]),
        (v) => updateSettings({ relTol: Number(v) }), "Set the solver's relative error tolerance. Smaller values require more computation."));
    }
    // stored in °C; shown and typed in the app's unit (°C, °F or K; a typed suffix wins)
    rows.push(
      numberRow("Temperature", options.temperature, temperatureSymbol(), {
        show: (celsius) => formatTemperature(celsius), read: (text) => parseTemperature(text), step: 1,
        commit: (v) => this.tryEdit(() => v > -273.15 && (model.setTemperature(v), true)),
        tip: "Set the temperature of SPICE device models. CircuitJS models follow it in the NodeForge solver only.",
      }),
      checkRow("Self-heating", options.selfHeating, (v) => this.edit(() => model.setSelfHeating(v)),
        "Heat devices by the power they dissipate. Applies to SPICE models with a thermal resistance (diode RTH0, VDMOS RTHJC)."),
    );
    if (accurate) {
      // the start-up ramp: sources rise from 0 over its time at the start of a run from rest
      const ramp = options.startupRamp;
      rows.push(checkRow("Start-up ramp", ramp > 0, (v) => this.edit(() => model.setStartupRamp(v ? DEFAULT_STARTUP_RAMP : 0)),
        "Raise every source from 0 at the start of a run, as if switched on (not after an operating point)."));
      if (ramp > 0) {
        rows.push(numberRow("Ramp time", ramp, "s", {
          commit: (v) => this.tryEdit(() => v > 0 && (model.setStartupRamp(v), true)), tip: "How long the sources take to reach their values.",
        }));
      }
    }
    rows.push(
      numberRow(accurate ? "Maximum time step" : "Time step", model.sim.maxTimeStep, "s", {
        commit: (v) => this.tryEdit(() => v > 0 && (model.setTimeStep(v), true)),
        tip: accurate ? "Limit the solver time step and set the recording interval." : "Set the time interval per calculation. Smaller steps require more computation.",
      }),
      buttonsRow("recommend", [{ label: "Recommend settings…", disabled: look.disabled, busy: look.busy, tip: look.tip, onClick: () => host.run("sim.recommend") }]),
    );
    return { key: "circuit", title: "Document", place: "document", rows };
  }

  private partCount(): number {
    return this.model.circuit.elements.filter((e) => !(e instanceof WireElm)).length;
  }

  // ===================================================================================================================
  // PART DETAILS                                                                         @anchor inspector.part-details
  // ===================================================================================================================

  /** What is under the pointer, or selected: the first row says which, then the shell's hover details. */
  private details(): SectionPart {
    const details = this.host.details();
    return {
      key: "pointer", title: "Part details", place: "extras",
      rows: [
        readRow("Showing", this.showingText, "showing"),
        { id: "details", part: "info", spec: { noun: "part", lines: null, ...(details ? { adopt: { element: details.element, show: (lines) => details.show(lines) } } : {}) } },
      ],
    };
  }

  // ===================================================================================================================
  // UPDATES                                                                                   @anchor inspector.updates
  // ===================================================================================================================

  /** Open a section and bring it into view (Project properties… in the sheet's menu). */
  reveal(key: SectionKey): void { this.host.reveal(key); }

  /** Focus the first field of the properties (double-click on a part). */
  focusProperties(): void {
    this.refreshProperties(true);
    this.host.reveal("properties");
    const row = this.firstField ? this.host.part<{ element?: HTMLElement } | HTMLElement>(this.firstField) : null;
    const element = row && ("element" in row && row.element ? row.element : (row as HTMLElement));
    const target = element?.querySelector<HTMLElement>('.renameable, input:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex="0"]');
    if (!target) return;
    target.focus();
    // a value row opens its field on Return
    if (target.classList.contains("renameable")) target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    else if (target instanceof HTMLInputElement) target.select();
  }

  /** The selection changed or the part was edited elsewhere (undo): show its current values. `force` draws the Inspector again even if nothing seems to have changed. */
  refreshProperties(force = false): void {
    if (force) {
      // (an edit from the Inspector's own row keeps what is drawn)
      if (!this.quiet) this.redraw();
    } else if (this.cache && this.key() !== this.cache.key) this.host.redraw();
  }

  /** The speed dial and the marker follow the model; the current marker's dial follows the setting. */
  private showSpeeds(): void {
    const { host, model, shown } = this;
    const speed = host.part<SliderHandle>("speed");
    if (speed) {
      const at = Math.log10(model.speedRatio);
      if (Math.abs(at - shown.speed) > 1e-9) { shown.speed = at; speed.set(at); }
      const marker = this.reachedMarker();
      if (marker !== shown.marker) { shown.marker = marker; speed.marker(marker); }
    }
    const dot = host.part<SliderHandle>("dot-speed");
    const dotAt = Math.log10(settings.dotSpeed);
    if (dot && Math.abs(dotAt - shown.dot) > 1e-9) { shown.dot = dotAt; dot.set(dotAt); }
  }

  /** A readout part, written only when its text changed. */
  private say(id: string, text: string): void {
    if (this.shown.text.get(id) === text) return;
    this.shown.text.set(id, text);
    this.host.part<ValueHandle>(id)?.set(text);
  }

  /** Run becomes Pause (label and icon) and Step goes off while the simulation runs, in place. */
  private showRunning(): void {
    const { host, model } = this;
    const buttons = host.part<HTMLElement>("simulation-actions")?.querySelectorAll<HTMLButtonElement>("button");
    if (!buttons || buttons.length < 3) return;
    const [run, , step] = buttons;
    step.disabled = model.running;
    if (this.shown.running === model.running) return;
    this.shown.running = model.running;
    setButtonLabel(run, model.running ? "Pause" : "Run");
    setButtonIcon(run, model.running ? "pause" : "play");
  }

  /** Refresh the live values (called a few times per second). */
  update(time: string, pinned: boolean): void {
    // the selection changed, or a part's own slider came or went (a pot's type changed): the Properties again
    this.refreshProperties();
    this.time = time;
    this.showRunning();
    this.showSpeeds();
    this.say("time", time);
    this.say("parts", String(this.partCount()));
    for (const slider of this.live) {
      const now = `${slider.position()}|${slider.text()}`;
      if (now === slider.shown) continue;
      slider.shown = now;
      this.host.part<SliderHandle>(slider.id)?.set(slider.position());
    }
    this.showingText = pinned ? "Selected part" : "Part under pointer";
    this.say("showing", this.showingText);
  }
}
