// What NodeForge's scopes give the shell's scope pane: each scope's data as a graph (scopeGraph) and each scope as a tile
// (scopeTiles): its header switches, scale label, cursors, trigger marker and what a navigation changes. The shell draws
// the graphs and does all the pointing (createScopePane through createApp's `mode: "scope"` pane); nothing here draws.
// Licensed under the GNU General Public License v2 or later.

import { numberText } from "forge-shell/app/formats";
import { ScopeFlag, ScopeValue } from "../engine";
import { si } from "./format";
import { graphPalette, type GraphData, type GraphMark, type GraphPalette, type GraphSideRange, type GraphTrace, type GraphTrigger } from "forge-shell/app/graph";
import type { GraphRange } from "forge-shell/app/graph-nav";
import type { ScopeAnchor, ScopeChip, ScopeNavigation, ScopeTile } from "forge-shell/app/scope-pane";
import { ExprTrace, MathTrace, ScopeRuntime, type ScopeScale, type ScopeTrace, type SweepPlot, type SimulationModel } from "./model";
import { anyMeasure, measure, measurementText, phase, WHOLE_CYCLES } from "./scope-measure";
import { LIGHT_SIGNALS } from "./theme";
import { lightAppearance } from "./settings";
import { rangeOf, scaleOf } from "./scope-nav";
import { centeredScale, DIVS_Y, EMPTY_CELLS, fitScale, harmonics, spectrum, holdEnvelope, holdScale, niceCeil, originScale, readCells, readTail } from "./scope-math";
import type { AudioRange } from "./scope-audio";

/** A header switch: on/off, coloured when on (sound, Trigger or dB, Auto). */
export type ScopeSwitch = "audio" | "trigger" | "db" | "auto";
/**
 * What opens from the header: a switch's options (right-click), the plot type (the label beside the switches) or the
 * measurement choices.
 */
export type ScopePanel = "audio" | "trigger" | "scale" | "plot" | "measure";

/** The scope pane's sentence while no scope is open. */
export const SCOPES_EMPTY = "No scopes. Right-click a component and choose View in scope.";

/**
 * Measurement cursors (A and B: click to place, drag to move; Δt, 1/Δt, values and differences).
 * The hover readout remains available between cursor placements.
 */
export const MEASUREMENT_CURSORS = true;

const DIVS_X = 10;
/** Where the trigger point sits across a triggered plot (a division in from the left). */
const TRIGGER_AT = 0.1;

const COLORS: Record<number, string> = {
  [ScopeValue.voltage]: "#3be05a",
  [ScopeValue.current]: "#ffd23f",
  [ScopeValue.power]: "#ff8a3d",
  [ScopeValue.charge]: "#2fd3e6",
};
const LIGHT_COLORS: Record<number, string> = {
  [ScopeValue.voltage]: LIGHT_SIGNALS.voltage,
  [ScopeValue.current]: LIGHT_SIGNALS.current,
  [ScopeValue.power]: LIGHT_SIGNALS.power,
  [ScopeValue.charge]: LIGHT_SIGNALS.charge,
};
/** Extra colors when a scope shows several parts' values of the same kind. */
const LIGHT_EXTRA = ["#2a5fd6", "#c0268f", "#6b3fc4", "#00877a", "#7a6a00"];
const EXTRA = ["#5ec8ff", "#ff6bd5", "#b48cff", "#ff5c5c", "#9cff6b"];
/** A color (from the extra ones) for each quantity beyond voltage, current, power and charge. */
const QUANTITY_COLOR: Record<number, number> = { 1: 0, 2: 1, 4: 2, 5: 3, 6: 4, 100: 2, 101: 0, 102: 5, 103: 6, 104: 7 };

/** What the application does for a tile (main.ts). */
export interface ScopeHost {
  model(): SimulationModel;
  /** The trace the scope is playing, or null. */
  listeningTrace(scope: ScopeRuntime): ScopeTrace | null;
  /** Switch a header switch on or off. */
  toggle(scope: ScopeRuntime, tile: ScopeSwitch): void;
  /** Open a panel at (x, y) in client pixels (above `top` when there is no room below). */
  panel(scope: ScopeRuntime, panel: ScopePanel, x: number, y: number, top: number): void;
  /** Open a trace's menu (its legend entry was clicked). */
  traceMenu(scope: ScopeRuntime, trace: ScopeTrace, x: number, y: number, top: number): void;
  beginTriggerEdit(): void;
  endTriggerEdit(changed: boolean): void;
}

/** What a scope's last graph showed: what navigating and the scale switches start from. */
interface Shown {
  kind: "time" | "xy" | "fft" | "sweep";
  /** The ranges drawn along the bottom and up the side (by unit). */
  x: GraphRange;
  y: ReadonlyMap<string, GraphSideRange>;
  /** The scope's traces, in the order of the graph's (for the legend entries). */
  traces: readonly ScopeTrace[];
  /** The scale text at the header's right. */
  label: string;
  // a time plot
  x0: number;
  bucket: number;
  defaultSpan: number;
  now: number;
  oldest: number;
  /** The fitted scales (what turning auto scale off keeps), and the scales drawn, per unit. */
  auto: Map<string, ScopeScale>;
  scales: Map<string, ScopeScale>;
  /** Whether the trigger has found its point. */
  locked: boolean;
  /** A spectrum's frequency axis is logarithmic. */
  logX: boolean;
}
const shown = new WeakMap<ScopeRuntime, Shown>();
const base = (kind: Shown["kind"], x: GraphRange, y: ReadonlyMap<string, GraphSideRange>, traces: readonly ScopeTrace[], label: string): Shown => ({
  kind, x, y, traces, label, x0: x.lo, bucket: 0, defaultSpan: 0, now: 0, oldest: 0, auto: new Map(), scales: new Map(), locked: false, logX: false,
});

