// A live scope: its view, trigger, sweep result and ScopeRuntime, which records its traces (scope-traces.ts) each
// timestep and keeps its display settings and Zoom back history.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { ScopeFlag, ScopeValue, type Simulator } from "../engine";
import { AudioCapture } from "./audio-capture";
import { Recording } from "./recording";
import type { Envelope, FFTWindow, HeldScale } from "./scope-math";
import type { Range } from "./scope-nav";
import { MathTrace, type ScopeTrace } from "./scope-traces";

// =====================================================================================================================
// GIVEN VALUES                                                                                     @anchor scope.given
// =====================================================================================================================

/** Wheel steps closer together than this count as one Zoom back step. */
const NAV_BURST_MS = 600;

/** The views Zoom back remembers. */
const NAV_HISTORY_MAX = 50;

// =====================================================================================================================
// SCOPE RUNTIME                                                                                  @anchor scope.runtime
// =====================================================================================================================


/**
 * Scopes drawn on the schematic (CircuitJS's undocked scopes, Undock / Dock). Off for now by the owner's choice: scopes
 * live in the scope panel only, and the ones a file places on the schematic open there. The tests turn it on.
 */
export const SHEET_SCOPES = { on: false };

/** Manual vertical scale for one unit: per division and the value at the middle. */
export interface ScopeScale {
  perDiv: number;
  center: number;
}

/** A scope's view, as Zoom back restores it. */
interface ScopeNavState {
  live: boolean;
  start: number;
  span: number;
  liveSpan?: number;
  autoY: boolean;
  scales: Map<string, ScopeScale>;
  fftX: Range | null;
  fftY: Range | null;
  sweepX: Range | null;
  sweepY: Map<string, Range>;
  xyAuto: boolean;
  xyManual: { x: ScopeScale; y: ScopeScale } | null;
}

export interface ScopeView {
  live: boolean;
  /** Left edge (circuit time) when not live. */
  start: number;
  /** Time across the plot when not live (0: one bucket per pixel). */
  span: number;
  /** Fit the vertical scale to the visible data; off: `scales` per unit. */
  autoY: boolean;
  /** The automatic scales last shown, per unit: kept while the data fits them (holdScale). */
  autoHeld: Map<string, HeldScale>;
  /** Explicit live-window duration (set by zooming or typing it; saved with the view), cleared by native time-scale changes. */
  liveSpan?: number;
  scales: Map<string, ScopeScale>;
  /** A spectrum's frequency and magnitude ranges once navigated (null: automatic). */
  fftX: Range | null;
  fftY: Range | null;
  /** A sweep result's ranges once navigated (null and none: fitted to the result). */
  sweepX: Range | null;
  sweepY: Map<string, Range>;
  /**
   * Measurement cursors (up to two, A then B): while live, times from the left edge of the plot
   * (they stay put on screen, and on a triggered waveform); while navigating, circuit times.
   */
  cursors: number[];
  trigger: ScopeTrigger;
}

/** An edge trigger: the live view starts where a trace last crossed a level. */
export interface ScopeTrigger {
  /** 0: off (the plot scrolls), 1: rising edge, −1: falling edge. */
  edge: number;
  /** Which trace (index into the scope's traces). */
  trace: number;
  /** The level; null: the middle of the trace's swing. */
  level: number | null;
}

let nextScopeId = 1;

/**
 * A DC sweep's result, which a scope shows instead of sampling: its traces' values against the
 * swept source's (x). Not saved with the circuit (it's a result: run the sweep again).
 */
export interface SweepPlot {
  /** The scope's header ("DC sweep of V1", "R1 stepped"). */
  title: string;
  /** What runs along x (the swept source's designator, or "time") and its unit. */
  label: string;
  unit: string;
  x: number[];
  /**
   * The values along x: one series per trace in the scope's trace order, or with runs, one per trace
   * and run (trace j, run k at j · runs + k); NaN where a point wasn't found.
   */
  series: number[][];
  /** A parameter sweep's runs, by the value stepped ("4.7 kΩ"), or none (one run). */
  runs?: string[];
  /** Swept values whose operating point wasn't found. */
  failed: number[];
  /**
   * An AC sweep's Bode plot: x is frequency (a log axis), `series` the magnitudes in dB and these
   * the phases in degrees, one per trace.
   */
  phase?: number[][];
  /** The same sweep again on the circuit as it is now, into the same scope (Run and Reset call it). */
  rerun?: () => ScopeRuntime | string;
}

