// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { fitBounds, type Rect } from "forge-shell/app/content-selection";
import {
  type Adjustable, adjustablePosition, adjustableValue, CapacitorElm, chooseFormat, Circuit, type CircuitElm, type CircuitFormat,
  CurrentElm, DiodeElm, editItem, FuseElm, GroundElm, type GridPoint, InductorElm, MosfetElm, PlaceholderElm, pointKey, RailElm,
  ResistorElm, ScopeFlag, type ScopeSpec, ScopeValue, setEditValue, Simulator, SwitchElm, VoltageElm, visiblePlots, Waveform, WireElm,
  writeCircuit, ZenerElm, ChipElm, CustomCompositeElm, CustomLogicElm, VCCSElm, TransistorElm, PotElm, TransformerElm,
  LEDElm, GraphicElm, LabeledNodeElm, OutputElm, ProbeElm, ScopeElm, LogicOutputElm, BusSplitterElm, InstructionDisplayElm, scopeElmSpec, setScopeElmSpec, createNew,
  ignoredParams, junctionTemperature, JfetElm, DarlingtonElm, UnijunctionElm, SCRElm, TriacElm, DiacElm, VaractorElm, TunnelDiodeElm, TappedTransformerElm,
  RelayElm, RelayCoilElm, RelayContactElm, LampElm, CrystalElm, AmmeterElm, AudioOutputElm, ThreePhaseMotorElm,
  MotorProtectionSwitchElm, SparkGapElm, MemristorElm, SweepElm, AnalogSwitchElm, OpAmpElm, GateElm, InverterElm,
  TriodeElm, LogicInputElm, BusLogicInputElm, CrossSwitchElm, Switch2Elm, OTAElm, NortonAmpElm,
  BatteryElm, AMElm, OhmMeterElm, WattmeterElm, TestPointElm, StopTriggerElm, DataRecorderElm, LDRElm, ThermistorNTCElm,
  DCMotorElm, ComparatorElm, TriStateElm, DelayBufferElm, OptocouplerElm, OpAmpRealElm, DPDTSwitchElm, MBBSwitchElm,
  CustomTransformerElm, spiceModelOf, spicePolarity, withSpiceModel, isSpicePart, partClassName, defineModels, findModel, modelText, tunableMosfetCard, type SpiceModel,
} from "../engine";
import { si } from "./format";
import { moveScope, type ScopeDropEdge } from "./scope-layout";
import { circuitJSLabel, isPlainCircuitJSModel, modelLabel as labelOf } from "./model-catalog";
import { settings } from "./settings";
import { formatTemperature } from "./temperature";
import { modelLibrary } from "./model-library";
import { CurrentFlow } from "./current-flow";
import { isSource, PowerMeter } from "./power";
import { defaultQuantities, quantitiesFor, readQuantity } from "./scope-quantities";
import { parseExpr, refsOf, sourceExpr } from "./scope-expr";
import { Tolerance } from "./tolerance";
import type { PlacedLabel } from "./labels";
import { isTransformer } from "./transformer-geometry";
import { distanceToBox, distanceToElement } from "./part-distance";
import { ExprTrace, MATH_OPS, type MathOp, MathTrace, ScopeTrace } from "./scope-traces";
import { ScopeRuntime, SHEET_SCOPES } from "./scope-runtime";

// =====================================================================================================================
// GIVEN VALUES                                                                                      @anchor model.given
// =====================================================================================================================

/** Simulation speed range, as circuit time per real second: 10⁻⁸ to 100 × real time. */
export const MAX_SPEED_RATIO = 100;
export const MIN_SPEED_RATIO = 1e-8;

/** Timesteps per second of wall-clock time for each unit of CircuitJS's iteration count. */
const STEPS_PER_ITERATION = 160;

/** The longest frame the simulation catches up on (s): a slower frame runs as this long. */
const MAX_FRAME_S = 0.1;

/** How long one frame may spend simulating. */
const FRAME_BUDGET_MS = 25;

/** The wall-clock time over which the speed reached is averaged (s). */
const RATE_WINDOW_S = 0.5;

/** 0 °C in kelvin. */
const ZERO_CELSIUS_K = 273.15;

/** A new circuit's CircuitJS "Simulation Speed" (iteration count) and "Current Speed" (1–100), before its file sets them. */
const DEFAULT_ITER_COUNT = 10;
const DEFAULT_CURRENT_BAR = 50;

/** A new scope's speed and its plots: voltage, current and the plot itself. */
const DEFAULT_SCOPE_SPEED = 64;
const DEFAULT_SCOPE_FLAGS = ScopeFlag.showVoltage | ScopeFlag.showCurrent | ScopeFlag.plots;

/** A parameter sweep: the runs it takes, the timesteps of all its runs together and the samples kept of each run. */
const MAX_SWEEP_RUNS = 50;
const MAX_SWEEP_STEPS = 5e6;
const SWEEP_SAMPLES = 1000;

/** A DC or AC sweep: the most points it takes. */
const MAX_SWEEP_POINTS = 10000;

/** Silicon's usual junction limit (°C), where the schematic's heat glow turns fully red. */
const TJ_LIMIT_C = 150;

/** Room around the drawing that Fit leaves for labels, which grow when zoomed out (world units). */
const FIT_MARGIN = 64;

// =====================================================================================================================
// MODEL STATE AND LOADING                                                                           @anchor model.state
// Sliders, undo snapshots and the model: loading, restarting and SPICE models (scopes are scope-runtime.ts).
// =====================================================================================================================

/** A slider from the circuit file, bound to an element (indices change as the circuit is edited). */
export interface Slider {
  adj: Adjustable;
  elm: CircuitElm;
  /** 0–100. */
  position: number;
  /** Sliders that follow this one (shared sliders in CircuitJS). */
  followers: { adj: Adjustable; elm: CircuitElm }[];
}

/** A restorable copy of the circuit (for undo). */
export interface Snapshot {
  text: string;
  designators: (string | null)[];
  triggers?: ScopeRuntime["view"]["trigger"][];
}

/** Owns one circuit and its simulator, and advances it in step with the display. */
export class SimulationModel {
  circuit!: Circuit;
  readonly sim = new Simulator();
  loadError: string | null = null;

  /** Circuits open paused; Run (or ⌘↩) starts them. */
  running = false;
  /** CircuitJS "Simulation Speed" (iteration count). */
  iterCount = DEFAULT_ITER_COUNT;
  /** CircuitJS "Current Speed" slider (1–100); kept for the file, the dots scale themselves. */
  currentBar = DEFAULT_CURRENT_BAR;
  /** The speed the circuit was loaded with (what the speed dial's double-click returns to). */
  fileSpeedRatio = 0;
  /** Circuit time per real second actually reached lately (null until measured, or while paused). */
  achievedRatio: number | null = null;
  private rateWindow = { wall: 0, sim: 0 };
  /** Component tolerances: on for new circuits, as the file says otherwise (CircuitJS files: off). */
  readonly tolerance = new Tolerance();
  /** Each part's average power over the latest cycles (the power report). */
  readonly power = new PowerMeter();
  readonly currentFlow = new CurrentFlow();

  /** Whether the circuit's currents are big enough to move the dots (false: all under 1 nA). */
  get currentsVisible(): boolean {
    return this.currentFlow.currentsVisible;
  }
  /** Selected parts; `selected` is the one the inspector shows. */
  readonly selection = new Set<CircuitElm>();
  scopes: ScopeRuntime[] = [];
  sliders: Slider[] = [];

  /** Reference designators (R1, C2, …), stable while editing. */
  private readonly designators = new Map<CircuitElm, string>();
  /** Points where three or more terminals meet. */
  junctions: GridPoint[] = [];
  /** Terminals connected to nothing. */
  openPins: GridPoint[] = [];
  /** Label positions, computed by the renderer on first draw. */
  labelLayout: Map<CircuitElm, PlacedLabel[]> | null = null;
  private terminalAt = new Map<string, [CircuitElm, number]>();

  private lastFrame: number | null = null;
  /** Fractional timesteps owed to the simulation (it may need less than one step per frame). */
  private stepDebt = 0;

  constructor(text: string) {
    let circuit: Circuit;
    try {
      circuit = Circuit.parse(text);
    } catch (e) {
      circuit = new Circuit();
      this.loadError = (e as Error).message;
    }
    this.load(circuit);
    this.iterCount = circuit.options.iterCount;
    this.currentBar = circuit.options.currentBar;
    // speeds are capped at 100 × real time
    if (this.speedRatio > MAX_SPEED_RATIO) this.speedRatio = MAX_SPEED_RATIO;
    this.fileSpeedRatio = this.speedRatio;
    // Like CircuitJS, loading only resets time: elements keep the state stored in the file
    // (capacitor voltages, inductor currents). The Reset button resets them too.
    this.restart(false);
  }

  /** Install a (re)loaded circuit: simulator, sliders, scopes, designators. */
  private load(circuit: Circuit, designators?: (string | null)[]): void {
    this.circuit = circuit;
    modelLibrary.upgradeLegacyThermalModels(circuit.elements.map((e) => spiceModelOf(e) ?? "").filter(Boolean));
    const o = circuit.options;
    const sim = this.sim;
    sim.maxTimeStep = o.maxTimeStep;
    sim.minTimeStep = o.minTimeStep;
    sim.adjustTimeStep = o.adjustTimeStep;
    sim.solverType = o.solverType;
    this.applySolverSettings();
    this.tolerance.enabled = o.tolerance?.on ?? false;
    this.tolerance.seed = o.tolerance?.seed ?? 1;
    sim.useCircuitOptions(circuit.options);
    sim.setElements(circuit.simulatedElements);
    sim.stopMessage = null;
    this.power.reset();
    sim.onTimeStep = () => {
      this.power.sample(sim, circuit.elements);
      for (const s of this.scopes) s.sample(sim);
      for (const s of this.sheetScopes.values()) s.sample(sim);
    };

    for (const s of this.scopes ?? []) s.reset();
    this.scopes = [];
    for (const spec of circuit.scopes) this.addScopeFromSpec(spec);
    for (const s of this.sheetScopes?.values() ?? []) s.reset();
    this.sheetScopes = new Map();
    this.syncSheetScopes();
    this.sliders = [];
    circuit.adjustables.forEach((adj) => {
      const elm = this.element(adj.elementIndex);
      if (!elm) return;
      if (adj.sharedWith !== null) {
        const master = circuit.adjustables[adj.sharedWith];
        const s = this.sliders.find((x) => x.adj === master);
        s?.followers.push({ adj, elm });
        return;
      }
      const item = editItem(elm, adj.editItem);
      if (item) this.sliders.push({ adj, elm, position: Math.max(0, Math.min(100, adjustablePosition(adj, item.value))), followers: [] });
    });
    this.selection.clear();
    this.designators.clear();
    if (designators) circuit.elements.forEach((e, i) => designators[i] && this.designators.set(e, designators[i]!));
    if (this.dockSheetScopes()) this.sim.setElements(this.circuit.simulatedElements);
    this.assignDesignators();
    this.analyzeTopology();
    this.labelLayout = null;
  }