// ---- names and colours --------------------------------------------------------------------------------------------------

/** While a graph is drawn on an image's white paper: its palette, whatever the interface's appearance. */
let paper: GraphPalette | null = null;
const light = () => paper !== null || lightAppearance();

/** What `draw` makes of a scope's graph, in the colours for white paper. */
export function onPaper<T>(palette: GraphPalette, draw: () => T): T {
  paper = palette;
  try { return draw(); }
  finally { paper = null; }
}

function traceColor(scope: ScopeRuntime, t: ScopeTrace): string {
  const colors = light() ? LIGHT_COLORS : COLORS;
  const extra = light() ? LIGHT_EXTRA : EXTRA;
  // math and expression traces after the parts' colors, each its own
  if (t instanceof MathTrace || t instanceof ExprTrace) {
    const maths = scope.traces.filter((x) => x instanceof MathTrace || x instanceof ExprTrace);
    return extra[(maths.indexOf(t) + 2) % extra.length];
  }
  // the first part keeps the standard colors (other quantities one each); other parts get their own
  const elms = [...new Set(scope.traces.filter((x) => !(x instanceof MathTrace) && !(x instanceof ExprTrace)).map((x) => x.elm))];
  const k = elms.indexOf(t.elm);
  if (k > 0) return extra[(k - 1) % extra.length];
  return colors[t.value] ?? extra[(QUANTITY_COLOR[t.value] ?? 0) % extra.length];
}

/** Bright traces keep their hue; small numbers use a readable ink on the pale plot. */
function textColor(color: string): string {
  if (!light()) return color;
  if (color === LIGHT_SIGNALS.current) return (paper ?? graphPalette(document)).title;
  if (color === LIGHT_SIGNALS.voltage) return "#00792b";
  if (color === LIGHT_SIGNALS.power) return "#b73500";
  if (color === LIGHT_SIGNALS.charge) return "#007c96";
  return color;
}

/** A trace's name as the legend shows it ("V", or "V(R1)" when the scope shows several parts). */
export function scopeTraceName(model: SimulationModel, scope: ScopeRuntime, t: ScopeTrace): string {
  if (t instanceof ExprTrace) return t.text((elm, label) => `${label}(${model.designator(elm) ?? "?"})`);
  if (t instanceof MathTrace) {
    const a = scopeTraceName(model, scope, t.a), b = t.b ? scopeTraceName(model, scope, t.b) : "";
    return t.op === "sub" ? `${a}−${b}` : t.op === "add" ? `${a}+${b}` : t.op === "mul" ? `${a}×${b}` : t.op === "div" ? `${a}÷${b}` : t.op === "int" ? `∫${a}` : `d${a}/dt`;
  }
  const multi = new Set(scope.traces.filter((x) => !(x instanceof MathTrace)).map((x) => x.elm)).size > 1 || scope.traces.some((x) => x instanceof ExprTrace);
  return multi ? `${t.quantity.label}(${model.designator(t.elm) ?? "?"})` : t.quantity.label;
}

/** The trace the trigger watches: the chosen one if it's shown, else the first shown. */
function triggerIndex(scope: ScopeRuntime): number {
  const t = scope.traces[scope.view.trigger.trace];
  const visible = scope.visibleTraces;
  return t && visible.includes(t) ? scope.view.trigger.trace : Math.max(0, scope.traces.indexOf(visible[0]));
}

// ---- scale switches ---------------------------------------------------------------------------------------------------------

/** Freeze the visible vertical scale when sonification starts, so auto scale cannot shift pitch. */
export function audioRange(scope: ScopeRuntime, trace: ScopeTrace): AudioRange {
  const scale = shown.get(scope)?.scales.get(trace.unit) ?? scope.view.scales.get(trace.unit);
  if (scale) return { low: scale.center - scale.perDiv * DIVS_Y / 2, high: scale.center + scale.perDiv * DIVS_Y / 2 };
  const value = trace.elm.getScopeValue(trace.value);
  const extent = Math.max(1, Math.abs(value) * 2);
  return { low: -extent, high: extent };
}

/** Turn vertical auto scale on or off; turning it off keeps the scale as it is now. */
export function setAutoY(scope: ScopeRuntime, on: boolean): void {
  const v = scope.view;
  if (!on && v.autoY) {
    v.scales.clear();
    for (const [u, sc] of shown.get(scope)?.auto ?? []) v.scales.set(u, { ...sc });
  }
  v.autoY = on;
}

/** The scope's manual scales per unit (turning auto scale off, from what it showed). */
export function manualScales(scope: ScopeRuntime): Map<string, ScopeScale> {
  if (scope.view.autoY) setAutoY(scope, false);
  return scope.view.scales;
}

/** Switch a spectrum's automatic ranges; off keeps what it shows. */
export function setFFTAuto(scope: ScopeRuntime, on: boolean): void {
  const last = shown.get(scope);
  const keep = !on && last?.kind === "fft";
  scope.pushNav();
  scope.view.fftX = keep ? { ...last.x } : null;
  scope.view.fftY = keep ? { ...[...last.y.values()][0] } : null;
}

