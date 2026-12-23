// Recommended settings from a background analysis: a worker runs the circuit. With background analysis on,
// a circuit that has sat unedited for a moment is analysed on its own; with it off, the button or menu
// action analyses on demand (still in the background).
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { Analyzer } from "./analyzer";
import { askToApply } from "./dialogs";
import type { CircuitDocument } from "./document";
import { si } from "./format";
import { timesRealTime } from "./inspector";
import type { RecommendState } from "./inspector";
import type { MessageKind } from "./messages";
import { MAX_SPEED_RATIO, MIN_SPEED_RATIO, type SimulationModel } from "./model";
import type { AnalysisInput, Recommendation } from "./recommend";
import { settings, updateSettings } from "./settings";

// =====================================================================================================================
// GIVEN VALUES                                                                        @anchor background-analysis.given
// =====================================================================================================================

/** How long the active circuit sits unedited before it is analysed on its own. */
const IDLE_BEFORE_ANALYSIS_MS = 1500;
/** How often the recommendation button's state is brought up to date. */
const REFRESH_INTERVAL_MS = 250;
/** How often a recommendation waiting on a running analysis looks again. */
const WAIT_POLL_MS = 100;
/** The narrowest plot a scope's recommended scale is worked out for, and the room a plot's axis takes. */
const MIN_PLOT_WIDTH_PX = 100;
const PLOT_MARGIN_PX = 64;

// =====================================================================================================================
// METHOD                                                                             @anchor background-analysis.method
// =====================================================================================================================

/** What an analysis depends on: the circuit's version and its tolerance settings. */
export function analysisKey(d: CircuitDocument): string {
  const t = d.model.tolerance;
  return `${d.revision}|${t.enabled ? t.seed : "ideal"}|${settings.solver}:${settings.relTol}`;
}

/** The worker's input for a circuit: its text, part names, tolerances and the solver's settings. */
export function analysisInput(m: SimulationModel): AnalysisInput {
  const t = m.tolerance;
  return {
    text: m.serialize(m.circuit.format === "nfg" ? "xml" : m.circuit.format).text,
    names: m.circuit.elements.map((e, i) => m.designator(e) ?? `#${i}`),
    tolerance: t.enabled ? { seed: t.seed, perElement: m.circuit.elements.map((e) => (e.tolerance ? { ...e.tolerance } : null)) } : null,
    timeStep: m.sim.maxTimeStep,
    sourceFrequency: m.fastestSource()?.frequency ?? 0,
    accurate: settings.solver === "nodeforge",
    relTol: settings.relTol,
    minSpeed: MIN_SPEED_RATIO,
    maxSpeed: MAX_SPEED_RATIO,
  };
}

/** The width of one scope's plot, for scopes side by side in a pane this wide. */
const plotWidthPx = (paneWidthPx: number, scopes: number) => Math.max(MIN_PLOT_WIDTH_PX, paneWidthPx / Math.max(1, scopes) - PLOT_MARGIN_PX);

/** The scopes' sample interval for the recommended span: scopes sample on whole timesteps, so the scale they will really get. */
const scopeSampleFor = (rec: Recommendation, plotWidth: number, scopes: number) =>
  rec.scopeSpan !== null && scopes ? Math.max(1, Math.round(rec.scopeSpan / plotWidth / rec.timeStep)) * rec.timeStep : null;

// =====================================================================================================================
// RUNNING ANALYSES                                                                  @anchor background-analysis.running
// =====================================================================================================================

/** What the analysis needs from the window around it. */
export interface BackgroundAnalysisHost {
  /** The open documents; with none open nothing is analysed. */
  documents(): readonly CircuitDocument[];
  /** The active tab's document. */
  active(): CircuitDocument;
  /** The width of the scopes pane's canvas. */
  scopesWidthPx(): number;
  /** The recommendation button's state. */
  setRecommendState(state: RecommendState): void;
  /** Settings were applied to a model: show them in the inspector. */
  applied(d: CircuitDocument): void;
  note(message: string, kind?: MessageKind, d?: CircuitDocument): void;
}

export interface BackgroundAnalysis {
  /** Start or cancel background analysis and reflect its state on the recommendation button. */
  refresh(): void;
  /** Switch background analysis on or off. */
  setEnabled(enabled: boolean): void;
  /** Show the recommended settings for the active tab (analysing first if needed) and offer to apply them. */
  recommend(): Promise<void>;
  /** Apply a recommendation to a tab's circuit. */
  apply(d: CircuitDocument, rec: Recommendation): void;
}