/** A live scope and its recording, traces, display settings, and navigation state. */
export class ScopeRuntime {
  /** A DC sweep's result (the scope shows it and doesn't sample), or null. */
  sweep: SweepPlot | null = null;
  /** X-Y points kept: a long trail ("xylong") draws them all, a short one the newest 4096. */
  static readonly xyCapacity = 65536;
  readonly id = nextScopeId++;
  /** Every sample of the traces since the scope (re)started; null until the first sample. */
  recording: Recording | null = null;
  /** Recent (x, y) pairs for XY mode, one per timestep. */
  readonly xy = new Float64Array(ScopeRuntime.xyCapacity * 2);
  xyPtr = 0;
  xyCount = 0;
  /** X-Y auto scale: fit and center the figure gathered so far; off: the origin in the middle. */
  xyAuto = true;
  /** The range each X-Y axis has gathered (holdEnvelope), for its auto scale. */
  xyEnvelope: { x?: Envelope; y?: Envelope } = {};
  /** The X-Y scales with auto off: the origin centered when switched off, or where navigated. */
  xyManual: { x: ScopeScale; y: ScopeScale } | null = null;
  /**
   * NodeForge's measurements switched on (beyond CircuitJS's flags) and its options, saved together
   * (`nfme`): "cycles" (measure over whole cycles), the FFT window ("fftflattop", "fftrect"; else
   * Hann), "harmonics", "logfreq", X-Y axes ("xyx2", "xyy0": trace indices) and "xylong" (a long trail).
   */
  measures = new Set<string>();

  get fftWindow(): FFTWindow {
    return this.measures.has("fftflattop") ? "flattop" : this.measures.has("fftrect") ? "rect" : "hann";
  }

  set fftWindow(w: FFTWindow) {
    this.measures.delete("fftflattop");
    this.measures.delete("fftrect");
    if (w !== "hann") this.measures.add(w === "flattop" ? "fftflattop" : "fftrect");
  }

  setOption(key: string, on: boolean): void {
    if (on) this.measures.add(key);
    else this.measures.delete(key);
  }

  /** X-Y's traces: the chosen ones if still shown, else the first two shown. */
  get xyTraces(): [ScopeTrace, ScopeTrace] | null {
    const vis = this.visibleTraces;
    const chosen = (axis: "x" | "y") => {
      for (const k of this.measures) if (k.startsWith(`xy${axis}`)) { const t = this.traces[Number(k.slice(3))]; if (t && vis.includes(t)) return t; }
      return undefined;
    };
    const x = chosen("x") ?? vis[0], y = chosen("y") ?? vis.find((t) => t !== x);
    return x && y && x !== y ? [x, y] : null;
  }

  /** Plot this trace along X (or Y) on X-Y. */
  setXYTrace(axis: "x" | "y", t: ScopeTrace): void {
    for (const k of [...this.measures]) if (k.startsWith(`xy${axis}`)) this.measures.delete(k);
    this.measures.add(`xy${axis}${this.traces.indexOf(t)}`);
    this.clearXY();
  }
  /** Earlier views, for Zoom back (session only). */
  private navHistory: ScopeNavState[] = [];
  private navPushedAt = 0;
  readonly view: ScopeView = { live: true, start: 0, span: 0, autoY: true, autoHeld: new Map(), scales: new Map(), fftX: null, fftY: null, sweepX: null, sweepY: new Map(), cursors: [], trigger: { edge: 0, trace: 0, level: null } };
  private sampleValues = new Float64Array(0);
  readonly audio: AudioCapture;

  /**
   * The column the scope sits in (CircuitJS's position): scopes sharing a column are stacked, one
   * above the other.
   */
  position = 0;

  /** The time scale it started with (what Space goes back to), kept in step with the time step. */
  homeSpeed: number;

  constructor(public speed: number, readonly traces: ScopeTrace[], public flags: number) {
    this.homeSpeed = speed;
    this.audio = new AudioCapture();
  }

  has(flag: number): boolean {
    return (this.flags & flag) !== 0;
  }

  /** Add a part's trace before the math traces (they stay last). */
  addTrace(t: ScopeTrace): void {
    this.clearXYChoice();
    const i = this.traces.findIndex((x) => x instanceof MathTrace);
    if (i < 0 || t instanceof MathTrace) this.traces.push(t);
    else this.traces.splice(i, 0, t);
  }