/** Switch X-Y auto scale; switching it off puts the origin in the middle, showing the figure. */
export function setXYAuto(scope: ScopeRuntime, on: boolean): void {
  if (!on) {
    const e = scope.xyEnvelope, max = (v?: { lo: number; hi: number }) => v ? Math.max(Math.abs(v.lo), Math.abs(v.hi)) : 0;
    scope.xyManual = { x: originScale(max(e.x), DIVS_X), y: originScale(max(e.y), DIVS_Y) };
  }
  scope.xyAuto = on;
}

/** The X-Y plot's manual scales, taking over from auto at what it showed. */
function xyManual(scope: ScopeRuntime, last: Shown): { x: ScopeScale; y: ScopeScale } {
  if (scope.xyAuto || !scope.xyManual) {
    scope.xyManual = { x: scaleOf(last.x, DIVS_X), y: scaleOf([...last.y.values()][0] ?? { lo: -1, hi: 1 }, DIVS_Y) };
    scope.xyAuto = false;
  }
  return scope.xyManual;
}

// ---- the graphs -------------------------------------------------------------------------------------------------------------

/**
 * A scope's data as the shell's graph, about `width` px of plot wide (for choosing how finely to read the recording), or
 * null when it shows nothing. Time plots, X-Y plots, spectra, DC sweeps and Bode plots.
 */
export function scopeGraph(scope: ScopeRuntime, model: SimulationModel, width: number): GraphData | null {
  const elms = [...new Set(scope.traces.map((t) => t.elm))];
  const title = elms.length === 1
    ? [model.designator(elms[0]), model.scopeCaption(elms[0])].filter(Boolean).join("  ")
    : elms.map((e) => model.designator(e) ?? "?").join(", ");
  if (scope.sweep) return sweepGraph(scope, model, title);
  if (scope.has(ScopeFlag.fft)) return fftGraph(scope, model, title);
  if (scope.isXY) return xyGraph(scope, model, title);
  return timeGraph(scope, model, title, width);
}

/** One trace's min and max per cell as graph points. */
function cellTrace(scope: ScopeRuntime, model: SimulationModel, t: ScopeTrace, cells: typeof EMPTY_CELLS, note: string): GraphTrace {
  const j = scope.traces.indexOf(t), y = new Float64Array(cells.count), yMax = new Float64Array(cells.count);
  for (let i = 0; i < cells.count; i++) {
    const o = (i * cells.traces + j) * 2;
    y[i] = cells.v[o];
    yMax[i] = cells.v[o + 1];
  }
  const colour = traceColor(scope, t);
  return { name: scopeTraceName(model, scope, t), unit: t.unit, colour, textColour: textColor(colour), x: cells.ts, xEnd: cells.te, y, yMax, ...(note ? { note } : {}) };
}

function timeGraph(scope: ScopeRuntime, model: SimulationModel, title: string, width: number): GraphData {
  const sim = model.sim, view = scope.view;
  const traces = scope.visibleTraces;
  const units = [...new Set(traces.map((t) => t.unit))];
  // a second unit takes a gutter at the right
  const plotWidth = Math.max(1, units.length > 1 ? width - 40 : width);
  const bucket = scope.bucketTime(sim), now = sim.t;
  const defaultSpan = view.liveSpan ?? plotWidth * bucket;
  // live: fill the first screen left to right from where the recording started, then follow;
  // with a trigger, start a division before the trace's last crossing that fills a screen
  let x0: number, span: number;
  let trig: { t: number | null; level: number } | null = null;
  if (view.live) {
    span = defaultSpan;
    x0 = now - scope.startedAt < span ? scope.startedAt : now - span;
    trig = view.trigger.edge ? findTrigger(scope, span, plotWidth, now) : null;
    if (trig?.t != null) x0 = trig.t - TRIGGER_AT * span;
  } else {
    span = view.span || defaultSpan;
    x0 = view.start;
  }
  const x1 = x0 + span;
  // the recording's cells at about one per pixel; while a stretch's detail is still being read
  // back from its temporary file, a coarser level stands in
  const rec = scope.recording;
  let level = rec ? rec.levelFor(span / plotWidth) : 0;
  if (rec) while (level + 1 < rec.levelCount && !rec.available(level, x0, x1)) level++;
  const pad = rec ? rec.cellTime(level) : 0;
  const cells = rec ? readCells(rec, level, x0 - pad, x1 + pad) : EMPTY_CELLS;

  // vertical scales, one per unit: fitted to what's visible, or the scope's manual ones
  const auto = new Map<string, ScopeScale>();
  for (const u of units) {
    let a = Infinity, b = -Infinity;
    for (const t of traces) {
      if (t.unit !== u) continue;
      const j = scope.traces.indexOf(t);
      for (let i = 0; i < cells.count; i++) {
        if (cells.te[i] <= x0 || cells.ts[i] >= x1) continue;
        const o = (i * cells.traces + j) * 2;
        a = Math.min(a, cells.v[o]);
        b = Math.max(b, cells.v[o + 1]);
      }
    }
    // held while the data fits it, so a waveform of changing size doesn't make the axis jump
    const sc = holdScale(view.autoHeld.get(u), fitScale(a, b), a, b, performance.now());
    if (a <= b) view.autoHeld.set(u, sc);
    auto.set(u, sc);
  }
  const scales = new Map<string, ScopeScale>();
  for (const u of units) {
    if (!view.autoY && !view.scales.has(u)) view.scales.set(u, { ...auto.get(u)! });
    scales.set(u, view.autoY ? auto.get(u)! : view.scales.get(u)!);
  }

  const measured = measurements(scope, traces, x0, span, plotWidth);
  const ranges = new Map<string, GraphSideRange>(units.map((u) => [u, rangeOf(scales.get(u)!, DIVS_Y)]));
  const trigTrace = view.trigger.edge ? scope.traces[triggerIndex(scope)] : undefined;
  const triggerLevel = view.trigger.level ?? trig?.level ?? null;
  const trigger: GraphTrigger | undefined = trigTrace && scales.get(trigTrace.unit) && triggerLevel !== null && view.live
    ? { level: triggerLevel, unit: trigTrace.unit, colour: traceColor(scope, trigTrace), at: trig?.t ?? null, edge: view.trigger.edge > 0 ? "rising" : "falling" }
    : undefined;
  const x = { lo: x0, hi: x1 };
  const last = base("time", x, ranges, traces, `${si(niceCeil(span / DIVS_X), "s")}/div`);
  Object.assign(last, { x0, bucket, defaultSpan, now, oldest: rec?.start ?? now, auto, scales, locked: trig?.t != null });
  shown.set(scope, last);
  return {
    title, x: { ...x, unit: "s", name: "t" }, ranges, ...(trigger ? { trigger } : {}),
    traces: traces.map((t, k) => cellTrace(scope, model, t, cells, measured[k])),
  };
}