  /**
   * With scopes on the schematic off: the ones there move to the scope panel (each in a column of its own) and their
   * elements go; true when there were any. In a loaded file, done after everything that refers to parts by index.
   */
  private dockSheetScopes(): boolean {
    if (SHEET_SCOPES.on) return false;
    const elms = this.circuit.elements.filter((e): e is ScopeElm => e instanceof ScopeElm);
    for (const e of elms) this.dockScope(e);
    return elms.length > 0;
  }

  /** The circuit's element at a file index, or null. */
  element(index: number): CircuitElm | null {
    return this.circuit.elements[index] ?? null;
  }

  /** The Reset button: time and the elements' state start over. */
  reset(): void {
    this.restart(true);
  }

  private restart(resetElements: boolean): void {
    if (resetElements) {
      this.sim.reset();
      this.sim.stopMessage = null;
      if (this.circuit.options.autoDCOnReset) {
        // the NodeForge solver finds a real operating point; CircuitJS takes one DC step
        if (this.sim.accurate) this.sim.solveOperatingPoint();
        else this.sim.dcAnalysisFlag = true;
      }
    } else this.sim.resetTime();
    this.sim.simRunning = true;
    this.stepDebt = 0;
    this.currentFlow.reset();
    for (const s of this.allScopes) s.reset();
  }

  /**
   * Set a part's SPICE model by name and refresh the circuit. Returns the same part.
   */
  setSpiceModel(e: CircuitElm, name: string | null): CircuitElm {
    withSpiceModel(e, name);
    this.circuitChanged();
    return e;
  }

  /** A diode's, MOSFET's, JFET's or transistor's model as it's named to the user ("custom" for a custom one), or null. */
  modelLabel(e: CircuitElm): string | null {
    if (!isSpicePart(e)) return null;
    if (this.isCustomModel(e)) return "custom";
    if (e.spiceModel) return labelOf(e.spiceModel);
    if (e instanceof TransistorElm) return circuitJSLabel(e.modelName, null, "bjt");
    return circuitJSLabel(e.modelName, e.model, e instanceof MosfetElm ? "mosfet" : "diode");
  }

  /** Is the part on a custom model (its own, dialled in its properties)? */
  isCustomModel(e: CircuitElm): boolean {
    return /^custom_/i.test(spiceModelOf(e) ?? "");
  }

  /**
   * The SPICE card a part's model is (a subcircuit has none), as its properties show it and a
   * custom model starts from: a CircuitJS MOSFET model as a stand-alone level 1 card.
   */
  modelCard(e: CircuitElm): SpiceModel | null {
    if (!isSpicePart(e)) return null;
    if (!e.spiceModel && e instanceof MosfetElm && !(e instanceof JfetElm)) return tunableMosfetCard(e.model!, e.pnp);
    return e.spiceCard();
  }

  /**
   * Give a part a custom model of its own, starting from the model it's on: a copy of its card
   * (a MOSFET on a subcircuit starts from a plain VDMOS). Stored in the circuit like any model.
   */
  useCustomModel(e: CircuitElm): void {
    if (!isSpicePart(e) || this.isCustomModel(e)) return;
    const pnp = spicePolarity(e);
    const card = this.modelCard(e);
    const name = newCustomName();
    const text = card ? modelText(card, name) : `.model ${name} VDMOS(${pnp < 0 ? "PCHAN" : ""})`;
    defineModels(text);
    e.setSpiceModel(name);
    this.circuitChanged();
  }

  /**
   * Set a parameter of a part's custom model (null: leave it out, SPICE's default). A model other
   * parts share too (a duplicated part) is copied first, so only this part changes.
   */
  setCustomParam(e: CircuitElm, key: string, value: number | null): void {
    if (!isSpicePart(e) || !this.isCustomModel(e)) return;
    const card = e.spiceCard();
    if (!card) return;
    const params = new Map(card.params);
    if (value === null) params.delete(key);
    else params.set(key, value);
    const shared = this.circuit.elements.some((x) => x !== e && spiceModelOf(x)?.toLowerCase() === e.spiceModel.toLowerCase());
    const name = shared ? newCustomName() : card.name;
    defineModels(modelText({ ...card, params }, name));
    e.setSpiceModel(name);
    this.circuitChanged();
  }

  /**
   * Put a diode or MOSFET on one of CircuitJS's own models (by name): a plain CircuitJS part again
   * (a MOSFET takes the model's threshold and β).
   */
  useCircuitJSModel(e: CircuitElm, name: string): void {
    if (!isSpicePart(e)) return;
    e.setSpiceModel("");
    e.setModel(name);
    e.setPoints();
    this.circuitChanged();
  }

  /**
   * Call after changing elements in place (added, removed, moved, values edited): refreshes the
   * simulator, designators, connectivity, sliders and scopes.
   */
  circuitChanged(): void {
    this.syncSheetScopes();
    this.dockSheetScopes();
    const els = new Set(this.circuit.elements);
    for (const ce of this.circuit.elements) ce.initBoundingBox();
    this.sim.useCircuitOptions(this.circuit.options);
    this.sim.setElements(this.circuit.simulatedElements);
    this.sim.stopMessage = null;
    this.sim.analyzeFlag = true;
    for (const e of [...this.selection]) if (!els.has(e)) this.selection.delete(e);
    for (const e of [...this.designators.keys()]) if (!els.has(e)) this.designators.delete(e);
    this.sliders = this.sliders.filter((s) => els.has(s.elm));
    for (const s of this.sliders) s.followers = s.followers.filter((f) => els.has(f.elm));
    for (const s of this.scopes) {
      const kept = s.traces.filter((t) => els.has(t.elm));
      if (kept.length === s.traces.length) continue;
      // a trace's part was deleted: the recording's traces no longer line up, so start over
      s.traces.splice(0, s.traces.length, ...kept);
      s.reset();
    }
    this.scopes = this.scopes.filter((s) => s.traces.length > 0);
    this.assignDesignators();
    this.analyzeTopology();
    this.labelLayout = null;
  }

  /** The circuit as it stands, with sliders and scopes written back into it. */
  private syncCircuit(): Circuit {
    const c = this.circuit;
    const index = new Map(c.elements.map((e, i) => [e, i] as const));
    c.options.iterCount = this.iterCount;
    c.options.currentBar = this.currentBar;
    // tolerance settings, once a circuit has them (CircuitJS files have none until turned on)
    const t = this.tolerance;
    if (t.enabled || c.options.tolerance) c.options.tolerance = { on: t.enabled, seed: t.seed };
    const adjustables: Adjustable[] = [];
    for (const s of this.sliders) {
      const master = adjustables.length;
      adjustables.push({ ...s.adj, elementIndex: index.get(s.elm)!, sharedWith: null });
      for (const f of s.followers) adjustables.push({ ...f.adj, elementIndex: index.get(f.elm)!, sharedWith: master });
    }
    c.adjustables = adjustables;
    // expression traces are written with their parts by number, and their places in the scope
    const exprSource = (t: ExprTrace) => sourceExpr(t.ast, (r) => {
      const refs = refsOf(t.ast), x = t.refs[refs.findIndex((y) => y.label === r.label && y.part === r.part)];
      return `${x.quantity.label}(#${index.get(x.elm)})`;
    });
    const plain = (t: ScopeTrace) => !(t instanceof MathTrace) && !(t instanceof ExprTrace);
    const spec = (s: ScopeRuntime): ScopeSpec => ({
      // a scope of expressions alone still needs one CircuitJS plot: its first part's voltage
      plots: s.traces.some(plain)
        ? s.traces.filter(plain).map((t) => ({ elementIndex: index.get(t.elm)!, value: t.value }))
        : [{ elementIndex: index.get(s.traces[0].elm)!, value: 0 }],
      expr: s.traces.flatMap((t, i) => t instanceof ExprTrace ? [{ position: i, text: exprSource(t) }] : []),
      exprOnly: !s.traces.some(plain),
      math: s.traces.filter((t): t is MathTrace => t instanceof MathTrace).map((t) => ({ op: t.op, a: s.traces.indexOf(t.a), b: t.b ? s.traces.indexOf(t.b) : null })),
      measures: [...s.measures],
      view: s.encodeView(),
      speed: s.speed, showVoltage: s.has(ScopeFlag.showVoltage), showCurrent: s.has(ScopeFlag.showCurrent), position: s.position, text: null, flags: s.flags,
      trigger: s.view.trigger.edge || s.view.trigger.trace || s.view.trigger.level !== null
        ? { edge: s.view.trigger.edge as 0 | 1 | -1, trace: Math.max(0, Math.min(s.traces.length - 1, s.view.trigger.trace)), level: s.view.trigger.level }
        : undefined,
    });
    // (a sweep's scope is a result, not saved)
    c.scopes = this.scopes.filter((s) => !s.sweep).map(spec);
    // scopes on the sheet keep their definition in their element (part numbers change with edits)
    for (const [elm, s] of this.sheetScopes) if (s.traces.length) setScopeElmSpec(elm, { ...spec(s), position: 0 });
    return c;
  }

  // ===================================================================================================================
  // FILE, UNDO AND RUN CLOCK                                                                   @anchor model.file-clock
  // Writing the circuit back to a file, undo snapshots, and advancing the simulation with the display: tolerances,
  // temperature, speed and the solver.
  // ===================================================================================================================

  /** The circuit in a file format: `preferred` unless that would lose something. */
  serialize(preferred: CircuitFormat): { text: string; format: CircuitFormat } {
    const c = this.syncCircuit();
    const format = chooseFormat(c, preferred);
    return { text: writeCircuit(c, format), format };
  }

  /** A copy of the circuit to undo to. */
  snapshot(): Snapshot {
    // (an .nfg circuit is kept as XML here: the same content, and snapshots are taken on every edit)
    const { text } = this.serialize(this.circuit.format === "nfg" ? "xml" : this.circuit.format);
    return { text, designators: this.circuit.elements.map((e) => this.designators.get(e) ?? null), triggers: this.scopes.filter((s) => !s.sweep).map((s) => ({ ...s.view.trigger })) };
  }