  /**
   * The view as saved with the circuit (only what isn't automatic: manual scales, the time per
   * division set by zooming, a spectrum's ranges, X-Y's manual axes), or undefined.
   */
  encodeView(): string | undefined {
    const v = this.view, o: Record<string, unknown> = {};
    if (!v.autoY && v.scales.size) o.s = Object.fromEntries([...v.scales].map(([u, sc]) => [u, [sc.perDiv, sc.center]]));
    if (v.liveSpan !== undefined) o.l = v.liveSpan;
    if (v.fftX) o.fx = [v.fftX.lo, v.fftX.hi];
    if (v.fftY) o.fy = [v.fftY.lo, v.fftY.hi];
    if (!this.xyAuto && this.xyManual) o.xy = [[this.xyManual.x.perDiv, this.xyManual.x.center], [this.xyManual.y.perDiv, this.xyManual.y.center]];
    return Object.keys(o).length ? JSON.stringify(o) : undefined;
  }

  /** Restore a saved view (anything malformed is left automatic). */
  decodeView(text: string): void {
    let o: Record<string, unknown>;
    try { o = JSON.parse(text); } catch { return; }
    const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
    const pair = (x: unknown): [number, number] | null => Array.isArray(x) && x.length === 2 && num(x[0]) && num(x[1]) ? [x[0], x[1]] : null;
    const range = (x: unknown) => { const p = pair(x); return p && p[1] > p[0] ? { lo: p[0], hi: p[1] } : null; };
    const v = this.view;
    if (o.s && typeof o.s === "object") {
      for (const [u, x] of Object.entries(o.s as Record<string, unknown>)) {
        const p = pair(x);
        if (p && p[0] > 0) v.scales.set(u, { perDiv: p[0], center: p[1] });
      }
      if (v.scales.size) v.autoY = false;
    }
    if (num(o.l) && o.l > 0) v.liveSpan = o.l;
    v.fftX = range(o.fx);
    v.fftY = range(o.fy);
    const xy = Array.isArray(o.xy) && o.xy.length === 2 ? [pair(o.xy[0]), pair(o.xy[1])] : null;
    if (xy?.[0] && xy[1] && xy[0][0] > 0 && xy[1][0] > 0) {
      this.xyManual = { x: { perDiv: xy[0][0], center: xy[0][1] }, y: { perDiv: xy[1][0], center: xy[1][1] } };
      this.xyAuto = false;
    }
  }

  /** Forget the chosen X-Y traces (their indices change when traces come and go). */
  clearXYChoice(): void {
    for (const k of [...this.measures]) if (/^xy[xy]\d/.test(k)) this.measures.delete(k);
  }

  /** Drop math traces whose operands are gone. */
  pruneMath(): void {
    const kept = this.traces.filter((t) => !(t instanceof MathTrace) || (this.traces.includes(t.a) && (!t.b || this.traces.includes(t.b))));
    if (kept.length !== this.traces.length) this.traces.splice(0, this.traces.length, ...kept);
  }

  /** A trace's value at the last timestep recorded. */
  latest(t: ScopeTrace): number {
    const j = this.traces.indexOf(t);
    return j >= 0 && j < this.sampleValues.length ? this.sampleValues[j] : NaN;
  }

  toggle(flag: number): void {
    this.flags ^= flag;
  }

  /** Traces shown, after the Show Voltage / Show Current switches. */
  get visibleTraces(): ScopeTrace[] {
    return this.traces.filter((t) =>
      t.value === ScopeValue.voltage ? this.has(ScopeFlag.showVoltage) : t.value === ScopeValue.current ? this.has(ScopeFlag.showCurrent) : true,
    );
  }

  /** XY mode needs two traces: the first is X, the second Y. */
  get isXY(): boolean {
    return this.has(ScopeFlag.plotXY) && this.visibleTraces.length >= 2;
  }

  /** When the recording started (time axis origin while it fills the first screen). */
  get startedAt(): number {
    return this.recording?.start ?? 0;
  }

  /** Back to the live view; cursors placed while navigating (at circuit times) go. */
  goLive(): void {
    if (!this.view.live) this.view.cursors = [];
    this.view.live = true;
  }

  /** Remember the view before navigating, for Zoom back (a burst of wheel steps counts once). */
  pushNav(burst = false): void {
    const now = performance.now();
    if (burst && now - this.navPushedAt < NAV_BURST_MS && this.navHistory.length) { this.navPushedAt = now; return; }
    this.navPushedAt = burst ? now : 0;
    const v = this.view;
    this.navHistory.push({
      live: v.live, start: v.start, span: v.span, liveSpan: v.liveSpan, autoY: v.autoY,
      scales: new Map([...v.scales].map(([u, sc]) => [u, { ...sc }])),
      fftX: v.fftX && { ...v.fftX }, fftY: v.fftY && { ...v.fftY },
      sweepX: v.sweepX && { ...v.sweepX }, sweepY: new Map(v.sweepY),
      xyAuto: this.xyAuto, xyManual: this.xyManual && { x: { ...this.xyManual.x }, y: { ...this.xyManual.y } },
    });
    if (this.navHistory.length > NAV_HISTORY_MAX) this.navHistory.shift();
  }