/**
 * The trigger: the last time the trigger trace crossed the level in the trigger's direction that
 * still leaves a full screen after it (null: none in the last few screens, so the plot scrolls).
 * Crossings are found on the recording at about two cells per pixel, between cell midpoints,
 * with a little hysteresis against noise; the level, unless set, is the middle of the swing.
 */
function findTrigger(scope: ScopeRuntime, span: number, width: number, now: number): { t: number | null; level: number } | null {
  const rec = scope.recording, tr = scope.view.trigger;
  if (!rec || !scope.traces.length) return null;
  const j = triggerIndex(scope);
  const level = rec.levelFor(span / width / 2);
  const cells = readCells(rec, level, Math.max(rec.start, now - 4 * span), now);
  if (cells.count < 3) return null;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < cells.count; i++) {
    const o = (i * cells.traces + j) * 2;
    lo = Math.min(lo, cells.v[o]);
    hi = Math.max(hi, cells.v[o + 1]);
  }
  const L = tr.level ?? (lo + hi) / 2;
  if (!(hi > lo)) return { t: null, level: L };
  const hyst = (hi - lo) * 0.05, dir = tr.edge;
  const latest = now - (1 - TRIGGER_AT) * span;
  let armed = false, best: number | null = null, pt = 0, pm = 0;
  for (let i = 0; i < cells.count; i++) {
    const o = (i * cells.traces + j) * 2;
    const m = (cells.v[o] + cells.v[o + 1]) / 2, t = (cells.ts[i] + cells.te[i]) / 2;
    if (dir * (m - L) < -hyst) armed = true;
    else if (armed && dir * (m - L) >= 0 && i > 0) {
      armed = false;
      const tc = m === pm ? t : pt + ((L - pm) / (m - pm)) * (t - pt);
      if (tc <= latest) best = tc;
    }
    pt = t;
    pm = m;
  }
  return { t: best, level: L };
}

/**
 * Each trace's measurements (those switched on, e.g. "max 4.27 V  f 52.08 Hz") over the visible
 * window, or between cursors A and B when both are placed, from the recording at a finer level
 * than drawn (about 4000 cells across the window).
 */
function measurements(scope: ScopeRuntime, traces: ScopeTrace[], x0: number, span: number, width: number): string[] {
  const rec = scope.recording;
  if (!rec || !anyMeasure(scope)) return traces.map(() => "");
  let w0 = x0, w1 = x0 + span;
  const cursors = scope.view.cursors;
  if (MEASUREMENT_CURSORS && cursors.length === 2) {
    const [a, b] = cursors.map((c) => scope.view.live ? x0 + c : c);
    w0 = Math.min(a, b);
    w1 = Math.max(a, b);
  }
  if (!(w1 > w0)) return traces.map(() => "");
  let level = rec.levelFor(Math.min(span / width, (w1 - w0) / 4000));
  while (level + 1 < rec.levelCount && !rec.available(level, w0, w1)) level++;
  const cells = readCells(rec, level, w0, w1);
  const cycles = scope.measures.has(WHOLE_CYCLES);
  // edges re-read from the finest detail still in memory around each one
  const fine = (a: number, b: number) => {
    let l = 0;
    while (l + 1 < rec.levelCount && !rec.available(l, a, b)) l++;
    return readCells(rec, l, a, b);
  };
  const results = traces.map((t) => measure(cells, scope.traces.indexOf(t), w0, w1, cycles, fine));
  // phase against the first trace; efficiency against the first power trace
  const ref = results[0], firstPower = traces.findIndex((t) => t.unit === "W");
  return traces.map((t, k) => measurementText(scope, results[k], t.unit, {
    phase: k === 0 ? undefined : phase(results[k].rises, ref.rises, ref.period),
    efficiency: t.unit !== "W" || k === firstPower || firstPower < 0 ? undefined
      : Math.abs(results[firstPower].avg) > 0 ? Math.abs(results[k].avg) / Math.abs(results[firstPower].avg) : null,
  }));
}

