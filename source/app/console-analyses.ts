// The Terminal's analyses: the DC, AC and parameter sweeps (each plotted in a new scope), the power report, the model
// library's commands and the bench and Monte Carlo tools (run in a worker). The consoleCommand dispatch in main.ts calls
// them by name, after the frame has checked the syntax.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { type CircuitElm, CurrentElm } from "../engine";
import { desktop } from "./bridge";
import { namedProperty, prepareProperty } from "./console-edit";
import { numberedTable } from "./console-format";
import type { CircuitDocument } from "./document";
import { readValue, si } from "./format";
import { findModels } from "./model-catalog";
import { modelLibrary } from "./model-library";
import { storesEnergy } from "./power";
import { settings } from "./settings";
import type { ConsoleResult } from "./terminal";

// =====================================================================================================================
// GIVEN VALUES                                                                            @anchor console-analyses.given
// =====================================================================================================================

/** An AC sweep's points per decade when the command names none. */
const AC_POINTS_PER_DECADE = 20;
/** The most runs a stepsweep range (start:stop:step) may give. */
const MAX_STEP_RUNS = 100;
/** A power share worth listing, as a fraction of the input power. */
const WORTH_SHARE = 1e-4;
/** How long a bench or Monte Carlo run may take before it is stopped. */
const TOOL_LIMIT_MS = 120000;

// =====================================================================================================================
// CONSOLE ANALYSES                                                                     @anchor console-analyses.analyses
// =====================================================================================================================

/** What the console's analyses need from the window around them. */
export interface ConsoleAnalysesHost {
  /** The active tab's document, the one analysed. */
  active(): CircuitDocument;
  /** The active circuit was edited: refresh what shows it, the Inspector included. */
  edited(): void;
  /** Bring a bottom tab to the front. */
  selectTab(name: "scopes"): void;
}

export interface ConsoleAnalyses {
  /** `dcsweep`: a DC sweep of a source, plotted in a new scope. */
  dcSweepCommand(args: string[]): ConsoleResult;
  /** `ac`: a Bode plot of a source's response, in a new scope. */
  acSweepCommand(args: string[]): ConsoleResult;
  /** `stepsweep`: a run per value of a part's property, overlaid in a new scope. */
  stepSweepCommand(args: string[]): ConsoleResult;
  /** `power`: the power report, its reset, and a part's load mark. */
  powerCommand(args: string[]): ConsoleResult;
  /** `models`: list, check against ngspice or import models. */
  consoleModels(args: string[], signal?: AbortSignal): Promise<ConsoleResult>;
  /** `bench` and `montecarlo`: the tool's runs over the active circuit, in a worker. */
  consoleTool(tool: string, count: number, signal?: AbortSignal): Promise<ConsoleResult>;
}