  /** Restore a snapshot (undo/redo). The simulation keeps its time; element state comes from the snapshot. */
  restore(s: Snapshot): void {
    const format = this.circuit.format;
    const c = Circuit.parse(s.text);
    c.format = format;
    // what the file says about itself isn't part of an edit
    c.meta = this.circuit.meta;
    c.nfgExtra = this.circuit.nfgExtra;
    // scope views are the view, as the schematic's zoom is: undo and redo leave them as they are (a
    // scope still in its place with the same traces keeps its view, time scale and X-Y axes; its
    // trigger comes from the snapshot below)
    const signature = (sc: ScopeRuntime) => sc.traces.map((t) => `${t instanceof MathTrace ? "math" : this.designator(t.elm) ?? "?"}:${t.value}`).join(",");
    const viewsOf = (scopes: ScopeRuntime[]) => scopes.map((sc) => ({ signature: signature(sc), view: sc.view, speed: sc.speed, xyAuto: sc.xyAuto, xyManual: sc.xyManual }));
    const panel = () => this.scopes.filter((sc) => !sc.sweep), sheet = () => [...this.sheetScopes.values()];
    const panelViews = viewsOf(panel()), sheetViews = viewsOf(sheet());
    this.load(c, s.designators);
    const keep = (scopes: ScopeRuntime[], views: typeof panelViews) => scopes.forEach((sc, i) => {
      const kept = views[i];
      if (!kept || kept.signature !== signature(sc)) return;
      Object.assign(sc.view, { ...kept.view, trigger: sc.view.trigger });
      sc.speed = kept.speed;
      sc.xyAuto = kept.xyAuto;
      sc.xyManual = kept.xyManual;
    });
    keep(panel(), panelViews);
    keep(sheet(), sheetViews);
    // Undo must restore playback controls as well as the circuit and its time step.
    this.iterCount = c.options.iterCount;
    this.currentBar = c.options.currentBar;
    s.triggers?.forEach((trigger, i) => { if (this.scopes[i]) Object.assign(this.scopes[i].view.trigger, trigger); });
  }

  /**
   * Run as many timesteps as are due since the previous frame (CirSim's steprate logic),
   * limited to FRAME_BUDGET_MS of computation per frame. `now` is in seconds.
   */
  advance(now: number): void {
    const last = this.lastFrame;
    this.lastFrame = now;
    if (last === null) return;
    const dt = Math.min(now - last, MAX_FRAME_S);
    if (!this.running || dt <= 0) {
      this.achievedRatio = null;
      this.rateWindow = { wall: 0, sim: 0 };
      return;
    }
    const t0 = this.sim.t;

    // timeStepCount increments per second of wall-clock time
    const steprate = STEPS_PER_ITERATION * this.iterCount;
    this.stepDebt = Math.min(this.stepDebt + steprate * dt, steprate * MAX_FRAME_S + 1);
    if (this.stepDebt >= 1 || this.sim.analyzeFlag) {
      const due = Math.max(1, Math.floor(this.stepDebt));
      const deadline = performance.now() + FRAME_BUDGET_MS;
      const start = this.sim.timeStepCount;
      this.simulate(() => this.sim.update((done) => done >= due || performance.now() >= deadline));
      this.stepDebt = Math.max(0, this.stepDebt - (this.sim.timeStepCount - start));
      // a stop trigger pauses the simulation (upstream: setSimRunning(false))
      if (!this.sim.simRunning && this.sim.stopMessage === null) {
        this.running = false;
        this.sim.simRunning = true;
      }
    }
    this.measureRate(dt, this.sim.t - t0);
    if (settings.showCurrent && this.running) this.currentFlow.advance(this.circuit.simulatedElements, dt, settings.dotSpeed, !settings.conventionalCurrent);
  }

  /** Average the speed reached over RATE_WINDOW_S of wall-clock time. */
  private measureRate(wall: number, sim: number): void {
    const w = this.rateWindow;
    w.wall += wall;
    w.sim += sim;
    if (w.wall >= RATE_WINDOW_S) {
      this.achievedRatio = w.sim / w.wall;
      this.rateWindow = { wall: 0, sim: 0 };
    }
  }

  /** A tab that isn't shown doesn't run; when it comes back, don't count the time it was away. */
  pauseClock(): void {
    this.lastFrame = null;
  }

  /** Advance exactly one timestep (for stepping while paused). */
  step(): void {
    this.simulate(() => this.sim.update(() => true));
  }

  /** Run the simulator with the parts' tolerances in place, then put the nominal values back. */
  private simulate(run: () => void): void {
    this.tolerance.apply(this.circuit.elements, (e) => this.designator(e));
    try {
      run();
    } finally {
      this.tolerance.restore();
    }
  }

  /** Turn tolerances on (with a seed) or off: ideal parts. */
  setTolerance(on: boolean, seed = this.tolerance.seed): void {
    this.tolerance.enabled = on;
    this.tolerance.seed = seed;
    this.circuit.options.tolerance = { on, seed };
    this.toleranceChanged();
  }

  /** The circuit's temperature (°C) for its SPICE devices; they're rebuilt for it at the next step. */
  setTemperature(celsius: number): void {
    this.circuit.options.temperature = celsius;
    this.sim.temperature = celsius + ZERO_CELSIUS_K;
    this.sim.analyzeFlag = true;
  }

  /** The start-up ramp (s; 0: off): sources rise from 0 over it at the start of a run from rest (the next one). */
  setStartupRamp(seconds: number): void {
    this.circuit.options.startupRamp = seconds;
    this.sim.startupRamp = seconds;
  }

  /** Self-heating on or off: devices whose models give a thermal resistance heat up (rebuilt at the next step). */
  setSelfHeating(on: boolean): void {
    this.circuit.options.selfHeating = on;
    this.sim.selfHeating = on;
    this.sim.analyzeFlag = true;
  }

  /** Tolerance settings changed: the parts' values must be stamped again. */
  toleranceChanged(): void {
    this.sim.analyzeFlag = true;
  }

  /**
   * Simulation speed as circuit time per real second (1 = real time). CircuitJS stores an
   * iteration count instead (160 × count timesteps per second), which files keep.
   */
  get speedRatio(): number {
    return STEPS_PER_ITERATION * this.iterCount * this.sim.maxTimeStep;
  }
  set speedRatio(r: number) {
    this.iterCount = Math.min(MAX_SPEED_RATIO, Math.max(MIN_SPEED_RATIO, r)) / (STEPS_PER_ITERATION * this.sim.maxTimeStep);
  }

  /** The solver from the app settings: NodeForge's (error-controlled steps) or CircuitJS's fixed steps. */
  applySolverSettings(): void {
    const accurate = settings.solver === "nodeforge";
    if (this.sim.accurate !== accurate || this.sim.relTol !== settings.relTol) {
      this.sim.accurate = accurate;
      this.sim.relTol = settings.relTol;
      // switching solvers mid-run: start the step size over
      this.sim.analyzeFlag = true;
    }
  }

  /**
   * Set the circuit to its DC operating point (capacitor voltages and inductor currents), from
   * where it then runs. Returns how it was found, or null if it couldn't be.
   */
  findOperatingPoint(): string | null {
    const method = this.sim.solveOperatingPoint();
    if (method) {
      this.sim.resetTime();
      this.stepDebt = 0;
      for (const s of this.allScopes) s.reset();
    }
    return method;
  }

  /** Change the time step (accuracy) without changing how fast the circuit plays. */
  setTimeStep(dt: number): void {
    const r = this.speedRatio, old = this.sim.maxTimeStep;
    this.circuit.options.maxTimeStep = this.sim.maxTimeStep = this.sim.timeStep = dt;
    this.speedRatio = r;
    // scopes keep their time per division too
    for (const s of this.allScopes) s.retime(old, dt, this.sim.t);
  }

  /**
   * The fastest periodic source, for judging the time step: a time step needs ~20 steps per
   * cycle to follow a signal, and one longer than a cycle can't see it at all.
   */
  fastestSource(): { elm: CircuitElm; frequency: number } | null {
    let best: { elm: CircuitElm; frequency: number } | null = null;
    for (const e of this.circuit.elements) {
      let f = 0;
      if (e instanceof VoltageElm && e.waveform !== Waveform.dc && e.waveform !== Waveform.noise && e.waveform !== Waveform.variable) f = e.frequency;
      else if (e instanceof SweepElm) f = Math.max(e.maxF, e.minF);
      else if (e instanceof AMElm) f = e.carrierfreq;
      if (f > 0 && (!best || f > best.frequency)) best = { elm: e, frequency: f };
    }
    return best;
  }

  // ===================================================================================================================
  // SCOPES ON THE MODEL                                                                            @anchor model.scopes
  // The scope panel's and the sheet's scopes: read from their stored definitions, docked and undocked, placed, stacked
  // and given traces (scopes themselves are scope-runtime.ts).
  // ===================================================================================================================

  /** Scopes drawn on the sheet (CircuitJS's undocked scopes), by their element. */
  sheetScopes = new Map<ScopeElm, ScopeRuntime>();

  /** Every scope: the scope panel's, then those on the sheet. */
  get allScopes(): ScopeRuntime[] {
    return [...this.scopes, ...this.sheetScopes.values()];
  }

  /** A scope's traces from its stored definition (parts by index), or null if none is left. */
  private scopeFromSpec(spec: ScopeSpec): ScopeRuntime | null {
    let traces: ScopeTrace[] = [];
    // keep hidden voltage/current plots too: the scope's settings can show them again
    for (const p of spec.plots) {
      const elm = this.element(p.elementIndex);
      if (elm && !(elm instanceof PlaceholderElm)) traces.push(new ScopeTrace(elm, p.value));
    }
    // expression traces at their places (a scope of expressions alone drops its stand-in plot)
    const exprs = (spec.expr ?? []).flatMap((e) => {
      try { const t = this.traceFor(e.text); return [{ position: e.position, trace: t }]; } catch { return []; }
    });
    const complete = traces.length === spec.plots.length && exprs.length === (spec.expr ?? []).length;
    if (spec.exprOnly && exprs.length) traces = [];
    else if (!visiblePlots(spec).length || !traces.length) return null;
    for (const e of exprs.sort((a, b) => a.position - b.position)) traces.splice(Math.min(e.position, traces.length), 0, e.trace);
    if (!traces.length) return null;
    // math traces refer to traces by index: only when every part is still there
    if (complete) {
      for (const m of spec.math ?? []) {
        const a = traces[m.a], b = m.b === null ? null : traces[m.b];
        if (a && !(a instanceof MathTrace) && (m.b === null || (b && !(b instanceof MathTrace))) && MATH_OPS.includes(m.op as MathOp)) traces.push(new MathTrace(m.op as MathOp, a, b));
      }
    }
    const flags = spec.flags | (spec.showVoltage ? ScopeFlag.showVoltage : 0) | (spec.showCurrent ? ScopeFlag.showCurrent : 0);
    const s = new ScopeRuntime(Math.max(1, spec.speed), traces, flags);
    s.position = spec.position;
    for (const key of spec.measures ?? []) s.measures.add(key);
    if (spec.view) s.decodeView(spec.view);
    if (spec.trigger && spec.trigger.trace < traces.length) Object.assign(s.view.trigger, spec.trigger);
    return s;
  }