function xyGraph(scope: ScopeRuntime, model: SimulationModel, title: string): GraphData | null {
  const axes = scope.xyTraces;
  if (!axes) return null;
  const [tx, ty] = axes;
  // the newest points, in order: 4096 of them, or the whole ring with a long trail
  const cap = ScopeRuntime.xyCapacity, n = Math.min(scope.xyCount, scope.measures.has("xylong") ? cap : 4096);
  const at = (i: number) => (scope.xyPtr - n + i + cap) % cap;
  const xs = new Float64Array(n), ys = new Float64Array(n);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = xs[i] = scope.xy[at(i) * 2], y = ys[i] = scope.xy[at(i) * 2 + 1];
    if (Number.isFinite(x) && Number.isFinite(y)) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  // auto: centered on the range gathered so far (holdEnvelope), so a wandering figure, like a
  // chaotic attractor, stays still; off: the origin in the middle at the scale set then
  const env = scope.xyEnvelope, now = performance.now();
  env.x = holdEnvelope(env.x, minX, maxX, now);
  env.y = holdEnvelope(env.y, minY, maxY, now);
  const { x: xScale, y: yScale } = scope.xyAuto || !scope.xyManual
    ? { x: centeredScale(env.x?.lo ?? 0, env.x?.hi ?? 0, DIVS_X), y: centeredScale(env.y?.lo ?? 0, env.y?.hi ?? 0, DIVS_Y) }
    : scope.xyManual;
  const xr = rangeOf(xScale, DIVS_X), yr = rangeOf(yScale, DIVS_Y);
  // one curve, in the voltage colour
  const colour = (light() ? LIGHT_COLORS : COLORS)[ScopeValue.voltage];
  const ranges = new Map<string, GraphSideRange>([[ty.unit, yr]]);
  shown.set(scope, base("xy", xr, ranges, [ty], `${scopeTraceName(model, scope, ty)} vs ${scopeTraceName(model, scope, tx)}`));
  return {
    title, xy: true, x: { ...xr, unit: tx.unit, name: scopeTraceName(model, scope, tx) }, ranges,
    traces: [{ name: scopeTraceName(model, scope, ty), unit: ty.unit, colour, textColour: textColor(colour), x: xs, y: ys }],
  };
}

/** One value series against x, ascending: a descending one is turned round. */
const ascending = (x: readonly number[], ...series: readonly (readonly number[])[]): { x: number[]; series: number[][] } =>
  x.length > 1 && x[0] > x[x.length - 1] ? { x: [...x].reverse(), series: series.map((s) => [...s].reverse()) } : { x: [...x], series: series.map((s) => [...s]) };

/** How opaque a parameter sweep's first run is; the last is solid. */
const FAINTEST = 0.3;

/** A sweep's ranges up the side: the fitted ones, replaced by those navigation gave. */
const navigated = (scope: ScopeRuntime, fitted: ReadonlyMap<string, GraphSideRange>): Map<string, GraphSideRange> =>
  new Map([...fitted].map(([unit, range]) => [unit, scope.view.sweepY.get(unit) ?? range]));

/** What a sweep did not find, a legend line each: the runs that stopped, or the points without an operating point. */
function failureNotes(sw: SweepPlot): string[] {
  if (!sw.failed.length) return [];
  // a stopped run has no value at its end (the runs are in time, ascending; each trace's come first)
  if (sw.runs) return sw.runs.filter((_, k) => Number.isNaN(sw.series[k][sw.series[k].length - 1])).map((run) => `${run} stopped early`);
  return sw.failed.length > 3 ? [`${sw.failed.length} points not found`] : sw.failed.map((v) => `not found at ${numberText(si(v, sw.unit))}`);
}

/**
 * A DC sweep's result: each trace against the swept source's value, the first trace's unit on the left axis and a second
 * unit (if any) on the right; or an AC sweep's Bode plot: frequency on a log axis, each trace's magnitude (dB) against
 * the left axis and its phase (degrees, dashed) against the right.
 */
