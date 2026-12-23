// The scope menus: the right-click menu of a scope (in the Scopes pane or on the sheet), the options a header tile opens,
// and a trace's menu from its legend entry. Scope settings follow one system. Header tiles are on/off switches (sound,
// Trigger or dB, Auto), coloured when on; a right-click on one opens its options. The label beside them (time/div, FFT,
// X-Y) opens the plot type. The right-click menu has everything: what's plotted, the plot type, the tiles' settings in
// their order, measurements, time and navigation, then layout.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { type ScopeElm, ScopeFlag, ScopeValue } from "../engine";
import { type MenuEntry, showContextMenu } from "forge-shell/app/context-menu";
import { preparePlot } from "./console-scope";
import type { CircuitDocument } from "./document";
import { si } from "./format";
import { type ScopeRuntime, type ScopeScale, SHEET_SCOPES } from "./scope-runtime";
import { MathTrace, type MathOp, type ScopeTrace } from "./scope-traces";
import type { ScopeAudio, ScopeAudioMode } from "./scope-audio";
import { stepScale } from "./scope-math";
import { MEASURES, measureOn, setMeasure, WHOLE_CYCLES } from "./scope-measure";
import { quantitiesFor } from "./scope-quantities";
import { manualScales, MEASUREMENT_CURSORS, type ScopePanel, type ScopeSwitch, scopeTraceName, setAutoY, setFFTAuto, setXYAuto } from "./scope-tiles";
import { updateSettings } from "./settings";

// =====================================================================================================================
// GIVEN VALUES                                                                                @anchor scope-menus.given
// =====================================================================================================================

/** The sheet's grid, which an undocked scope is placed on. */
const UNDOCK_GRID_PX = 16;
/** The gap between the circuit and an undocked scope, and the scope's size, in grid cells. */
const UNDOCK_GAP_CELLS = 3;
const UNDOCKED_SIZE_CELLS = { w: 24, h: 14 };

// =====================================================================================================================
// SCOPE MENUS                                                                                 @anchor scope-menus.menus
// =====================================================================================================================

/** What the scope menus need from the window around them. */
export interface ScopeMenusHost {
  /** The active tab's document, whose scopes the menus change. */
  active(): CircuitDocument;
  /** The active circuit was edited: refresh what shows it. */
  edited(): void;
  /** Fit the whole circuit in view. */
  fitView(): void;
  /** Bring a bottom tab to the front. */
  selectTab(name: "scopes"): void;
  /** The window's scope audio, and the trace and mode each scope last listened with. */
  audio: ScopeAudio;
  lastAudio: WeakMap<ScopeRuntime, { trace: ScopeTrace; mode: ScopeAudioMode }>;
  /** The trace a scope's sound plays (the one last chosen, else its first). */
  audioTrace(s: ScopeRuntime): ScopeTrace | undefined;
  /** Play a scope's trace in a sound mode. */
  listenTo(s: ScopeRuntime, t: ScopeTrace, mode: ScopeAudioMode): void;
}

export interface ScopeMenus {
  /** Switch a header tile on or off. */
  toggleTile(s: ScopeRuntime, tile: ScopeSwitch): void;
  /** Open what a header tile or the plot label opens. */
  scopePanel(s: ScopeRuntime, panel: ScopePanel, x: number, y: number, top?: number): void;
  /** Open a trace's menu, from its legend entry. */
  traceMenu(s: ScopeRuntime, t: ScopeTrace, x: number, y: number, top?: number): void;
  /** Open a scope's right-click menu. */
  scopeMenu(x: number, y: number, s: ScopeRuntime, sheet?: ScopeElm): void;
  /** The items of a scope's right-click menu (on the pane's tile or on the sheet). */
  scopeMenuEntries(s: ScopeRuntime, sheet?: ScopeElm): MenuEntry[];
}