  /**
   * Scopes for the scope elements on the sheet: new ones read, deleted ones dropped, traces kept to parts that exist. A
   * scope left without a trace goes, as it does in the scope panel.
   */
  private syncSheetScopes(): void {
    const els = new Set(this.circuit.elements);
    for (const [elm, s] of this.sheetScopes) {
      if (!els.has(elm)) {
        s.reset();
        this.sheetScopes.delete(elm);
        continue;
      }
      const kept = s.traces.filter((t) => els.has(t.elm));
      if (kept.length !== s.traces.length) {
        s.traces.splice(0, s.traces.length, ...kept);
        s.reset();
      }
      if (!kept.length) {
        this.sheetScopes.delete(elm);
        this.circuit.elements = this.circuit.elements.filter((e) => e !== elm);
      }
    }
    for (const e of this.circuit.elements) {
      if (!(e instanceof ScopeElm) || this.sheetScopes.has(e)) continue;
      const spec = scopeElmSpec(e);
      const s = spec && this.scopeFromSpec(spec);
      if (s) this.sheetScopes.set(e, s);
    }
  }

  /**
   * Scopes ▸ Undock: put a scope on the sheet, in a box `w` × `h` at (x, y). Returns the element
   * (the caller adds it as an edit, so it can be undone).
   */
  undockScope(scope: ScopeRuntime, x: number, y: number, w: number, h: number): ScopeElm {
    const elm = createNew(ScopeElm, x, y) as ScopeElm;
    elm.setPosition(x, y, x + w, y + h);
    const index = new Map(this.circuit.elements.map((e, i) => [e, i] as const));
    setScopeElmSpec(elm, {
      plots: scope.traces.map((t) => ({ elementIndex: index.get(t.elm)!, value: t.value })),
      speed: scope.speed, showVoltage: scope.has(ScopeFlag.showVoltage), showCurrent: scope.has(ScopeFlag.showCurrent), position: 0, text: null, flags: scope.flags,
    });
    // the scope itself moves (its recording too)
    this.scopes = this.scopes.filter((x) => x !== scope);
    this.arrangeScopes();
    scope.position = 0;
    this.circuit.elements.push(elm);
    this.sheetScopes.set(elm, scope);
    return elm;
  }

  /** Dock a scope on the sheet: back in the scope panel (a column of its own); its element goes. */
  dockScope(elm: ScopeElm): void {
    const s = this.sheetScopes.get(elm);
    this.circuit.elements = this.circuit.elements.filter((e) => e !== elm);
    if (!s) return;
    this.sheetScopes.delete(elm);
    s.position = this.nextColumn();
    this.scopes.push(s);
  }

  /** The column after the scope panel's last one (0 when it's empty). */
  private nextColumn(): number {
    return this.scopes.length ? Math.max(...this.scopes.map((x) => x.position)) + 1 : 0;
  }

  /** A scope from its stored definition, added to the scope panel (none when nothing of it is left). */
  private addScopeFromSpec(spec: ScopeSpec): void {
    const s = this.scopeFromSpec(spec);
    if (!s) return;
    this.scopes.push(s);
    this.arrangeScopes();
  }

  /** "View in Scope": voltage and current of one element, in a column of its own. */
  addScope(elm: CircuitElm): ScopeRuntime | null {
    if (elm instanceof PlaceholderElm) return null;
    const s = new ScopeRuntime(DEFAULT_SCOPE_SPEED, defaultQuantities(elm).map((v) => new ScopeTrace(elm, v)), DEFAULT_SCOPE_FLAGS);
    s.position = this.nextColumn();
    this.scopes.push(s);
    return s;
  }

  /**
   * Scopes in column order (stacked ones together, keeping their order) with the columns numbered
   * 0, 1, 2… (as CircuitJS keeps them).
   */
  arrangeScopes(): void {
    const columns = [...new Set(this.scopes.map((s) => s.position))].sort((a, b) => a - b);
    for (const s of this.scopes) s.position = columns.indexOf(s.position);
    this.scopes = this.scopes.map((s, i) => [s, i] as const).sort((a, b) => a[0].position - b[0].position || a[1] - b[1]).map(([s]) => s);
  }

  /** Drop a scope on another's edge in the scope panel; false when it doesn't move. */
  moveScope(source: ScopeRuntime, target: ScopeRuntime, edge: ScopeDropEdge): boolean {
    const next = moveScope(this.scopes, source, target, edge);
    if (!next) return false;
    this.scopes = next;
    return true;
  }

  /** The places a drag in the scope pane gives (each scope's id as text, its column), in their new order; false when nothing matches. */
  placeScopes(places: readonly { id: string; column: number }[]): boolean {
    const next = places.map((place) => this.scopes.find((s) => String(s.id) === place.id));
    if (next.length !== this.scopes.length || next.some((s) => !s)) return false;
    places.forEach((place, i) => { next[i]!.position = place.column; });
    this.scopes = next as ScopeRuntime[];
    return true;
  }

  /** Stack a scope under the scope(s) in the column to its left. */
  stackScope(scope: ScopeRuntime): void {
    if (scope.position === 0) return;
    scope.position--;
    this.arrangeScopes();
  }

  /** Take a scope out of its stack, into a column of its own just after. */
  unstackScope(scope: ScopeRuntime): void {
    for (const s of this.scopes) if (s.position > scope.position) s.position++;
    scope.position++;
    this.arrangeScopes();
  }

  /** Is the scope stacked with others? */
  isStacked(scope: ScopeRuntime): boolean {
    return this.scopes.some((s) => s !== scope && s.position === scope.position);
  }

  /** Scopes ▸ Stack All: every scope in one column. */
  stackScopes(): void {
    for (const s of this.scopes) s.position = 0;
    this.arrangeScopes();
  }

  /** Scopes ▸ Unstack All: every scope in a column of its own. */
  unstackScopes(): void {
    this.scopes.forEach((s, i) => (s.position = i));
  }

  /** Add a value of an element to an existing scope (CircuitJS "Add to Existing Scope"). */
  addToScope(scope: ScopeRuntime, elm: CircuitElm, value: number = defaultQuantities(elm)[0]): void {
    if (scope.traces.some((t) => t.elm === elm && t.value === value)) return;
    scope.addTrace(new ScopeTrace(elm, value));
    scope.reset();
  }

  /** Show or hide a value type in a scope, adding traces for its parts if needed. */
  toggleScopeValue(scope: ScopeRuntime, value: number): void {
    const flag = value === ScopeValue.voltage ? ScopeFlag.showVoltage : value === ScopeValue.current ? ScopeFlag.showCurrent : 0;
    // the scope's parts that offer this quantity
    const elms = [...new Set(scope.traces.filter((t) => !(t instanceof MathTrace)).map((t) => t.elm))]
      .filter((e) => quantitiesFor(e).some((x) => x.value === value));
    const base = (t: ScopeTrace) => !(t instanceof MathTrace) && t.value === value;
    if (flag) {
      scope.toggle(flag);
      if (scope.has(flag)) for (const e of elms) if (!scope.traces.some((t) => base(t) && t.elm === e)) scope.addTrace(new ScopeTrace(e, value));
    } else if (scope.traces.some(base)) {
      scope.clearXYChoice();
      scope.traces.splice(0, scope.traces.length, ...scope.traces.filter((t) => !base(t)));
      scope.pruneMath();
    } else {
      for (const e of elms) scope.addTrace(new ScopeTrace(e, value));
    }
    if (!scope.traces.some((t) => !(t instanceof MathTrace))) this.removeScope(scope.id);
    scope.reset();
  }

  /**
   * A trace for an expression typed in the terminal: one quantity (V(R1)) is an ordinary trace,
   * anything more an expression trace. Parts are named by designator (or #index, as files keep
   * them); quantities by their legend label (V, I, P, Vgs, Ic…; V, I and P work on any part that
   * has them). Throws an Error saying what's wrong.
   */
  traceFor(text: string): ScopeTrace {
    const ast = parseExpr(text);
    const refs = refsOf(ast).map((r) => {
      const elm = r.part.startsWith("#") ? this.element(Number(r.part.slice(1)))
        : this.circuit.elements.find((e) => this.designator(e)?.toLowerCase() === r.part.toLowerCase()) ?? null;
      if (!elm || elm instanceof PlaceholderElm) throw new Error(`${r.part}: no such part.`);
      const offered = quantitiesFor(elm);
      const generic: Record<string, number> = { v: 0, i: 3, p: 7 };
      const quantity = offered.find((q) => q.label.toLowerCase() === r.label.toLowerCase())
        ?? offered.find((q) => q.value === generic[r.label.toLowerCase()]);
      if (!quantity) throw new Error(`${r.part} has no ${r.label}; it offers ${offered.map((q) => q.label).join(", ")}.`);
      return { elm, quantity };
    });
    if (!refs.length) throw new Error("An expression needs at least one quantity, e.g. V(R1).");
    if (ast.kind === "ref") return new ScopeTrace(refs[0].elm, refs[0].quantity.value);
    return new ExprTrace(ast, refs);
  }

  // ===================================================================================================================
  // SWEEPS                                                                                         @anchor model.sweeps
  // DC, parameter and AC sweeps, each run on a copy of the circuit and shown in a scope, and run again after edits.
  // ===================================================================================================================

  /**
   * A DC sweep (SPICE's .dc): the source's DC value stepped from start to stop, the operating point
   * found at each (each from the last), on a copy of the circuit (the running one is left as it is),
   * and the traces' values shown against it in a new scope. Returns the scope, or why not.
   */
  dcSweep(source: CircuitElm, start: number, stop: number, step: number, traces: ScopeTrace[], into?: ScopeRuntime): ScopeRuntime | string {
    const gone = this.sweepPartsGone([source], traces);
    if (gone) return gone;
    if (!(source instanceof VoltageElm || source instanceof CurrentElm)) return "only a voltage source, rail or current source can be swept";
    const n = Math.round((stop - start) / step);
    if (!(n >= 1) || n > MAX_SWEEP_POINTS) return "start, stop and step don't make a sweep of 1 to 10000 steps";
    const parts = traces.filter((t) => !(t instanceof ExprTrace) && !(t instanceof MathTrace));
    if (!parts.length) return "nothing to plot";
    const { copy, at } = this.sweepCopy();
    const src = at(source);
    const sim = this.sweepSimulator(copy);
    const x = Array.from({ length: n + 1 }, (_, i) => start + i * step);
    const series = parts.map(() => [] as number[]);
    const found = new Set<number>();
    const failed = sim.dcSweep(x, (v) => {
      if (src instanceof VoltageElm) {
        src.waveform = Waveform.dc;
        src.maxVoltage = v - src.bias;
      } else if (src instanceof CurrentElm) src.currentValue = v;
    }, (v) => {
      found.add(v);
      parts.forEach((t, j) => series[j].push(readQuantity(at(t.elm), t.value)));
    });
    // a point not found: a gap in each series
    if (failed.length) for (let j = 0; j < parts.length; j++) series[j] = x.map((v) => (found.has(v) ? series[j].shift()! : NaN));
    const s = into ?? this.addPlotScope(parts, "xy");
    const label = this.designator(source) ?? this.kindName(source);
    s.sweep = { title: `DC sweep of ${label}`, label, unit: source instanceof CurrentElm ? "A" : "V", x, series, failed,
      rerun: () => this.dcSweep(source, start, stop, step, s.traces, s) };
    return s;
  }