function sweepGraph(scope: ScopeRuntime, model: SimulationModel, title: string): GraphData | null {
  const sw = scope.sweep!;
  if (!sw.x.length) return null;
  const name = (t: ScopeTrace) => scopeTraceName(model, scope, t);
  const span = (all: readonly (readonly number[])[]): GraphSideRange => {
    let lo = Infinity, hi = -Infinity;
    for (const ys of all) for (const v of ys) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return rangeOf(centeredScale(Number.isFinite(lo) ? lo : 0, Number.isFinite(hi) ? hi : 0, DIVS_Y), DIVS_Y);
  };
  if (sw.phase) {
    const traces = scope.traces.slice(0, sw.series.length);
    const { x, series } = ascending(sw.x, ...sw.series, ...sw.phase);
    const mags = series.slice(0, traces.length), phases = series.slice(traces.length);
    const ranges = new Map<string, GraphSideRange>([["dB", span(mags)], ["°", span(phases)]]);
    const xr = scope.view.sweepX ?? { lo: x[0], hi: x[x.length - 1] };
    const sides = navigated(scope, ranges);
    const line = (t: ScopeTrace, nm: string, unit: string, ys: number[], dash: boolean): GraphTrace => {
      const colour = traceColor(scope, t);
      return { name: nm, unit, colour, textColour: textColor(colour), x, y: ys, ...(dash ? { dash: true } : {}) };
    };
    shown.set(scope, base("sweep", xr, sides, [], sw.title));
    return {
      title, x: { ...xr, unit: "Hz", name: "f", log: true }, ranges: sides,
      traces: [...traces.map((t, j) => line(t, name(t), "dB", mags[j], false)), ...traces.map((t, j) => line(t, `${name(t)} phase`, "°", phases[j], true))],
    };
  }
  // a parameter sweep's runs: each trace's series for run k at j · runs + k
  const runs = sw.runs?.length ?? 1;
  const traces = scope.traces.slice(0, sw.series.length / runs);
  const units = [...new Set(traces.map((t) => t.unit))].slice(0, 2);
  const { x, series } = ascending(sw.x, ...sw.series);
  const ranges = new Map<string, GraphSideRange>(units.map((u) => {
    const own: number[][] = [];
    traces.forEach((t, j) => { if (t.unit === u) for (let k = 0; k < runs; k++) own.push(series[j * runs + k]); });
    return [u, span(own)];
  }));
  // until navigated, the swept range exactly, from start to stop
  const xr = scope.view.sweepX ?? { lo: x[0], hi: x[x.length - 1] > x[0] ? x[x.length - 1] : x[0] + 1 };
  const lines: GraphTrace[] = [];
  traces.forEach((t, j) => {
    if (!units.includes(t.unit)) return;
    const colour = traceColor(scope, t);
    // the runs from faint to strong, in the order they were given
    for (let k = 0; k < runs; k++) {
      lines.push({ name: sw.runs ? `${name(t)} (${sw.runs[k]})` : name(t), unit: t.unit, colour, textColour: textColor(colour), x, y: series[j * runs + k],
        ...(runs > 1 ? { opacity: FAINTEST + (1 - FAINTEST) * (k / (runs - 1)) } : {}) });
    }
  });
  const sides = navigated(scope, ranges);
  shown.set(scope, base("sweep", xr, sides, [], sw.title));
  const notes = failureNotes(sw);
  return { title, x: { ...xr, unit: sw.unit, name: sw.label, value: true }, ranges: sides, traces: lines, ...(notes.length ? { legendNotes: notes } : {}) };
}

/**
 * A spectrum of the first trace: the newest 1024 cells at the scope's time scale, windowed (Hann,
 * flat-top or none) and scaled so a sinusoid reads its amplitude. Optionally harmonics 2–10 marked
 * with the THD, and frequency on a logarithmic axis.
 */
function fftGraph(scope: ScopeRuntime, model: SimulationModel, title: string): GraphData | null {
  const t = scope.visibleTraces[0];
  if (!t) return null;
  const db = scope.has(ScopeFlag.logSpectrum), logF = scope.measures.has("logfreq"), showH = scope.measures.has("harmonics");
  // the newest cells at the scope's own time scale (the level nearest one cell per pixel)
  const rec = scope.recording;
  const level = rec ? rec.levelFor(scope.bucketTime(model.sim)) : 0;
  const recent = rec ? readTail(rec, level, 1024) : EMPTY_CELLS;
  const j = scope.traces.indexOf(t);
  let n = 1;
  while (n * 2 <= recent.count) n *= 2;
  const view = scope.view;
  const fs = rec ? 1 / rec.cellTime(level) : 1, df = fs / Math.max(n, 2);
  let mags: Float64Array = new Float64Array(Math.max(1, n / 2));
  let peak = 1e-15, peakBin = 1, last = 1;
  if (n >= 16) {
    const x = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const o = ((recent.count - n + k) * recent.traces + j) * 2;
      x[k] = (recent.v[o] + recent.v[o + 1]) / 2;
    }
    mags = spectrum(x, scope.fftWindow);
    for (let k = 1; k < n / 2; k++) if (mags[k] > peak) { peak = mags[k]; peakBin = k; }
    // the part of the spectrum with content: past the last bin above 1% of the peak
    last = peakBin;
    for (let k = n / 2 - 1; k > peakBin; k--) if (mags[k] > peak * 0.01) { last = k; break; }
  }
  const h = showH && n >= 16 ? harmonics(mags) : null;
  // automatic: 0 Hz (the first bin on a log axis) to a round frequency past the content, up to
  // Nyquist; up to just above the peak (linear) or 80 dB below it (dB, relative to the peak)
  const autoSpan = Math.min(fs / 2, niceCeil(Math.max(last * 1.3, peakBin * 4) * df)) || 1;
  const hz = view.fftX ?? { lo: logF ? df : 0, hi: autoSpan };
  const lo = logF ? Math.max(hz.lo, df / 4, 1e-12) : hz.lo;
  let hi = logF ? Math.max(hz.hi, df) : hz.hi;
  if (!(hi > lo)) hi = logF ? lo * 10 : lo + (df || 1);
  const vr = view.fftY ?? (db ? { lo: -80, hi: 0 } : { lo: 0, hi: peak * 1.1 });
  const unit = db ? "dB" : t.unit;
  const lv = (m: number) => db ? 20 * Math.log10(Math.max(m, 1e-30) / peak) : m;
  const bins = n >= 16 ? n / 2 - 1 : 0;
  const fx = new Float64Array(bins), fy = new Float64Array(bins);
  for (let k = 1; k <= bins; k++) {
    fx[k - 1] = k * df;
    fy[k - 1] = lv(mags[k]);
  }
  const colour = traceColor(scope, t), tname = `${scopeTraceName(model, scope, t)} spectrum${db ? " (dB)" : ""}`;
  const note = h ? `THD ${Number.isFinite(h.thd) ? numberText(`${(h.thd * 100).toFixed(2)}%`) : "–"}` : "";
  // the peak (or the fundamental and its harmonics) in the plot's neutral text color
  const marks: GraphMark[] = [];
  if (n >= 16) {
    if (h) {
      marks.push({ x: h.bins[0] * df, trace: tname, kind: "peak", label: `${numberText(si(h.fundamental * df, "Hz", true, 4))}  ${numberText(si(h.amps[0], t.unit, true, 3))}` });
      h.bins.slice(1).forEach((bin, i) => marks.push({ x: bin * df, trace: tname, kind: "harmonic", label: `${i + 2}` }));
    } else marks.push({ x: peakBin * df, trace: tname, kind: "peak", label: `${numberText(si(peakBin * df, "Hz", true, 4))}  ${numberText(si(peak, t.unit, true, 3))}` });
  }
  const ranges = new Map<string, GraphSideRange>([[unit, vr]]);
  const last0 = base("fft", { lo, hi }, ranges, [t], "FFT");
  last0.logX = logF;
  shown.set(scope, last0);
  return {
    title, x: { lo, hi, unit: "Hz", name: "f", ...(logF ? { log: true } : { value: true }) }, ranges, marks,
    traces: [{ name: tname, unit, colour, textColour: textColor(colour), x: fx, y: fy, ...(note ? { note } : {}) }],
    // the bin under the pointer: its frequency and level (and dB below the peak)
    ...(n >= 16 ? {
      readout: (f: number) => {
        const k = Math.max(1, Math.min(n / 2 - 1, Math.round(f / df)));
        const below = 20 * Math.log10(Math.max(mags[k], 1e-30) / peak);
        return [`f = ${numberText(si(k * df, "Hz", true, 4))}`, { text: `${numberText(si(mags[k], t.unit, true, 4))}  (${numberText(`${below.toFixed(1)} dB`)})`, colour: textColor(colour) }];
      },
    } : {}),
  };
}