/** The window's background analysis: it refreshes itself on a timer from the moment it is made. */
export function createBackgroundAnalysis(host: BackgroundAnalysisHost): BackgroundAnalysis {
  const analyzer = new Analyzer();
  /** Latest result per tab, for the version of the circuit it was worked out for. */
  const analyses = new WeakMap<CircuitDocument, { key: string; result?: Recommendation; error?: string }>();
  /** The analysis being run: which tab and version. */
  let analysisJob: { doc: CircuitDocument; key: string; automatic: boolean } | null = null;
  /** When the active tab's circuit last changed (for "left unedited for a moment"). */
  let lastSeen: { doc: CircuitDocument; key: string; at: number } | null = null;

  /** Analyse a tab's circuit in the background and remember the result. */
  async function analyse(d: CircuitDocument, automatic = false): Promise<void> {
    const key = analysisKey(d);
    analysisJob = { doc: d, key, automatic };
    try {
      analyses.set(d, { key, result: await analyzer.run(analysisInput(d.model)) });
    } catch (err) {
      if ((err as Error).message === "cancelled") return;
      analyses.set(d, { key, error: (err as Error).message });
    } finally {
      if (analysisJob?.doc === d && analysisJob.key === key) analysisJob = null;
    }
    refresh();
  }

  function refresh(): void {
    if (!host.documents().length) return;
    const d = host.active(), key = analysisKey(d), now = performance.now();
    if (!lastSeen || lastSeen.doc !== d || lastSeen.key !== key) lastSeen = { doc: d, key, at: now };
    // an analysis of a version that's gone (or another tab) is no use any more
    if (analysisJob && (analysisJob.doc !== d || analysisJob.key !== key || (!settings.backgroundAnalysis && analysisJob.automatic))) {
      analyzer.cancel();
      analysisJob = null;
    }
    const empty = !d.model.circuit.simulatedElements.length;
    const ready = analyses.get(d)?.key === key;
    if (settings.backgroundAnalysis && !empty && !ready && !analysisJob && now - lastSeen.at >= IDLE_BEFORE_ANALYSIS_MS) void analyse(d, true);
    host.setRecommendState(
      empty ? "empty" : analysisJob ? "analyzing" : ready || !settings.backgroundAnalysis ? "ready" : "waiting",
    );
  }
  setInterval(refresh, REFRESH_INTERVAL_MS);

  function setEnabled(enabled: boolean): void {
    updateSettings({ backgroundAnalysis: enabled });
    refresh();
  }

  async function recommend(): Promise<void> {
    const d = host.active(), m = d.model;
    if (!m.circuit.simulatedElements.length) return host.note("Add components to run the simulation.");
    const key = analysisKey(d);
    if (analyses.get(d)?.key !== key) {
      if (!analysisJob) void analyse(d);
      refresh();
      while (analysisJob) await new Promise((r) => setTimeout(r, WAIT_POLL_MS));
    }
    const a = analyses.get(d);
    if (d !== host.active() || a?.key !== analysisKey(d)) return;
    if (!a.result) return host.note(`Analysis failed: ${a.error}`, "error", d);
    const rec = a.result;
    const plotWidth = plotWidthPx(host.scopesWidthPx(), m.scopes.length);
    const scopeSample = scopeSampleFor(rec, plotWidth, m.scopes.length);
    const pct = (x: number) => `${+(x * 100).toPrecision(2)}%`;
    const changes: [string, string, string][] = [
      [settings.solver === "nodeforge" ? "Maximum time step" : "Time step", si(m.sim.maxTimeStep, "s", true), si(rec.timeStep, "s", true)],
      ["Speed", timesRealTime(m.speedRatio), timesRealTime(rec.speedRatio)],
    ];
    if (rec.relTol !== null) changes.push(["Relative tolerance (app setting)", pct(settings.relTol), pct(rec.relTol)]);
    if (scopeSample !== null) {
      const perDiv = (sample: number) => `${si((sample * plotWidth) / 10, "s", true)}/div`;
      changes.push(["Scopes", perDiv(m.scopes[0].speed * m.sim.maxTimeStep), perDiv(scopeSample)]);
    }
    if (!(await askToApply("Recommended settings", rec.findings, changes)) || d !== host.active()) return;
    apply(d, rec);
  }

  function apply(d: CircuitDocument, rec: Recommendation): void {
    const m = d.model;
    const scopeSample = scopeSampleFor(rec, plotWidthPx(host.scopesWidthPx(), m.scopes.length), m.scopes.length);
    if (rec.relTol !== null && rec.relTol !== settings.relTol) updateSettings({ relTol: rec.relTol });
    d.edit(() => {
      m.setTimeStep(rec.timeStep);
      m.speedRatio = rec.speedRatio;
      if (scopeSample !== null) for (const s of m.allScopes) s.setSpeed(scopeSample / rec.timeStep, m.sim.t);
    });
    host.applied(d);
    refresh();
  }

  return { refresh, setEnabled, recommend, apply };
}