  /**
   * A parameter sweep: for each value, a copy of the circuit with the part's property set to it
   * (`apply` sets it on the copy's part, as `set` does), run from the start for `seconds` with the
   * circuit's settings, its traces resampled on a common time grid; the runs overlaid in a new
   * scope. Returns the scope, or why not.
   */
  paramSweep(part: CircuitElm, values: number[], show: (v: number) => string, apply: (copyPart: CircuitElm, v: number) => void, seconds: number, traces: ScopeTrace[], into?: ScopeRuntime): ScopeRuntime | string {
    const gone = this.sweepPartsGone([part], traces);
    if (gone) return gone;
    const parts = traces.filter((t) => !(t instanceof ExprTrace) && !(t instanceof MathTrace));
    if (!parts.length) return "nothing to plot";
    if (!values.length || values.length > MAX_SWEEP_RUNS) return "give 1 to 50 values";
    const steps = seconds / this.circuit.options.maxTimeStep;
    if (!(seconds > 0) || steps * values.length > MAX_SWEEP_STEPS) return `${values.length} runs of ${Math.round(steps)} steps each are too many (at most 5 000 000 steps in all)`;
    const grid = Array.from({ length: SWEEP_SAMPLES + 1 }, (_, i) => (i * seconds) / SWEEP_SAMPLES);
    const series: number[][] = parts.flatMap(() => values.map(() => [] as number[]));
    const failed: number[] = [];
    values.forEach((v, k) => {
      const { copy, at } = this.sweepCopy();
      apply(at(part), v);
      const sim = new Simulator();
      sim.accurate = this.sim.accurate;
      sim.relTol = this.sim.relTol;
      sim.maxTimeStep = sim.timeStep = copy.options.maxTimeStep;
      sim.minTimeStep = copy.options.minTimeStep;
      sim.adjustTimeStep = copy.options.adjustTimeStep;
      sim.useCircuitOptions(copy.options);
      sim.setElements(copy.simulatedElements);
      sim.resetTime();
      // each trace sampled at every step, then resampled on the grid (linear between steps)
      const times: number[] = [0], values_: number[][] = parts.map((t) => [readQuantity(at(t.elm), t.value)]);
      sim.onTimeStep = () => {
        times.push(sim.t);
        parts.forEach((t, j) => values_[j].push(readQuantity(at(t.elm), t.value)));
      };
      while (sim.t < seconds && sim.stopMessage === null) sim.update(() => sim.t >= seconds);
      if (sim.stopMessage !== null) failed.push(v);
      parts.forEach((_, j) => {
        let i = 0;
        series[j * values.length + k] = grid.map((t) => {
          if (t > times[times.length - 1]) return NaN;
          while (i + 1 < times.length && times[i + 1] < t) i++;
          const t0 = times[i], t1 = times[i + 1] ?? t0, y0 = values_[j][i], y1 = values_[j][i + 1] ?? y0;
          return t1 > t0 ? y0 + ((y1 - y0) * (t - t0)) / (t1 - t0) : y0;
        });
      });
    });
    const s = into ?? this.addPlotScope(parts, "xy");
    s.sweep = { title: `${this.designator(part) ?? this.kindName(part)} stepped`, label: "time", unit: "s", x: grid, series, runs: values.map(show), failed,
      rerun: () => this.paramSweep(part, values, show, apply, seconds, s.traces, s) };
    return s;
  }

  /**
   * An AC sweep (SPICE's .ac): the circuit linearized at its operating point, driven by a unit AC
   * value of the source (1 V, or 1 A), at `perDecade` frequencies per decade from fStart to fStop,
   * on a copy of the circuit; each trace (a voltage) shown as a Bode plot in a new scope: magnitude
   * in dB (relative to 1 V) and phase in degrees, unwrapped along the sweep. Returns the scope, or
   * why not.
   */
  acSweep(source: CircuitElm, fStart: number, fStop: number, perDecade: number, traces: ScopeTrace[], into?: ScopeRuntime): ScopeRuntime | string {
    const gone = this.sweepPartsGone([source], traces);
    if (gone) return gone;
    if (!(source instanceof VoltageElm || source instanceof CurrentElm)) return "only a voltage source, rail or current source can drive it";
    const decades = Math.log10(fStop / fStart);
    const n = Math.round(decades * perDecade);
    if (!(fStart > 0) || !(n >= 1) || n > MAX_SWEEP_POINTS) return "the frequencies and points per decade don't make a sweep of 1 to 10000 steps";
    const parts = traces.filter((t) => !(t instanceof ExprTrace) && !(t instanceof MathTrace));
    if (!parts.length) return "nothing to plot";
    const notV = parts.find((t) => t.unit !== "V");
    if (notV) return `only voltages can be plotted (${this.designator(notV.elm) ?? this.kindName(notV.elm)}: ${notV.unit})`;
    const { copy, at } = this.sweepCopy();
    const src = at(source);
    const sim = this.sweepSimulator(copy);
    const x = Array.from({ length: n + 1 }, (_, i) => fStart * 10 ** (i / perDecade));
    // the unit excitation: 1 V on the voltage source's row, or 1 A through the current source
    const result = sim.acAnalysis(x, (m, rhs) => {
      if (src instanceof VoltageElm) {
        const vs = (src as unknown as { voltSource: { row: number; matrixIndex: number } | null }).voltSource;
        if (vs && sim.matrices[vs.matrixIndex] === m) rhs[vs.row - 1] = 1;
      } else {
        const [a, b] = [src.getNode(0), src.getNode(1)];
        if (a && a.row > 0 && sim.matrices[a.matrixIndex] === m) rhs[a.row - 1] -= 1;
        if (b && b.row > 0 && sim.matrices[b.matrixIndex] === m) rhs[b.row - 1] += 1;
      }
    });
    if (!result) return "no operating point was found";
    // each trace read from its part's node voltages set to the real, then the imaginary parts (a
    // voltage is linear in them; its value with every node at 0 taken off)
    const series: number[][] = [], phase: number[][] = [];
    for (const t of parts) {
      const e = at(t.elm), saved = [...e.volts];
      const nodes = Array.from({ length: e.volts.length }, (_, k) => (k < e.getNodeCount() && e.getNode(k) ? result.get(e.getNode(k)!) : undefined));
      const read = (part: "re" | "im" | null, i: number) => {
        nodes.forEach((v, k) => (e.volts[k] = part && v ? v[part][i] : 0));
        return readQuantity(e, t.value);
      };
      const mag: number[] = [], deg: number[] = [];
      for (let i = 0; i < x.length; i++) {
        const zero = read(null, i), re = read("re", i) - zero, im = read("im", i) - zero;
        mag.push(20 * Math.log10(Math.hypot(re, im)));
        let p = (Math.atan2(im, re) * 180) / Math.PI;
        // unwrapped: within half a turn of the last point
        if (deg.length) p += 360 * Math.round((deg[deg.length - 1] - p) / 360);
        deg.push(p);
      }
      e.volts.splice(0, e.volts.length, ...saved);
      series.push(mag);
      phase.push(deg);
    }
    const s = into ?? this.addPlotScope(parts, "xy");
    const label = this.designator(source) ?? this.kindName(source);
    s.sweep = { title: `AC sweep of ${label}`, label: "frequency", unit: "Hz", x, series, phase, failed: [],
      rerun: () => this.acSweep(source, fStart, fStop, perDecade, s.traces, s) };
    return s;
  }

  /** The copy a sweep runs on: the circuit as saved, read back (its parts in the same order), and a part's twin in it. */
  private sweepCopy(): { copy: Circuit; at: (e: CircuitElm) => CircuitElm } {
    const copy = Circuit.parse(writeCircuit(this.syncCircuit(), "xml"));
    return { copy, at: (e) => copy.elements[this.circuit.elements.indexOf(e)] };
  }

  /** An accurate simulator of a sweep's copy at its largest time step, for operating points (DC and AC sweeps). */
  private sweepSimulator(copy: Circuit): Simulator {
    const sim = new Simulator();
    sim.accurate = true;
    sim.relTol = this.sim.relTol;
    sim.maxTimeStep = sim.timeStep = copy.options.maxTimeStep;
    sim.useCircuitOptions(copy.options);
    sim.setElements(copy.simulatedElements);
    sim.resetTime();
    return sim;
  }

  /** Why a sweep can't run again: a part it sweeps or plots has been deleted (null if none). */
  private sweepPartsGone(swept: CircuitElm[], traces: ScopeTrace[]): string | null {
    const gone = [...swept, ...traces.map((t) => t.elm)].find((e) => !this.circuit.elements.includes(e));
    return gone ? `${this.designator(gone) ?? this.kindName(gone)} is no longer in the circuit` : null;
  }

  /**
   * Run every sweep scope's sweep again on the circuit as it is now (Run and Reset do), so its plot
   * follows edits. A sweep that can no longer run keeps its last result; returns why, per scope.
   */
  rerunSweeps(): string[] {
    const reasons: string[] = [];
    for (const s of this.scopes) {
      if (!s.sweep?.rerun) continue;
      const r = s.sweep.rerun();
      if (typeof r === "string") reasons.push(`${s.sweep.title}: ${r}`);
    }
    return reasons;
  }

  // ===================================================================================================================
  // PLOT SCOPES, TRACE EDITS AND SLIDERS                                                      @anchor model.plot-scopes
  // New plot scopes, adding and removing traces and scopes, Combine and Separate All, and the sliders.
  // ===================================================================================================================

  /** A new scope of these traces as a time plot, X-Y (the first along X) or a spectrum. */
  addPlotScope(traces: ScopeTrace[], plot: "time" | "xy" | "fft"): ScopeRuntime {
    const flags = DEFAULT_SCOPE_FLAGS | (plot === "xy" ? ScopeFlag.plotXY : plot === "fft" ? ScopeFlag.fft : 0);
    const s = new ScopeRuntime(DEFAULT_SCOPE_SPEED, traces, flags);
    s.position = this.nextColumn();
    this.scopes.push(s);
    return s;
  }