  get canNavBack(): boolean {
    return this.navHistory.length > 0;
  }

  /** Back to the view before the last navigation. */
  navBack(): void {
    const s = this.navHistory.pop();
    if (!s) return;
    const v = this.view;
    Object.assign(v, { live: s.live, start: s.start, span: s.span, liveSpan: s.liveSpan, autoY: s.autoY, fftX: s.fftX, fftY: s.fftY, sweepX: s.sweepX, sweepY: s.sweepY });
    v.scales = s.scales;
    this.xyAuto = s.xyAuto;
    this.xyManual = s.xyManual;
    this.navPushedAt = 0;
  }

  /**
   * Fit (Space or a double-click, as on the schematic): live at its own time per division, every
   * axis automatic (a spectrum's full range, X-Y fitted). Zoom back undoes it.
   */
  resetView(t: number): void {
    this.pushNav();
    this.setSpeed(this.homeSpeed, t);
    this.view.autoY = true;
    this.view.scales.clear();
    this.view.autoHeld.clear();
    this.view.fftX = this.view.fftY = null;
    this.view.sweepX = null;
    this.view.sweepY = new Map();
    this.xyAuto = true;
  }

  /** Start over: the recording is discarded (memory and temporary files). */
  reset(): void {
    this.recording?.dispose();
    this.recording = null;
    this.audio.reset();
    for (const t of this.traces) if (t instanceof MathTrace) t.reset();
    this.clearXY();
    this.view.autoHeld.clear();
    this.goLive();
  }

  /** Circuit time per pixel at the scope's own time scale. */
  bucketTime(sim: Simulator): number {
    return sim.maxTimeStep * this.speed;
  }

  /**
   * Circuit time per sample the scope was set to, kept while the time step changes (CircuitJS
   * counts a scope's time scale in timesteps; NodeForge keeps it in seconds). Null until the time
   * step first changes.
   */
  private sampleTime: number | null = null;

  /** Change the time scale (the recording stays: only the default view changes). */
  setSpeed(speed: number, _t: number): void {
    this.speed = Math.max(1, Math.min(1 << 20, Math.round(speed)));
    this.sampleTime = null;
    this.view.liveSpan = undefined;
    this.goLive();
  }

  /** The time step changed: keep the same time per division (as near as whole timesteps allow). */
  retime(oldStep: number, newStep: number, t: number): void {
    const sampleTime = this.sampleTime ?? this.speed * oldStep;
    this.homeSpeed = Math.max(1, Math.round((this.homeSpeed * oldStep) / newStep));
    this.setSpeed(sampleTime / newStep, t);
    this.sampleTime = sampleTime;
  }

  /** Start the X-Y plot over, its scale with it. */
  clearXY(): void {
    this.xyPtr = this.xyCount = 0;
    this.xyEnvelope = {};
  }

  /** Record the traces' values after a timestep. */
  sample(sim: Simulator): void {
    if (this.sweep) return;
    const n = this.traces.length;
    if (this.sampleValues.length !== n) this.sampleValues = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const t = this.traces[j];
      if (t instanceof MathTrace) {
        const v = this.sampleValues, ia = this.traces.indexOf(t.a), ib = t.b ? this.traces.indexOf(t.b) : -1;
        v[j] = t.compute(v[ia] ?? NaN, ib >= 0 ? v[ib] : 0, sim.t);
      } else this.sampleValues[j] = t.read();
    }
    // a new recording when there's none, the traces changed, or the resolution (max step) did;
    // it starts where this step began (0 after a reset)
    const r = this.recording;
    if (!r || r.traces !== n || r.cell !== sim.maxTimeStep || sim.t < r.end) {
      r?.dispose();
      this.recording = new Recording(n, Math.max(0, sim.t - sim.timeStep), sim.maxTimeStep);
    }
    this.recording!.add(sim.t, this.sampleValues);
    this.audio.add(sim.t, this.sampleValues);
    if (this.has(ScopeFlag.plotXY)) {
      const axes = this.xyTraces;
      if (axes) {
        this.xy[this.xyPtr * 2] = this.latest(axes[0]);
        this.xy[this.xyPtr * 2 + 1] = this.latest(axes[1]);
        this.xyPtr = (this.xyPtr + 1) % ScopeRuntime.xyCapacity;
        this.xyCount = Math.min(this.xyCount + 1, ScopeRuntime.xyCapacity);
      }
    }
  }
}