// ---- the tiles --------------------------------------------------------------------------------------------------------------

/** The speaker in a 34 × 20 chip: with sound waves when on, an X when off. */
function drawSpeaker(ctx: CanvasRenderingContext2D, rect: { x: number; y: number }, _ink: string, on: boolean): void {
  const { x, y } = rect;
  ctx.lineWidth = 1.2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x + 9, y + 7);
  ctx.lineTo(x + 12, y + 7);
  ctx.lineTo(x + 17, y + 4);
  ctx.lineTo(x + 17, y + 16);
  ctx.lineTo(x + 12, y + 13);
  ctx.lineTo(x + 9, y + 13);
  ctx.closePath();
  if (on) {
    ctx.fill();
    for (const radius of [5, 8]) {
      ctx.beginPath();
      ctx.arc(x + 16, y + 10, radius, -0.7, 0.7);
      ctx.stroke();
    }
  } else {
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 21, y + 7); ctx.lineTo(x + 25, y + 13);
    ctx.moveTo(x + 25, y + 7); ctx.lineTo(x + 21, y + 13);
    ctx.stroke();
  }
}

/**
 * The header, left to right: the plot's own switch (Trigger, Live while navigating, dB on a spectrum), then Sound and
 * Auto, which every plot has. A click switches one, coloured when on; a right-click opens its options. Every setting is
 * also in the scope's right-click menu. A sweep's result has none.
 */
function chipsOf(scope: ScopeRuntime, host: ScopeHost): ScopeChip[] {
  if (scope.sweep) return [];
  const fft = scope.has(ScopeFlag.fft), xy = !fft && scope.isXY, timePlot = !fft && !xy, view = scope.view;
  const toggle = (tile: ScopeSwitch) => () => host.toggle(scope, tile);
  const panel = (p: ScopePanel) => (at: ScopeAnchor) => host.panel(scope, p, at.x, at.y, at.top);
  const chips: ScopeChip[] = [];
  if (timePlot && view.live) {
    const tr = view.trigger;
    const state = !tr.edge ? "off" : shown.get(scope)?.locked ? `${tr.edge > 0 ? "rising" : "falling"} edge` : "waiting for the trace to cross the level";
    chips.push({ label: "Trigger", on: tr.edge !== 0, width: 48, tip: `Trigger: ${state}. Right-click for the edge, trace and level.`, run: toggle("trigger"), menu: panel("trigger") });
  } else if (timePlot) {
    chips.push({ label: "Live", width: 48, tip: "Show the latest data. Double-click also returns to live view.", run: () => scope.goLive() });
  } else if (fft) {
    chips.push({ label: "dB", on: scope.has(ScopeFlag.logSpectrum), width: 48, tip: "Logarithmic spectrum.", run: toggle("db") });
  }
  if (scope.visibleTraces.length) {
    const trace = host.listeningTrace(scope);
    chips.push({
      label: "Sound", on: !!trace, width: 34, draw: drawSpeaker, run: toggle("audio"), menu: panel("audio"),
      tip: `${trace ? `Sound: playing ${scopeTraceName(host.model(), scope, trace)}.` : "Sound: off. Plays the last trace and mode."} Right-click for sound options.`,
    });
  }
  chips.push({
    label: "Auto", width: 34, run: toggle("auto"), menu: fft ? undefined : panel("scale"),
    on: timePlot ? view.autoY : xy ? scope.xyAuto : !view.fftX && !view.fftY,
    tip: timePlot ? "Fit the vertical axis to the visible data. Right-click to set the scale."
      : xy ? "Fit and center the figure gathered so far. Off: the origin in the middle. Right-click to set the scale."
        : "Fit the spectrum: from 0 Hz past its content, up to its peak. Off: keep the view.",
  });
  return chips;
}