  /** Add a math trace to a scope (operands are its part traces). */
  addMathTrace(scope: ScopeRuntime, op: MathOp, a: ScopeTrace, b: ScopeTrace | null): MathTrace {
    const t = new MathTrace(op, a, b);
    scope.addTrace(t);
    scope.reset();
    return t;
  }

  /** Take a trace out of a scope; a scope left without a part trace goes. */
  removeTrace(scope: ScopeRuntime, t: ScopeTrace): void {
    scope.clearXYChoice();
    scope.traces.splice(0, scope.traces.length, ...scope.traces.filter((x) => x !== t));
    scope.pruneMath();
    if (!scope.traces.some((x) => !(x instanceof MathTrace))) this.removeScope(scope.id);
    scope.reset();
  }

  /** Remove a scope, from the panel or the sheet (its element too). */
  removeScope(id: number): void {
    for (const [elm, s] of this.sheetScopes) {
      if (s.id !== id) continue;
      s.reset();
      this.sheetScopes.delete(elm);
      this.circuit.elements = this.circuit.elements.filter((e) => e !== elm);
      return;
    }
    const i = this.scopes.findIndex((s) => s.id === id);
    if (i >= 0) this.scopes.splice(i, 1)[0].reset();
    this.arrangeScopes();
  }

  /** Remove every scope (and its recording). */
  clearScopes(): void {
    for (const s of this.scopes) s.reset();
    this.scopes = [];
  }

  /** Scopes ▸ Combine All: every trace in one scope. */
  combineScopes(): void {
    if (this.scopes.length < 2) return;
    const [first, ...rest] = this.scopes;
    for (const s of rest) for (const t of s.traces) if (!first.traces.some((u) => u.elm === t.elm && u.value === t.value)) first.traces.push(new ScopeTrace(t.elm, t.value));
    for (const s of rest) s.reset();
    this.scopes = [first];
    first.position = 0;
    first.reset();
  }

  /** Scopes ▸ Separate All: one scope per part. */
  separateScopes(): void {
    const out: ScopeRuntime[] = [];
    for (const s of this.scopes) {
      const elms = [...new Set(s.traces.map((t) => t.elm))];
      if (elms.length < 2) {
        out.push(s);
        continue;
      }
      for (const e of elms) out.push(new ScopeRuntime(s.speed, s.traces.filter((t) => t.elm === e).map((t) => new ScopeTrace(e, t.value)), s.flags & ~ScopeFlag.plotXY));
      s.reset();
    }
    // each in a column of its own
    out.forEach((s, i) => (s.position = i));
    this.scopes = out;
  }

  /** Move a slider: its part's value, and those of the sliders that follow it. */
  setSlider(s: Slider, position: number): void {
    s.position = position;
    setEditValue(s.elm, s.adj.editItem, adjustableValue(s.adj, position));
    // a shared slider maps the master's position through its own range
    for (const f of s.followers) setEditValue(f.elm, f.adj.editItem, adjustableValue(f.adj, position));
    this.sim.analyzeFlag = true;
    this.labelLayout = null;
  }

  /** A part's own slider moved (it changes the part's value directly). */
  partSliderMoved(): void {
    this.sim.analyzeFlag = true;
    this.labelLayout = null;
  }

  /** A slider's value as shown beside it, e.g. "4.7 kΩ". */
  sliderValueText(s: Slider): string {
    const item = editItem(s.elm, s.adj.editItem);
    if (!item) return "–";
    return si(item.value, unitForEditName(item.name), true);
  }

  // ===================================================================================================================
  // DESIGNATORS, TOPOLOGY AND HIT TESTING                                                        @anchor model.topology
  // Designators for new parts, junctions and open pins, node voltages at a point, and the parts under the pointer.
  // ===================================================================================================================

  /** Designators for parts without one: the lowest free number of each kind. */
  private assignDesignators(): void {
    // a new part takes the lowest free number of its kind (deleting R2 frees it); named parts keep theirs
    const used = new Map<string, Set<number>>();
    for (const [, d] of this.designators) {
      const m = /^([A-Z]+)(\d+)$/.exec(d);
      if (!m) continue;
      if (!used.has(m[1])) used.set(m[1], new Set());
      used.get(m[1])!.add(Number(m[2]));
    }
    for (const ce of this.circuit.elements) {
      if (this.designators.has(ce)) continue;
      const prefix = designatorPrefix(ce);
      if (!prefix) continue;
      if (!used.has(prefix)) used.set(prefix, new Set());
      const taken = used.get(prefix)!;
      let n = 1;
      while (taken.has(n)) n++;
      taken.add(n);
      this.designators.set(ce, prefix + n);
    }
  }

  /** Parts moved mid-drag: refresh junction and open-pin markers and label positions (the simulator waits for the drop). */
  geometryChanged(): void {
    this.analyzeTopology();
    this.labelLayout = null;
  }

  /** Junctions (three or more terminals), open pins (one) and the part at each terminal point. */
  private analyzeTopology(): void {
    const count = new Map<string, { p: GridPoint; n: number }>();
    this.terminalAt = new Map();
    for (const ce of this.circuit.elements) {
      for (let i = 0; i < ce.getPostCount(); i++) {
        const p = ce.getPost(i);
        const k = pointKey(p);
        const e = count.get(k);
        if (e) e.n++;
        else count.set(k, { p, n: 1 });
        const prev = this.terminalAt.get(k);
        if (!prev || prev[0] instanceof PlaceholderElm) this.terminalAt.set(k, [ce, i]);
      }
    }
    this.junctions = [...count.values()].filter((e) => e.n >= 3).map((e) => e.p);
    this.openPins = [...count.values()].filter((e) => e.n === 1).map((e) => e.p);
  }

  /** Voltage of the node at a terminal point (0 if unknown). */
  voltageAt(p: GridPoint): number {
    const t = this.terminalAt.get(pointKey(p));
    if (!t || t[0] instanceof PlaceholderElm) return 0;
    return t[0].volts[t[1]] ?? 0;
  }

  /** Is anything else connected at this point? */
  isConnected(p: GridPoint, except: CircuitElm): boolean {
    const k = pointKey(p);
    return this.circuit.elements.some((e) => e !== except && Array.from({ length: e.getPostCount() }, (_, i) => pointKey(e.getPost(i))).includes(k));
  }

  /** The nearest drawn part or wire; `body` gives a part's distance from its drawn symbol. A box interior is a fallback when nothing is nearby. */
  elementAt(px: number, py: number, tolerance: number, body?: (ce: CircuitElm, px: number, py: number) => number): CircuitElm | null {
    let best: CircuitElm | null = null;
    let bestD = tolerance;
    for (const ce of this.circuit.elements) {
      // (the drawn symbol, where the renderer knows it: a ground or a rail reaches past its terminal)
      const d = Math.min(distanceToElement(px, py, ce), body?.(ce, px, py) ?? Infinity);
      if (d > tolerance) continue;
      if (d < bestD || (d === bestD && best instanceof WireElm && !(ce instanceof WireElm))) {
        best = ce;
        bestD = d;
      }
    }
    if (best) return best;
    for (const ce of this.circuit.elements) {
      if (ce.getPostCount() <= 2 && !(ce instanceof ScopeElm)) continue;
      if (isTransformer(ce)) continue;
      if (distanceToBox(px, py, partBox(ce)) <= tolerance) return ce;
    }
    return best;
  }