/** The window's scope menus over the active tab's scopes. */
export function createScopeMenus(host: ScopeMenusHost): ScopeMenus {
  /** Edit the active circuit's scopes (an edit: it can be undone). */
  const scopeEdit = (change: () => void) => { host.active().edit(change); host.edited(); };
  /** A trace's name as the legend shows it ("V", or "V(R1)" when the scope shows several parts). */
  const traceLabel = (s: ScopeRuntime, t: ScopeTrace) => scopeTraceName(host.active().model, s, t);
  /** The edge a trigger switched off had, so switching it back on restores it (session only). */
  const lastEdge = new WeakMap<ScopeRuntime, number>();

  /** Put a docked scope on the sheet, right of the circuit (an edit: it can be undone). */
  function undockScope(s: ScopeRuntime): void {
    const m = host.active().model, els = m.circuit.elements;
    const g = UNDOCK_GRID_PX;
    const xs = els.flatMap((e) => [e.x, e.x2]), ys = els.flatMap((e) => [e.y, e.y2]);
    const x = xs.length ? Math.ceil((Math.max(...xs) + UNDOCK_GAP_CELLS * g) / g) * g : 0, y = ys.length ? Math.floor(Math.min(...ys) / g) * g : 0;
    let elm: ScopeElm | null = null;
    host.active().edit(() => (elm = m.undockScope(s, x, y, UNDOCKED_SIZE_CELLS.w * g, UNDOCKED_SIZE_CELLS.h * g)));
    if (elm) {
      // the whole circuit with its scope in view, the scope selected
      m.selection.clear();
      host.fitView();
      m.selection.add(elm);
    }
    host.edited();
  }

  function audioItems(s: ScopeRuntime): MenuEntry[] {
    const active = host.audio.listeningScope === s;
    const selected = host.audioTrace(s);
    const mode = (label: string, mode: ScopeAudioMode, title: string): MenuEntry => ({
      label, title, checked: active && host.audio.mode === mode,
      action: selected ? () => host.listenTo(s, selected, mode) : undefined,
    });
    return [
      { label: "Off", checked: !active, action: () => {
        if (host.audio.listeningScope === s) host.audio.stop();
      } },
      mode("Map value to pitch", "graph", "Higher values produce higher pitches. Uses the initial scope scale. Pausing silences audio."),
      mode("Play operating waveform", "signal", "Play the selected waveform at simulation speed. Slower simulation lowers pitch. DC is silent. Pausing silences playback."),
      ...(s.visibleTraces.length ? [{ separator: true, label: "" } as MenuEntry] : []),
      ...s.visibleTraces.map((trace): MenuEntry => ({
        label: `On ${traceLabel(s, trace)}`, checked: trace === selected,
        action: () => {
          if (host.audio.listeningScope === s) host.listenTo(s, trace, host.audio.mode);
          else host.lastAudio.set(s, { trace, mode: host.lastAudio.get(s)?.mode ?? "signal" });
        },
      })),
      ...(s.visibleTraces.length ? [{ separator: true, label: "" } as MenuEntry] : []),
      mode("Listen at real-time speed", "realtime", "Repeat a recent waveform segment at its original pitch, regardless of simulation speed. Audio starts after enough circuit time is recorded. Pausing silences playback."),
    ];
  }

  function setPlot(s: ScopeRuntime, type: "time" | "xy" | "fft"): void {
    if (type === "xy" && s.visibleTraces.length < 2) return;
    scopeEdit(preparePlot(s, type));
  }

  function toggleTile(s: ScopeRuntime, tile: ScopeSwitch): void {
    const tr = s.view.trigger;
    switch (tile) {
      case "auto":
        if (s.has(ScopeFlag.fft)) return setFFTAuto(s, !!(s.view.fftX || s.view.fftY));
        return s.isXY ? setXYAuto(s, !s.xyAuto) : setAutoY(s, !s.view.autoY);
      case "db": return scopeEdit(() => s.toggle(ScopeFlag.logSpectrum));
      case "trigger": return scopeEdit(() => {
        if (tr.edge) { lastEdge.set(s, tr.edge); tr.edge = 0; } else tr.edge = lastEdge.get(s) ?? 1;
      });
      case "audio": {
        if (host.audio.listeningScope === s) { host.audio.stop(); return; }
        const trace = host.audioTrace(s);
        if (trace) host.listenTo(s, trace, host.lastAudio.get(s)?.mode ?? "signal");
      }
    }
  }

  /**
   * Measurements by group, then where they're taken: whole cycles or not, and between cursors A
   * and B when both are placed (a click on the plot places them).
   */
  function measureItems(s: ScopeRuntime): MenuEntry[] {
    const items: MenuEntry[] = [];
    for (const group of ["Level", "Timing", "Power"] as const) {
      items.push(...(items.length ? [{ separator: true, label: "" } as MenuEntry] : []), { label: group, header: true });
      for (const def of MEASURES.filter((d) => d.group === group)) {
        const on = measureOn(s, def.key);
        items.push({ label: def.name, checked: on, action: () => scopeEdit(() => setMeasure(s, def.key, !on)) });
      }
    }
    const cycles = s.measures.has(WHOLE_CYCLES);
    items.push(
      { separator: true, label: "" },
      { label: "Over whole cycles", checked: cycles, title: "From the first to the last rising crossing in the window, so a part-cycle at either end doesn't bias averages and energy.",
        action: () => scopeEdit(() => { if (cycles) s.measures.delete(WHOLE_CYCLES); else s.measures.add(WHOLE_CYCLES); }) },
      { label: s.view.cursors.length === 2 ? "Between cursors A and B" : "Click the plot twice to measure between cursors", checked: s.view.cursors.length === 2 },
    );
    return items;
  }

  /** Trigger options: Off, the edge, its trace (when there's a choice) and its level. */
  function triggerItems(s: ScopeRuntime): MenuEntry[] {
    const tr = s.view.trigger;
    const edge = (label: string, e: number): MenuEntry => ({ label, checked: tr.edge === e, action: () => scopeEdit(() => { tr.edge = e; }) });
    const traceOf = s.traces[tr.trace];
    return [
      edge("Off", 0),
      edge("Rising edge", 1),
      edge("Falling edge", -1),
      ...(s.visibleTraces.length > 1 ? [{ separator: true, label: "" } as MenuEntry, ...s.visibleTraces.map((t): MenuEntry => {
        const k = s.traces.indexOf(t);
        return { label: `On ${traceLabel(s, t)}`, checked: traceOf === t || (!s.visibleTraces.includes(traceOf) && t === s.visibleTraces[0]), action: () => scopeEdit(() => { tr.trace = k; tr.level = null; }) };
      })] : []),
      { separator: true, label: "" },
      { label: "Level: midpoint", checked: tr.level === null, action: () => scopeEdit(() => { tr.level = null; }) },
      ...(tr.level !== null ? [{ label: `Level: ${si(tr.level, traceOf?.unit ?? "V", true, 4)}`, checked: true, title: "Set by dragging the marker on the axis." }] : []),
    ];
  }

  /** The vertical scale: Auto, then per unit a step in or out and centring on zero (manual). */
  function scaleItems(s: ScopeRuntime): MenuEntry[] {
    if (s.isXY && !s.has(ScopeFlag.fft)) return xyScaleItems(s);
    const names: Record<string, string> = { V: "Voltage", A: "Current", W: "Power", C: "Charge" };
    const units = [...new Set(s.visibleTraces.map((t) => t.unit))];
    const change = (u: string, edit: (sc: ScopeScale) => void) => () => {
      const sc = manualScales(s).get(u);
      if (sc) edit(sc);
    };
    return [
      { label: "Auto", checked: s.view.autoY, action: () => setAutoY(s, !s.view.autoY) },
      ...units.flatMap((u): MenuEntry[] => {
        const sc = s.view.autoY ? undefined : s.view.scales.get(u);
        return [
          { separator: true, label: "" },
          { label: `${names[u] ?? u}${sc ? `  ${si(sc.perDiv, u)}/div` : ""}`, header: true },
          { label: "Zoom in", action: change(u, (x) => { x.perDiv = stepScale(x.perDiv, -1); }) },
          { label: "Zoom out", action: change(u, (x) => { x.perDiv = stepScale(x.perDiv, 1); }) },
          { label: "Centre on zero", action: change(u, (x) => { x.center = 0; }) },
        ];
      }),
    ];
  }

  /** X-Y scale: Auto (fit and center the figure), or the origin in the middle, each axis zoomed. */
  function xyScaleItems(s: ScopeRuntime): MenuEntry[] {
    const [tx, ty] = s.visibleTraces;
    const zoom = (axis: "x" | "y", dir: number) => () => {
      if (s.xyAuto) setXYAuto(s, false);
      const sc = s.xyManual![axis];
      sc.perDiv = stepScale(sc.perDiv, dir);
    };
    const axis = (name: "X" | "Y", t: ScopeTrace | undefined): MenuEntry[] => {
      const sc = s.xyAuto ? undefined : s.xyManual?.[name === "X" ? "x" : "y"];
      return [
        { separator: true, label: "" },
        { label: `${name}${sc && t ? `  ${si(sc.perDiv, t.unit)}/div` : ""}`, header: true },
        { label: "Zoom in", action: zoom(name === "X" ? "x" : "y", -1) },
        { label: "Zoom out", action: zoom(name === "X" ? "x" : "y", 1) },
      ];
    };
    return [
      { label: "Auto", checked: s.xyAuto, title: "Fit and centre the figure gathered so far. Off: the origin in the middle.", action: () => setXYAuto(s, !s.xyAuto) },
      ...axis("X", tx),
      ...axis("Y", ty),
    ];
  }

  function plotItems(s: ScopeRuntime): MenuEntry[] {
    const fft = s.has(ScopeFlag.fft), xy = !fft && s.isXY;
    // V–I: a part's current against its voltage (the first part offering both)
    const viPart = [...new Set(s.traces.filter((t) => !(t instanceof MathTrace)).map((t) => t.elm))]
      .find((e) => quantitiesFor(e).some((q) => q.value === ScopeValue.voltage) && quantitiesFor(e).some((q) => q.value === ScopeValue.current));
    return [
      { label: "Time", checked: !fft && !xy, action: () => setPlot(s, "time") },
      { label: "X-Y", checked: xy, title: "One trace against another (choose them under X-Y axes). Requires two traces.", action: s.visibleTraces.length >= 2 ? () => setPlot(s, "xy") : undefined },
      { label: "V–I curve", title: "A part's current against its voltage, on X-Y.", action: viPart ? () => scopeEdit(() => {
        const m = host.active().model;
        for (const [flag, v] of [[ScopeFlag.showVoltage, ScopeValue.voltage], [ScopeFlag.showCurrent, ScopeValue.current]] as const) {
          if (!s.has(flag) || !s.traces.some((t) => t.elm === viPart && t.value === v)) {
            if (!s.has(flag)) s.toggle(flag);
            if (!s.traces.some((t) => t.elm === viPart && t.value === v)) m.addToScope(s, viPart, v);
          }
        }
        s.setXYTrace("x", s.traces.find((t) => t.elm === viPart && t.value === ScopeValue.voltage)!);
        s.setXYTrace("y", s.traces.find((t) => t.elm === viPart && t.value === ScopeValue.current)!);
        if (!s.isXY) s.clearXY();
        s.flags = (s.flags & ~ScopeFlag.fft) | ScopeFlag.plotXY;
      }) : undefined },
      { label: "FFT", checked: fft, action: () => setPlot(s, "fft") },
    ];
  }

  /** A spectrum's options: window, harmonics, logarithmic frequency. */
  function fftItems(s: ScopeRuntime): MenuEntry[] {
    const win = (label: string, w: "hann" | "flattop" | "rect", title: string): MenuEntry => ({ label, title, checked: s.fftWindow === w, action: () => scopeEdit(() => { s.fftWindow = w; }) });
    const option = (label: string, key: string, title?: string): MenuEntry => ({ label, title, checked: s.measures.has(key), action: () => scopeEdit(() => s.setOption(key, !s.measures.has(key))) });
    return [
      { label: "dB", checked: s.has(ScopeFlag.logSpectrum), action: () => toggleTile(s, "db") },
      option("Logarithmic frequency", "logfreq"),
      option("Harmonics and THD", "harmonics", "Mark harmonics 2–10 of the strongest peak; THD in the legend."),
      { separator: true, label: "" },
      { label: "Window", header: true },
      win("Hann", "hann", "Clean, narrow peaks."),
      win("Flat-top", "flattop", "Accurate amplitudes (wider peaks)."),
      win("Rectangular", "rect", "No window: exact for whole periods, leaky otherwise."),
    ];
  }

  /** X-Y's options: which trace on each axis, and the trail. */
  function xyItems(s: ScopeRuntime): MenuEntry[] {
    const axes = s.xyTraces;
    const pick = (axis: "x" | "y"): MenuEntry[] => s.visibleTraces.map((t) => ({
      label: traceLabel(s, t), checked: axes?.[axis === "x" ? 0 : 1] === t,
      action: () => scopeEdit(() => s.setXYTrace(axis, t)),
    }));
    return [
      { label: "X axis", items: pick("x") },
      { label: "Y axis", items: pick("y") },
      { label: "Long trail", checked: s.measures.has("xylong"), title: "Keep the last 65 536 points instead of 4096.", action: () => scopeEdit(() => s.setOption("xylong", !s.measures.has("xylong"))) },
    ];
  }

  /** What the header opens: tile options stay open while settings change; the plot type closes. */
  function scopePanel(s: ScopeRuntime, panel: ScopePanel, x: number, y: number, top?: number): void {
    if (panel === "plot") return showContextMenu(x, y, plotItems(s), top);
    const build = { measure: measureItems, trigger: triggerItems, audio: audioItems, scale: scaleItems }[panel];
    showContextMenu(x, y, () => build(s), top);
  }

  /** A trace's menu, from its legend entry. */
  function traceMenu(s: ScopeRuntime, t: ScopeTrace, x: number, y: number, top?: number): void {
    showContextMenu(x, y, () => {
      const timePlot = !s.has(ScopeFlag.fft) && !s.isXY;
      const tr = s.view.trigger;
      const playing = host.audio.listeningScope === s && host.audio.listeningTrace === t;
      const others = s.traces.filter((o) => o !== t && !(o instanceof MathTrace));
      const math = (op: MathOp, b: ScopeTrace | null) => scopeEdit(() => host.active().model.addMathTrace(s, op, t, b));
      const withOther = (label: string, op: MathOp, sign: string): MenuEntry => ({
        label, items: others.map((o) => ({ label: `${sign} ${traceLabel(s, o)}`, action: () => math(op, o) })),
      });
      return [
        { label: t instanceof MathTrace ? traceLabel(s, t) : `${host.active().model.designator(t.elm) ?? host.active().model.kindName(t.elm)}  ${traceLabel(s, t)}`, header: true },
        ...(timePlot ? [{ label: "Trigger on this trace", checked: tr.edge !== 0 && s.traces[tr.trace] === t,
          action: () => scopeEdit(() => {
            if (tr.edge !== 0 && s.traces[tr.trace] === t) tr.edge = 0;
            else { tr.trace = s.traces.indexOf(t); tr.level = null; tr.edge ||= 1; }
          }) }] : []),
        { label: "Listen to this trace", checked: playing, action: () => {
          if (playing) host.audio.stop();
          else host.listenTo(s, t, host.lastAudio.get(s)?.mode ?? "signal");
        } },
        { separator: true, label: "" },
        // trace math with the scope's other traces (A − B: a differential probe between two voltages)
        ...(t instanceof MathTrace ? [{ label: "Remove trace", action: () => scopeEdit(() => host.active().model.removeTrace(s, t)) }] : [
          ...(others.length ? [withOther("Subtract", "sub", "−"), withOther("Add", "add", "+"), withOther("Multiply by", "mul", "×"), withOther("Divide by", "div", "÷")] : []),
          { label: "Integrate", action: () => math("int", null) },
          { label: "Differentiate", action: () => math("der", null) },
        ]),
      ];
    }, top);
  }

  /** The right-click menu: every setting, in the header's order (see the file's opening comment). */
  function scopeMenu(x: number, y: number, s: ScopeRuntime, sheet?: ScopeElm): void {
    showContextMenu(x, y, scopeMenuEntries(s, sheet));
  }

  /** The items of the scope's right-click menu (on the pane's tile or on the sheet). */
  function scopeMenuEntries(s: ScopeRuntime, sheet?: ScopeElm): MenuEntry[] {
    const m = host.active().model;
    const has = (f: number) => s.has(f);
    const fft = has(ScopeFlag.fft), xy = !fft && s.isXY, timePlot = !fft && !xy;
    const value = (label: string, v: number): MenuEntry => ({
      label,
      checked: v === ScopeValue.voltage ? has(ScopeFlag.showVoltage) && s.traces.some((tr) => tr.value === v)
        : v === ScopeValue.current ? has(ScopeFlag.showCurrent) && s.traces.some((tr) => tr.value === v) : s.traces.some((tr) => !(tr instanceof MathTrace) && tr.value === v),
      action: () => scopeEdit(() => m.toggleScopeValue(s, v)),
    });
    // what the scope's parts offer: voltage, current and power, and each part's own (Vgs, Ic, R…)
    const quantities = new Map<number, string>();
    for (const e of new Set(s.traces.filter((t) => !(t instanceof MathTrace)).map((t) => t.elm))) {
      for (const q of quantitiesFor(e)) if (!quantities.has(q.value)) quantities.set(q.value, q.name);
    }
    const sep: MenuEntry = { separator: true, label: "" };
    return [
      { label: sheet ? "Scope on schematic" : "Scope", header: true },
      ...[...quantities].map(([v, name]) => value(name, v)),
      sep,
      ...plotItems(s),
      sep,
      ...(s.visibleTraces.length ? [{ label: "Sound", items: audioItems(s) }] : []),
      ...(timePlot ? [{ label: "Trigger", items: triggerItems(s) }] : []),
      ...(fft ? [{ label: "Spectrum", items: fftItems(s) }] : []),
      ...(xy ? [{ label: "X-Y axes", items: xyItems(s) }] : []),
      ...(xy ? [{ label: "Scale", items: scaleItems(s) }] : []),
      ...(timePlot ? [{ label: "Scale", items: scaleItems(s) }, { label: "Measurements", items: measureItems(s) }] : []),
      sep,
      ...(timePlot ? [
        { label: "Faster time scale", action: () => s.setSpeed(s.speed / 2, m.sim.t) },
        { label: "Slower time scale", action: () => s.setSpeed(s.speed * 2, m.sim.t) },
        { label: "Return to live", action: s.view.live ? undefined : () => s.goLive() },
      ] : []),
      { label: "Zoom back", action: s.canNavBack ? () => s.navBack() : undefined },
      { label: "Fit", key: "Space", title: "Live at its own time per division, every axis automatic. Double-click does the same.", action: () => s.resetView(m.sim.t) },
      ...(MEASUREMENT_CURSORS ? [{ label: "Clear cursors", action: s.view.cursors.length ? () => (s.view.cursors = []) : undefined }] : []),
      { label: "Clear recording", action: () => s.reset() },
      sep,
      ...(sheet
        ? [
          { label: "Dock in scope panel", action: () => {
            scopeEdit(() => m.dockScope(sheet));
            updateSettings({ showBottomPanel: true });
            host.selectTab("scopes");
          } },
          { label: "Delete", action: () => scopeEdit(() => m.removeScope(s.id)) },
        ] as MenuEntry[]
        : [
          { label: "Stack with previous", action: s.position > 0 ? () => { host.active().edit(() => m.stackScope(s)); host.edited(); } : undefined },
          { label: "Move to own column", action: m.isStacked(s) ? () => { host.active().edit(() => m.unstackScope(s)); host.edited(); } : undefined },
          ...(SHEET_SCOPES.on ? [{ label: "Undock onto schematic", action: s.sweep ? undefined : () => undockScope(s) }] : []),
          { label: "Remove scope", action: () => { host.active().edit(() => m.removeScope(s.id)); host.edited(); } },
        ] as MenuEntry[]),
    ];
  }

  return { toggleTile, scopePanel, traceMenu, scopeMenu, scopeMenuEntries };
}