/**
 * Show new ranges: `x` along the bottom (time, X or frequency), `y` up the side (by unit). A time plot that's live while
 * running stays live when zoomed (its window gets the new length); otherwise moving through time leaves live. Values
 * stop being automatic on the axes that move.
 */
function navigate(scope: ScopeRuntime, host: ScopeHost, change: ScopeNavigation): void {
  const last = shown.get(scope), view = scope.view;
  if (!last) return;
  const { x, y } = change;
  if (last.kind === "sweep") {
    if (x) view.sweepX = { lo: x.lo, hi: x.hi };
    for (const [unit, range] of y ?? []) view.sweepY.set(unit, { lo: range.lo, hi: range.hi });
    return;
  }
  if (x) {
    if (last.kind === "time") {
      if (change.how === "zoom" && view.live && host.model().running) {
        view.liveSpan = Math.min(1e12, Math.max(host.model().sim.maxTimeStep * 8, x.hi - x.lo));
      } else {
        if (view.live) {
          view.live = false;
          view.cursors = view.cursors.map((c) => last.x0 + c);
        }
        const asked = x.hi - x.lo, had = last.x.hi - last.x.lo;
        // a pan keeps the length, so a new one there was typed into the axis: applied as it is
        const typed = change.how === "pan" && Math.abs(asked - had) > had * 1e-9;
        view.start = x.lo;
        view.span = Math.max(last.bucket * 4, asked);
        // gestures keep the view on the recording: not zoomed out much beyond it (or a typed length), not panned off it
        if (!typed) {
          view.span = Math.min(Math.max(last.defaultSpan, (last.now - last.oldest) * 1.25, had), view.span);
          view.start = Math.max(last.oldest - view.span / 2, view.start);
          view.start = Math.min(last.now - view.span / 2, view.start);
        }
        view.start = Math.max(0, view.start);
      }
    } else if (last.kind === "xy") xyManual(scope, last).x = scaleOf(x, DIVS_X);
    else if (last.kind === "fft") view.fftX = last.logX ? { lo: x.lo, hi: x.hi } : { lo: Math.max(0, x.lo), hi: x.hi };
  }
  if (y) {
    if (last.kind === "time") {
      const manual = manualScales(scope);
      for (const [unit, range] of y) manual.set(unit, scaleOf(range, DIVS_Y));
    } else if (last.kind === "xy") {
      const range = [...y.values()][0];
      if (range) xyManual(scope, last).y = scaleOf(range, DIVS_Y);
    } else if (last.kind === "fft") {
      const range = [...y.values()][0];
      if (range) view.fftY = { lo: range.lo, hi: range.hi };
    }
  }
}

const tiles = new WeakMap<ScopeRuntime, ScopeTile>();

/** One scope as a tile; its parts read the scope as it is when the shell asks. */
function tileOf(scope: ScopeRuntime, host: ScopeHost): ScopeTile {
  const timePlot = () => !scope.sweep && !scope.has(ScopeFlag.fft) && !scope.isXY;
  return {
    id: String(scope.id),
    get column() { return scope.position; },
    data: (width) => scopeGraph(scope, host.model(), width),
    navigate: (change) => navigate(scope, host, change),
    begin: (merge) => scope.pushNav(merge),
    reset: () => scope.resetView(host.model().sim.t),
    get anchorEnd() { return timePlot() && scope.view.live && host.model().running; },
    get chips() { return chipsOf(scope, host); },
    get label() {
      const text = shown.get(scope)?.label;
      if (!text) return undefined;
      return scope.sweep ? { text } : { text, tip: "Plot: time, X-Y or FFT. Click to change.", run: (at: ScopeAnchor) => host.panel(scope, "plot", at.x, at.y, at.top) };
    },
    get cursors() {
      if (!MEASUREMENT_CURSORS || !timePlot()) return undefined;
      const view = scope.view, x0 = shown.get(scope)?.x0 ?? 0;
      return {
        at: view.cursors.map((c) => view.live ? x0 + c : c),
        // stored as the view keeps cursors: from the left edge while live
        set: (index: number, x: number) => { view.cursors[index] = view.live ? x - x0 : x; },
        remove: (index: number) => { view.cursors.splice(index, 1); },
      };
    },
    get trigger() {
      if (!timePlot()) return undefined;
      return {
        begin: () => host.beginTriggerEdit(),
        set: (level: number) => { scope.view.trigger.level = level; },
        end: (changed: boolean) => host.endTriggerEdit(changed),
      };
    },
    get trace() {
      return scope.sweep ? undefined : (index: number, at: ScopeAnchor) => {
        const trace = shown.get(scope)?.traces[index];
        if (trace) host.traceMenu(scope, trace, at.x, at.y, at.top);
      };
    },
  };
}

/** A scope's tile, the same one wherever the scope is shown. */
export function scopeTile(scope: ScopeRuntime, host: ScopeHost): ScopeTile {
  let tile = tiles.get(scope);
  if (!tile) tiles.set(scope, tile = tileOf(scope, host));
  return tile;
}

/** The model's scopes as the scope pane's tiles, in order. */
export function scopeTiles(host: ScopeHost): ScopeTile[] {
  return host.model().scopes.map((scope) => scopeTile(scope, host));
}