  /** Elements entirely inside a world rectangle (marquee selection). */
  elementsIn(x0: number, y0: number, x1: number, y1: number): CircuitElm[] {
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)], [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    const inside = (p: { x: number; y: number }) => p.x >= ax && p.x <= bx && p.y >= ay && p.y <= by;
    return this.circuit.elements.filter((e) => inside(e.point1) && inside(e.point2));
  }

  /** The part the inspector shows: the only selected part, if exactly one is selected. */
  get selected(): CircuitElm | null {
    return this.selection.size === 1 ? [...this.selection][0] : null;
  }
  set selected(e: CircuitElm | null) {
    this.selection.clear();
    if (e) this.selection.add(e);
  }

  // ===================================================================================================================
  // PART DESCRIPTIONS                                                                        @anchor model.descriptions
  // What a part is called and shows: designator, value label, kind, scope caption, model issues and the info box.
  // ===================================================================================================================

  /** A part's designator (R1, Q2), or null for a part without one. */
  designator(ce: CircuitElm): string | null {
    return this.designators.get(ce) ?? null;
  }

  /** Short value label shown on the schematic. */
  valueLabel(ce: CircuitElm, written: (text: string) => string = (text) => text): string | null {
    // only what is a number goes through `written`: a model's or a chip's name keeps its digits
    const v = (x: number, unit: string) => written(si(x, unit));
    if (ce instanceof OhmMeterElm) return Number.isFinite(ce.resistance) ? v(ce.resistance, "Ω") : "∞";
    if (ce instanceof ResistorElm) return v(ce.resistance, "Ω");
    if (ce instanceof CapacitorElm) return v(ce.capacitance, "F");
    if (ce instanceof InductorElm) return v(ce.inductance, "H");
    if (ce instanceof RailElm) return null;
    if (ce instanceof VoltageElm) {
      if (ce.waveform === Waveform.dc) return v(ce.maxVoltage + ce.bias, "V");
      return `${v(ce.maxVoltage, "V")} ${v(ce.frequency, "Hz")}`;
    }
    if (ce instanceof CurrentElm) return v(ce.currentValue, "A");
    // a diode or MOSFET: its model's name (it's what the part is; "custom" for its own), none for
    // CircuitJS's plain default (the part's type says it)
    if (ce instanceof TransistorElm && !spiceModelOf(ce)) return ce.modelName === "default" ? `β ${v(ce.beta, "")}` : ce.modelName;
    if (isSpicePart(ce)) return !ce.spiceModel && isPlainCircuitJSModel(ce.modelName) ? null : this.modelLabel(ce);
    if (ce instanceof FuseElm) return `${v(ce.i2t, "A²s")}`;
    if (ce instanceof TransistorElm) return ce.modelName === "default" ? `β ${v(ce.beta, "")}` : ce.modelName;
    if (ce instanceof BatteryElm) {
      // its voltage and state of charge, each as it's set to show (Show voltage value / Show state of charge)
      const parts = [ce.hasFlag(BatteryElm.FLAG_SHOW_VOLTAGE) ? v(ce.getVoltageForSoc(ce.soc), "V") : "", ce.hasFlag(BatteryElm.FLAG_SHOW_SOC) ? written(ce.socText) : ""];
      return parts.filter(Boolean).join(" ") || null;
    }
    if (ce instanceof LDRElm || ce instanceof ThermistorNTCElm) return v(ce.resistance, "Ω");
    if (ce instanceof DCMotorElm) return written(`${Math.round(ce.rpm)} rpm`);
    if (ce instanceof OpAmpRealElm) return ["LM741", "LM324", "LM324"][ce.modelType] ?? null;
    // and the two halves either side of the wiper (Show values)
    if (ce instanceof PotElm) {
      const r1 = ce.maxResistance * ce.position, r2 = ce.maxResistance * (1 - ce.position);
      return ce.hasFlag(PotElm.FLAG_SHOW_VALUES) ? `${v(ce.maxResistance, "Ω")} (${v(r1, "Ω")} / ${v(r2, "Ω")})` : v(ce.maxResistance, "Ω");
    }
    if (ce instanceof TransformerElm) return `${v(ce.inductance, "H")} 1:${v(ce.ratio, "")}`;
    if (ce instanceof CrystalElm) return v(ce.seriesFrequency, "Hz");
    // its reading (Show value; the renderer refreshes it every frame)
    if (ce instanceof ProbeElm) return ce.hasFlag(ProbeElm.FLAG_SHOWVOLTAGE) ? probeReading(ce, written) : null;
    if (ce instanceof LampElm) return v(ce.nom_pow, "W");
    if (ce instanceof VCCSElm) return ce.exprString;
    if (ce instanceof CustomCompositeElm) return ce.modelName;
    if (ce instanceof CustomLogicElm) return ce.modelName;
    if (ce instanceof BusSplitterElm) return null;
    if (ce instanceof ChipElm) return ce.chipName() || null;
    return null;
  }

  /** What kind of part it is, in words, e.g. "n-MOSFET (2N7000)". */
  kindName(ce: CircuitElm): string {
    if (ce instanceof WireElm) return "wire";
    if (ce instanceof GroundElm) return "ground";
    if (ce instanceof ResistorElm) return "resistor";
    if (ce instanceof CapacitorElm) return "capacitor";
    if (ce instanceof InductorElm) return "inductor";
    if (ce instanceof RailElm) return ce.waveform === Waveform.dc ? "voltage rail" : "signal rail";
    if (ce instanceof VoltageElm) {
      return ["voltage source", "A/C source", "square wave gen", "triangle gen", "sawtooth gen", "pulse gen", "noise gen", "voltage source"][ce.waveform] ?? "voltage source";
    }
    if (ce instanceof SwitchElm) return ce.momentary ? "push switch (SPST)" : "switch (SPST)";
    if (ce instanceof CurrentElm) return "current source";
    const model = this.modelLabel(ce);
    if (ce instanceof ZenerElm) return `Zener diode (${model})`;
    if (ce instanceof LEDElm && isSpicePart(ce)) return model === "LED" ? "LED" : `LED (${model})`;
    if (ce instanceof DiodeElm && isSpicePart(ce)) return model === "Diode" ? "diode" : `diode (${model})`;
    if (ce instanceof FuseElm) return ce.blown ? "fuse (blown)" : "fuse";
    if (ce instanceof JfetElm) return `${ce.pnp === -1 ? "p" : "n"}-JFET`;
    if (ce instanceof MosfetElm) return `${ce.pnp === -1 ? "p" : "n"}-MOSFET${model ? ` (${model})` : ""}`;
    if (ce instanceof PlaceholderElm) return `'${ce.typeName}' (not simulated yet)`;
    if (ce instanceof TransistorElm) return `${ce.pnp === -1 ? "PNP" : "NPN"} transistor`;
    if (ce instanceof VCCSElm || ce instanceof ChipElm) return ce.chipName() || readableName(ce);
    if (ce instanceof CustomCompositeElm) return `subcircuit (${ce.modelName})`;
    return readableName(ce);
  }

  /** Scope caption, e.g. "inductor, 1H". */
  scopeCaption(ce: CircuitElm): string {
    return [this.kindName(ce), this.valueLabel(ce)].filter(Boolean).join(", ");
  }

  /**
   * What's wrong with a part's model, its own and its subcircuit's parts': problems (it can't be
   * simulated: an unknown model, the wrong kind) and warnings (it runs, but something of its model
   * isn't simulated: an element a subcircuit can't build, a parameter set left out).
   */
  partIssues(ce: CircuitElm): { problems: string[]; warnings: string[] } {
    const problems: string[] = [], warnings: string[] = [];
    const visit = (e: CircuitElm) => {
      const p = e as { spiceProblem?: string | null; spiceWarnings?: string[] };
      if (p.spiceProblem) problems.push(p.spiceProblem);
      // (before a run has built it, an unknown model is known already)
      else if (spiceModelOf(e) && !findModel(spiceModelOf(e)!)) problems.push(`SPICE model ${spiceModelOf(e)} isn't defined`);
      for (const w of p.spiceWarnings ?? []) warnings.push(w);
      const ignored = ignoredParams(e);
      if (ignored.length) warnings.push(`${ignored.join(", ")} ${ignored.length > 1 ? "aren't" : "isn't"} simulated`);
      for (const child of e.getChildElmList() ?? []) visit(child);
    };
    visit(ce);
    return { problems: [...new Set(problems)], warnings: [...new Set(warnings)] };
  }

  /** The CircuitJS info box for an element. */
  infoLines(ce: CircuitElm): string[] {
    const lines = [[this.designator(ce), this.kindName(ce)].filter(Boolean).join("  ")];
    // a model problem or warning first, so the readout (five lines) always has room for it
    const issues = this.partIssues(ce);
    lines.push(...issues.problems.map((x) => `Problem: ${x}`), ...issues.warnings.map((x) => `Warning: ${x}`));
    if (ce instanceof PlaceholderElm) return lines;
    if (ce instanceof MosfetElm) return this.fetInfo(ce, lines);
    if (ce instanceof ScopeElm) {
      // what it shows
      const s = this.sheetScopes.get(ce);
      if (s) lines.push(s.visibleTraces.filter((t) => !(t instanceof MathTrace)).map((t) => `${t.quantity.label}(${this.designator(t.elm) ?? "?"})`).join(", "));
      return lines;
    }
    if (ce instanceof SwitchElm) lines.push(ce.position === 0 ? "closed" : "open");
    lines.push("I = " + si(Math.abs(ce.getCurrent()), "A", true));
    if (ce instanceof WireElm || ce instanceof RailElm) lines.push("V = " + si(ce.volts[0] ?? 0, "V", true));
    else if (!(ce instanceof GroundElm)) lines.push("Vd = " + si(Math.abs(ce.getVoltageDiff()), "V", true));
    if (ce instanceof ResistorElm) lines.push("R = " + si(ce.resistance, "Ω", true));
    else if (ce instanceof CapacitorElm) lines.push("C = " + si(ce.capacitance, "F", true));
    else if (ce instanceof InductorElm) lines.push("L = " + si(ce.inductance, "H", true));
    else if (ce instanceof VoltageElm && ce.waveform !== Waveform.dc) {
      lines.push("f = " + si(ce.frequency, "Hz", true));
      lines.push("Vmax = " + si(ce.maxVoltage, "V", true));
    }
    if (!(ce instanceof WireElm || ce instanceof GroundElm)) lines.push("P = " + si(ce.getPower(), "W", true), ...this.averagePowerLines(ce));
    lines.push(...this.temperatureLines(ce));
    lines.push(...this.toleranceLines(ce));
    if (ce instanceof DiodeElm && spiceModelOf(ce)) {
      // the CircuitJS model's figures don't apply
    } else if (ce instanceof DiodeElm) {
      if (ce.model!.oldStyle) lines.push("Vf = " + si(ce.model!.fwdrop, "V", true));
      if (ce instanceof ZenerElm) lines.push("Vz = " + si(ce.model!.breakdownVoltage, "V", true));
    } else if (ce instanceof FuseElm) {
      lines.push("R = " + si(ce.resistance, "Ω", true));
      lines.push("I²t = " + si(ce.i2t, "A²s", true));
      if (!ce.blown) lines.push(`${Math.trunc((ce.heat * 100) / ce.i2t)}% melted`);
    }
    return lines;
  }

  /** A part's average power over the latest cycles, e.g. "Pavg = 6.2 W" (signed as P: a source delivering is negative). */
  private averagePowerLines(ce: CircuitElm): string[] {
    const p = this.power.average(ce);
    return p === null ? [] : [`Pavg = ${si(isSource(ce) ? -p : p, "W", true)}`];
  }

  /** A self-heated part's junction temperature in the app's unit, e.g. "Tj = 63.2 °C". */
  private temperatureLines(ce: CircuitElm): string[] {
    const tj = junctionTemperature(ce);
    return tj === null ? [] : [`Tj = ${formatTemperature(tj, 4)}${tj > TJ_LIMIT_C ? ` (over ${formatTemperature(TJ_LIMIT_C, 3)})` : ""}`];
  }

  /** A part's actual values under tolerance, e.g. "actual R = 1.007 kΩ (+0.7%)". */
  private toleranceLines(ce: CircuitElm): string[] {
    return this.tolerance.deviations(ce, this.designator(ce)).map(
      (d) => `actual ${d.symbol} = ${d.unit ? si(d.value, d.unit, true) : +d.value.toPrecision(4)} (${d.percent >= 0 ? "+" : ""}${d.percent.toFixed(1)}%)`,
    );
  }

  /** MosfetElm.getFetInfo */
  private fetInfo(ce: MosfetElm, lines: string[]): string[] {
    const v = ce.volts, n = ce.pnp === 1;
    const library = spiceModelOf(ce);
    if (library || (ce as { device?: unknown }).device) {
      // simulated as a SPICE device: its currents and voltages (CircuitJS's region and gm aren't
      // worked out); on a CircuitJS model, that model's Vt and β
      if (!library) lines.push(`Vt = ${si(ce.pnp * ce.vt, "V", true)}, β = ${ce.beta}`);
      lines.push((n ? "Ids = " : "Isd = ") + si(ce.ids, "A", true));
      lines.push("Vgs = " + si(v[0] - v[ce.pnp === -1 ? 2 : 1], "V", true));
      lines.push((n ? "Vds = " : "Vsd = ") + si(v[2] - v[1], "V", true));
      lines.push("Ig = " + si(-ce.getCurrentIntoNode(0), "A", true));
      lines.push("P = " + si(ce.getPower(), "W", true), ...this.averagePowerLines(ce));
      lines.push(...this.temperatureLines(ce));
      if (!library) lines.push(...this.toleranceLines(ce));
      return lines;
    }
    lines.push(`Vt = ${si(ce.pnp * ce.vt, "V", true)}, β = ${ce.beta}`);
    lines.push((n ? "Ids = " : "Isd = ") + si(ce.ids, "A", true));
    lines.push("Vgs = " + si(v[0] - v[ce.pnp === -1 ? 2 : 1], "V", true));
    lines.push((n ? "Vds = " : "Vsd = ") + si(v[2] - v[1], "V", true));
    lines.push(ce.mode === 0 ? "off" : ce.mode === 1 ? "linear" : "saturation");
    lines.push("gm = " + si(ce.gm, "A/V", true));
    lines.push("P = " + si(ce.getPower(), "W", true));
    if (ce.showBulk()) lines.push("Ib = " + si(ce.getBodyCurrent(), "A", true));
    if (ce.model!.capGS > 0) lines.push("Cgs = " + si(ce.model!.capGS, "F", true));
    if (ce.model!.capGD > 0) lines.push("Cgd = " + si(ce.model!.capGD, "F", true));
    lines.push(...this.toleranceLines(ce));
    return lines;
  }

  // ===================================================================================================================
  // SELECTION AND BOUNDS                                                                           @anchor model.bounds
  // Switch toggling and the drawing's bounds for Fit: what the model gives the view.
  // ===================================================================================================================

  /** Toggle a switch. Returns true if `ce` was one. */
  toggle(ce: CircuitElm | null): boolean {
    if (!(ce instanceof SwitchElm)) return false;
    ce.toggle();
    this.sim.analyzeFlag = true;
    return true;
  }

  /** World-space bounds of the drawing, or null if it's empty. */
  get bounds(): Rect | null {
    return this.boundsOf([]);
  }

  /** World-space bounds of what Fit frames: the given parts, or the whole drawing when none are given. */
  boundsOf(selected: Iterable<CircuitElm>): Rect | null {
    const r = fitBounds(this.circuit.elements, [...selected], (ce) => {
      const b = ce.boundingBox;
      // terminals too: not every part keeps its bounding box current (a rotated custom transformer)
      const p = partBox(ce);
      const x0 = Math.min(b.x, ce.point1.x, ce.point2.x, p.x), y0 = Math.min(b.y, ce.point1.y, ce.point2.y, p.y);
      const x1 = Math.max(b.x + b.width, ce.point1.x, ce.point2.x, p.x + p.width), y1 = Math.max(b.y + b.height, ce.point1.y, ce.point2.y, p.y + p.height);
      return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    });
    return r && { x: r.x - FIT_MARGIN, y: r.y - FIT_MARGIN, width: r.width + 2 * FIT_MARGIN, height: r.height + 2 * FIT_MARGIN };
  }
}