/** The Terminal's sweeps, power report, model commands and tools over the active tab's circuit. */
export function createConsoleAnalyses(host: ConsoleAnalysesHost): ConsoleAnalyses {
  /** `dcsweep <source> <start> <stop> <step> <quantity>…`: a DC sweep, plotted in a new scope. */
  function dcSweepCommand(args: string[]): ConsoleResult {
    const d = host.active(), m = d.model;
    const [name, ...rest] = args;
    const source = m.circuit.elements.find((e) => m.designator(e)?.toLowerCase() === name?.toLowerCase());
    if (!source) return { lines: [`${name ?? ""}: no such part`] };
    const nums = rest.slice(0, 3).map((x) => readValue(x, source instanceof CurrentElm ? "A" : "V"));
    if (nums.length < 3 || nums.some((x) => !Number.isFinite(x))) return { lines: ["Give the start, stop and step, e.g. dcsweep V1 0 10 0.1 V(R1)"] };
    const quantities = rest.slice(3);
    if (!quantities.length) return { lines: ["Name what to plot, e.g. V(R1) Ic(Q1)"] };
    const traces = [];
    for (const q of quantities) {
      try { traces.push(m.traceFor(q)); } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
    }
    const r = m.dcSweep(source, nums[0], nums[1], nums[2], traces);
    if (typeof r === "string") return { lines: [`DC sweep: ${r}.`] };
    host.selectTab("scopes");
    const sw = r.sweep!;
    return { lines: [`DC sweep of ${sw.label}: ${sw.x.length} points in scope ${m.scopes.indexOf(r) + 1}${sw.failed.length ? `, ${sw.failed.length} without an operating point` : ""}.`] };
  }

  /** `ac <source> <fstart> <fstop> [points per decade] <quantity>…`: a Bode plot in a new scope. */
  function acSweepCommand(args: string[]): ConsoleResult {
    const d = host.active(), m = d.model;
    const [name, ...rest] = args;
    const source = m.circuit.elements.find((e) => m.designator(e)?.toLowerCase() === name?.toLowerCase());
    if (!source) return { lines: [`${name ?? ""}: no such part`] };
    const [fStart, fStop] = rest.slice(0, 2).map((x) => readValue(x, "Hz"));
    if (!(fStart > 0) || !(fStop > fStart)) return { lines: ["Give the start and stop frequencies, e.g. ac V1 10 1Meg V(R2)"] };
    // points per decade: a plain number before the quantities (AC_POINTS_PER_DECADE when none)
    const perDecade = /^\d+$/.test(rest[2] ?? "") ? Number(rest[2]) : AC_POINTS_PER_DECADE;
    const quantities = rest.slice(/^\d+$/.test(rest[2] ?? "") ? 3 : 2);
    if (!quantities.length) return { lines: ["Name what to plot, e.g. V(R2)"] };
    const traces = [];
    for (const q of quantities) {
      try { traces.push(m.traceFor(q)); } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
    }
    const r = m.acSweep(source, fStart, fStop, perDecade, traces);
    if (typeof r === "string") return { lines: [`AC sweep: ${r}.`] };
    host.selectTab("scopes");
    const sw = r.sweep!;
    return { lines: [`${sw.title}: ${sw.x.length} points from ${si(fStart, "Hz", true)} to ${si(sw.x[sw.x.length - 1], "Hz", true)} in scope ${m.scopes.indexOf(r) + 1}.`] };
  }

  /**
   * `stepsweep <part> [property] <values> for <time> <quantity>…`: a run per value (a list a,b,c or
   * start:stop:step), each from the start, the quantities overlaid in a new scope.
   */
  function stepSweepCommand(args: string[]): ConsoleResult {
    const d = host.active(), m = d.model;
    const usage = "e.g. stepsweep R1 1k,4.7k,10k for 2ms V(C1)  or  stepsweep C1 capacitance 1u:10u:3u for 5ms V(C1)";
    const forAt = args.indexOf("for");
    if (forAt < 2 || !args[forAt + 1]) return { lines: [`Give the values and the time, ${usage}`] };
    const part = m.circuit.elements.find((e) => m.designator(e)?.toLowerCase() === args[0].toLowerCase());
    if (!part) return { lines: [`${args[0]}: no such part`] };
    const words = args.slice(1, forAt - 1), spec = args[forAt - 1];
    let values: number[];
    // the values are read in the property's own unit
    let unit: string;
    try { unit = namedProperty(part, words).unit ?? ""; } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
    const range = spec.split(":");
    if (range.length === 3) {
      const [a, b, s] = range.map((x) => readValue(x, unit));
      const n = Math.round((b - a) / s);
      values = n >= 0 && n < MAX_STEP_RUNS ? Array.from({ length: n + 1 }, (_, i) => a + i * s) : [];
    } else values = spec.split(",").map((x) => readValue(x, unit));
    if (!values.length || values.some((v) => !Number.isFinite(v))) return { lines: [`${spec}: not a list (a,b,c) or range (start:stop:step) of values`] };
    const seconds = readValue(args[forAt + 1], "s");
    if (!(seconds > 0)) return { lines: [`${args[forAt + 1]}: not a time`] };
    // the property and every value checked on the part itself (nothing is changed on it)
    try { for (const v of values) prepareProperty(part, [...words, String(v)]); } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
    const traces = [];
    for (const q of args.slice(forAt + 2)) {
      try { traces.push(m.traceFor(q)); } catch (error) { return { lines: [error instanceof Error ? error.message : String(error)] }; }
    }
    if (!traces.length) return { lines: [`Name what to plot, ${usage}`] };
    const r = m.paramSweep(part, values, (v) => si(v, ""), (copy, v) => prepareProperty(copy, [...words, String(v)])(), seconds, traces);
    if (typeof r === "string") return { lines: [`Parameter sweep: ${r}.`] };
    host.selectTab("scopes");
    return { lines: [`${r.sweep!.title}: ${values.length} runs of ${si(seconds, "s", true)} in scope ${m.scopes.indexOf(r) + 1}${r.sweep!.failed.length ? `, ${r.sweep!.failed.length} stopped` : ""}.`] };
  }

  /** `power`: the report; `power reset`; `power load <part> [on|off]`. */
  function powerCommand(args: string[]): ConsoleResult {
    const d = host.active(), m = d.model;
    if (args[0] === "reset") { m.power.reset(); return { lines: ["Power averages restarted."] }; }
    if (args[0] === "load") {
      const elm = m.circuit.elements.find((e) => m.designator(e)?.toLowerCase() === args[1]?.toLowerCase());
      if (!elm) return { lines: [`${args[1]}: no such part`] };
      const name = m.designator(elm);
      if (args[2]) { d.edit(() => (elm.powerLoad = args[2].toLowerCase() === "on")); host.edited(); }
      return { lines: [`${name} ${elm.powerLoad ? "is" : "isn't"} a load.`] };
    }
    const r = m.power.report();
    if (!r) return { lines: ["Run the simulation first."] };
    const name = (e: CircuitElm) => m.designator(e) ?? m.kindName(e);
    const w = (p: number) => si(p, "W", true);
    const lines: string[] = [r.marker
      ? `Averages over ${r.cycles} cycle${r.cycles === 1 ? "" : "s"} of ${name(r.marker)} (${si(r.seconds, "s", true)}, ${si(r.cycles / r.seconds, "Hz", true)}).`
      : `Averages over the run so far (${si(r.seconds, "s", true)}; no repeating switch or rectifier found).`];
    lines.push(`Input ${w(r.input)}${r.sources.length ? `: ${r.sources.map((x) => `${name(x.elm)} ${w(x.power)}`).join(", ")}` : ""}.`);
    const loads = r.parts.filter((x) => x.elm.powerLoad);
    lines.push(r.output === null
      ? "Output: no parts marked as loads (power load <part> on)."
      : `Output ${w(r.output)}: ${loads.map((x) => `${name(x.elm)} ${w(x.power)}`).join(", ")}. Efficiency ${r.input > 0 ? `${((100 * r.output) / r.input).toFixed(1)}%` : "–"}.`);
    // stored: what capacitors and inductors gained (not losses; about 0 once the circuit settles)
    const worth = (p: number) => Math.abs(p) > WORTH_SHARE * Math.max(Math.abs(r.input), 1e-12);
    const stored = r.parts.filter((x) => !x.elm.powerLoad && storesEnergy(x.elm)).reduce((s, x) => s + x.power, 0);
    if (worth(stored)) lines.push(`Stored ${w(stored)} (capacitors and inductors, not yet settled).`);
    // the losses: everything else taking a share worth listing
    const losses = r.parts.filter((x) => !x.elm.powerLoad && !storesEnergy(x.elm) && worth(x.power));
    const total = losses.reduce((s, x) => s + x.power, 0);
    const rows = losses.map((x) => [name(x.elm), m.kindName(x.elm), w(x.power),
      x.switching !== undefined ? `conduction ${w(x.power - x.switching)}, switching ${w(x.switching)}` : ""]);
    return { lines: [...lines, `Losses ${w(total)}:`], tables: rows.length ? [{ headers: [], rows }] : [] };
  }

  /** `models [terms]`, `models check <model>`, `models import [link]`: the model library from the Terminal. */
  async function consoleModels(args: string[], signal?: AbortSignal): Promise<ConsoleResult> {
    await modelLibrary.load();
    if (args[0] === "check") {
      const entry = modelLibrary.find(args.slice(1).join(" "));
      if (!entry) throw new Error("models check: no such model");
      if (!desktop) return { lines: ["Model comparison requires ngspice in the desktop app. No check was run."] };
      const cancel = () => desktop?.cancelChecks();
      signal?.addEventListener("abort", cancel, { once: true });
      let result;
      try { result = await desktop.models.check(JSON.stringify([entry])); }
      finally { signal?.removeEventListener("abort", cancel); }
      if (signal?.aborted) throw new Error("Cancelled.");
      if ("error" in result) throw new Error(result.error);
      return { tables: [numberedTable(["Model", "Difference", "Note"], result.results.map((r) => [r.name,
        r.error === null ? "—" : `${Number(r.error.toPrecision(4))}%`, r.error === null ? `not checked: ${r.note}` : "from ngspice"]), true)] };
    }
    if (args[0] === "import") {
      const link = args.slice(1).join(" ");
      let files: { text: string; path: string }[];
      if (link) {
        if (!/^https?:\/\//i.test(link)) throw new Error("models import: use a web link, or omit it to choose local files");
        if (desktop) {
          const result = await desktop.models.download(link);
          if ("error" in result) throw new Error(result.error);
          files = [{ path: result.name, text: result.text }];
        } else {
          const response = await fetch(link, { signal });
          if (!response.ok) throw new Error(`Download failed (${response.status})`);
          files = [{ path: link, text: await response.text() }];
        }
      } else if (desktop) files = await desktop.models.openFiles();
      else files = await new Promise<{ path: string; text: string }[]>((resolve) => {
        const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, accept: ".lib,.mod,.cir,.txt,.spice" });
        input.oncancel = () => resolve([]);
        input.onchange = async () => resolve(await Promise.all(Array.from(input.files ?? []).map(async (f) => ({ path: f.name, text: await f.text() }))));
        input.click();
      });
      if (signal?.aborted) throw new Error("Cancelled.");
      const results = files.map((f) => findModels(f.text, f.path));
      const models = results.flatMap((r) => r.models);
      if (!models.length) return { lines: [files.length ? "No supported models found." : "Import cancelled."] };
      const collisions = models.filter((m) => modelLibrary.find(m.name));
      if (collisions.length) throw new Error(`Import would replace existing models (${collisions.map((m) => m.name).join(", ")}). Use the Model library dialog to review replacements.`);
      await modelLibrary.add(models);
      return { lines: [`Imported ${models.length} models.`, ...results.flatMap((r) => r.skipped.map((s) => `Skipped: ${s}`))],
        tables: [numberedTable(["Model", "Kind"], models.map((m) => [m.name, m.kind]))] };
    }
    const terms = args.map((s) => s.toLowerCase());
    const list = modelLibrary.all.filter((m) => terms.every((term) => `${m.kind} ${m.name} ${m.description ?? ""}`.toLowerCase().includes(term)));
    return list.length ? { tables: [numberedTable(["Model", "Kind", "Description"], list.map((m) => [m.name, m.kind, m.description ?? ""]))] }
      : { lines: ["No matching models."] };
  }

  /** A bench or Monte Carlo run of the active circuit in a worker, stopped after TOOL_LIMIT_MS or when cancelled. */
  function consoleTool(tool: string, count: number, signal?: AbortSignal): Promise<ConsoleResult> {
    const text = host.active().model.serialize("xml").text;
    return new Promise((resolve, reject) => {
      const worker = new Worker("console-tools-worker.js");
      const finish = (error?: string, result: ConsoleResult = {}) => { clearTimeout(timeout); signal?.removeEventListener("abort", cancel); worker.terminate(); error ? reject(new Error(error)) : resolve(result); };
      const cancel = () => finish("Cancelled.");
      const timeout = setTimeout(() => finish(`Tool stopped after the ${TOOL_LIMIT_MS / 1000}-second limit; try fewer runs/steps.`), TOOL_LIMIT_MS);
      signal?.addEventListener("abort", cancel, { once: true });
      worker.onmessage = (e) => finish(e.data.error, { lines: e.data.lines, tables: e.data.tables });
      worker.onerror = (e) => finish(e.message || "Tool failed.");
      worker.postMessage({ text, tool, count, solver: settings.solver, relTol: settings.relTol });
    });
  }

  return { dcSweepCommand, acSweepCommand, stepSweepCommand, powerCommand, consoleModels, consoleTool };
}