// =====================================================================================================================
// MODULE HELPERS                                                                                  @anchor model.helpers
// Names and designator prefixes, a part's box, edit units and probe readings (pointer distances are part-distance.ts).
// =====================================================================================================================

/** A name for a new custom model, unique enough across circuits ("custom_k3f9q2"). */
function newCustomName(): string {
  let name: string;
  do name = `custom_${Math.random().toString(36).slice(2, 8)}`;
  while (findModel(name));
  return name;
}

/** "OpAmpElm" → "op amp", with a few names spelled out. */
function readableName(ce: CircuitElm): string {
  const n = partClassName(ce).replace(/Elm$/, "");
  const special: Record<string, string> = {
    LED: "LED", SCR: "SCR", OTA: "OTA (LM13700 style)", CC2: "current conveyor", CC2Neg: "current conveyor (−)", LEDArray: "LED array",
    NDarlington: "NPN Darlington", PDarlington: "PNP Darlington", Darlington: "Darlington pair", NortonAmp: "Norton amplifier",
    ThreePhaseMotor: "3-phase motor", TransLine: "transmission line", ExtVoltage: "external voltage", VarRail: "adjustable rail",
    Switch2: "switch (SPDT)", AnalogSwitch: "analog switch (SPST)", AnalogSwitch2: "analog switch (SPDT)", CrossSwitch: "cross switch",
    LabeledNode: "labeled node", Output: "output", Probe: "voltmeter", Text: "text", Box: "box", Line: "line", Scope: "scope",
    BusLogicInput: "bus input", InstructionDisplay: "instruction display", LogicInput: "logic input", LogicOutput: "logic output",
    InvertingSchmitt: "inverting Schmitt trigger", Schmitt: "Schmitt trigger", Unijunction: "unijunction transistor",
    TunnelDiode: "tunnel diode", PolarCapacitor: "polarized capacitor", TappedTransformer: "center-tapped transformer",
    AudioOutput: "audio output", MotorProtectionSwitch: "motor protection switch", RelayCoil: "relay coil", RelayContact: "relay contact",
    RoutedWire: "wire", PushSwitch: "push switch", Inverter: "inverter", SparkGap: "spark gap",
  };
  if (special[n]) return special[n];
  if (n.endsWith("Gate")) return `${n.slice(0, -4).toUpperCase()} gate`;
  return n.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

/** The designator letters for a part's kind (R, C, Q, U…), or null for a part that takes none. */
export function designatorPrefix(ce: CircuitElm): string | null {
  if (ce instanceof WireElm || ce instanceof GroundElm || ce instanceof RailElm) return null;
  if (ce instanceof TestPointElm || ce instanceof StopTriggerElm || ce instanceof DataRecorderElm) return null;
  if (ce instanceof BatteryElm) return "BT";
  if (ce instanceof AMElm) return "V";
  if (ce instanceof OhmMeterElm || ce instanceof WattmeterElm || ce instanceof DCMotorElm) return "M";
  if (ce instanceof LDRElm) return "R";
  if (ce instanceof ThermistorNTCElm) return "RT";
  if (ce instanceof DPDTSwitchElm || ce instanceof MBBSwitchElm) return "SW";
  if (ce instanceof CustomTransformerElm) return "T";
  if (ce instanceof ComparatorElm || ce instanceof TriStateElm || ce instanceof DelayBufferElm || ce instanceof OptocouplerElm ||
    ce instanceof OpAmpRealElm) return "U";
  if (ce instanceof GraphicElm || ce instanceof LabeledNodeElm || ce instanceof OutputElm || ce instanceof ScopeElm ||
    ce instanceof LogicOutputElm || ce instanceof BusSplitterElm || ce instanceof InstructionDisplayElm) return null;
  if (ce instanceof LogicInputElm || ce instanceof BusLogicInputElm || ce instanceof CrossSwitchElm || ce instanceof Switch2Elm) return "SW";
  if (ce instanceof ProbeElm || ce instanceof AmmeterElm) return "M";
  if (ce instanceof TransistorElm || ce instanceof JfetElm || ce instanceof DarlingtonElm || ce instanceof UnijunctionElm ||
    ce instanceof SCRElm || ce instanceof TriacElm || ce instanceof TriodeElm) return "Q";
  if (ce instanceof LEDElm || ce instanceof VaractorElm || ce instanceof TunnelDiodeElm || ce instanceof DiacElm) return "D";
  if (ce instanceof TransformerElm || ce instanceof TappedTransformerElm) return "T";
  if (ce instanceof RelayElm || ce instanceof RelayCoilElm || ce instanceof RelayContactElm) return "K";
  if (ce instanceof PotElm) return "RV";
  if (ce instanceof MemristorElm) return "R";
  if (ce instanceof LampElm) return "LP";
  if (ce instanceof CrystalElm) return "Y";
  if (ce instanceof AudioOutputElm) return "LS";
  if (ce instanceof ThreePhaseMotorElm) return "M";
  if (ce instanceof MotorProtectionSwitchElm) return "Q";
  if (ce instanceof SparkGapElm) return "E";
  if (ce instanceof SweepElm) return "V";
  if (ce instanceof AnalogSwitchElm || ce instanceof OpAmpElm || ce instanceof GateElm || ce instanceof InverterElm ||
    ce instanceof OTAElm || ce instanceof NortonAmpElm) return "U";
  if (ce instanceof ResistorElm) return "R";
  if (ce instanceof CapacitorElm) return "C";
  if (ce instanceof InductorElm) return "L";
  if (ce instanceof VoltageElm) return "V";
  if (ce instanceof CurrentElm) return "I";
  if (ce instanceof SwitchElm) return "SW";
  if (ce instanceof DiodeElm) return "D";
  if (ce instanceof MosfetElm) return "Q";
  if (ce instanceof FuseElm) return "F";
  if (ce instanceof PlaceholderElm) {
    const t = ce.typeName;
    if (["d", "z", "LED"].includes(t)) return "D";
    if (["t", "f", "j"].includes(t)) return "Q";
    if (t === "404") return "F";
    if (["x", "ln", "rw", "w", "O", "p", "L", "M"].includes(t)) return null;
    return "U";
  }
  return "U";
}

/** The box around a part's points and pins. */
export function partBox(ce: CircuitElm): { x: number; y: number; width: number; height: number } {
  const pts = [ce.point1, ce.point2, ...Array.from({ length: ce.getPostCount() }, (_, i) => ce.getPost(i))];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The unit of a CircuitJS edit field, from its name ("Resistance (ohms)" → Ω). */
export function unitForEditName(name: string): string {
  if (name.includes("(ohms)") || name.includes("Resistance")) return "Ω";
  if (name.includes("(F)") || name.startsWith("Capacitance")) return "F";
  if (name.includes("(H)") || name.startsWith("Inductance")) return "H";
  if (name.includes("(Hz)")) return "Hz";
  if (name.includes("(A)") || name.startsWith("Current")) return "A";
  if (name.includes("(s)")) return "s";
  if (name.includes("degrees")) return "°";
  if (name.includes("Voltage") || name.includes("(V)")) return "V";
  if (name === "I2t") return "A²s";
  return "";
}

/** A probe's reading as its meter is set (CircuitJS's ProbeElm.draw). */
export function probeReading(e: ProbeElm, written: (text: string) => string = (text) => text): string {
  const volts = (v: number) => written(si(v, "V"));
  const M = ProbeElm.Meter;
  switch (e.meter) {
    case M.rms: return `${volts(e.rmsV)} rms`;
    case M.average: return `${volts(e.avgV)} avg`;
    case M.max: return `${volts(e.lastMaxV)} pk`;
    case M.min: return `${volts(e.lastMinV)} min`;
    case M.p2p: return `${volts(e.lastMaxV - e.lastMinV)} p-p`;
    case M.binary: return String(e.binaryLevel);
    case M.frequency: return written(si(e.frequency, "Hz"));
    case M.pulseWidth: return written(si(e.pulseWidth, "s"));
    case M.dutyCycle: return written(`${Math.round(e.dutyCycle * 100)}%`);
    default: return volts(e.volts[0] - e.volts[1]);
  }
}
