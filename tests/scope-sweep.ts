// A sweep's result as the shell's graph (OPEN-153): navigated ranges kept with the scope and undone one by one, runs from
// faint to strong, and what was not found in the legend.
import "./browser-stubs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SimulationModel } from "../source/app/model";
import { scopeGraph, scopeTiles, type ScopeHost } from "../source/app/scope-tiles";

test("a parameter sweep's runs, ranges and notes", () => {
  const model = new SimulationModel(readFileSync("tests/accuracy/rc.txt", "utf8"));
  const scope = model.paramSweep(model.circuit.elements.find((e) => model.designator(e) === "R1")!, [1000, 2000, 4700], String, () => {}, 0.001, [model.traceFor("V(C1)")!]);
  assert.ok(typeof scope === "object");
  const tile = scopeTiles({ model: () => model } as ScopeHost)[0];
  const fitted = tile.data(600)!;
  assert.deepEqual(fitted.traces.map((t) => Math.round(t.opacity! * 100)), [30, 65, 100]);
  assert.equal(fitted.legendNotes, undefined);
  tile.begin!(false);
  tile.navigate!({ how: "pan", x: { lo: 0.0002, hi: 0.0006 } });
  tile.begin!(false);
  tile.navigate!({ how: "zoom", y: new Map([["V", { lo: -1, hi: 1 }]]) });
  assert.deepEqual(tile.data(600)!.ranges!.get("V"), { lo: -1, hi: 1 });
  scope.navBack();
  assert.deepEqual(tile.data(600)!.ranges!.get("V"), fitted.ranges!.get("V"));
  assert.equal(tile.data(600)!.x.lo, 0.0002);
  tile.reset!();
  assert.equal(tile.data(600)!.x.lo, fitted.x.lo);
  // a run that stopped and one point not found
  scope.sweep!.failed = [2000];
  scope.sweep!.series[1].fill(NaN, 500);
  assert.deepEqual(scopeGraph(scope, model, 600)!.legendNotes, ["2000 stopped early"]);
  delete scope.sweep!.runs;
  scope.sweep!.series.length = 1;
  assert.equal(scopeGraph(scope, model, 600)!.legendNotes!.length, 1);
});

test("a time range typed while paused is applied, a zoom stays by the recording", () => {
  const model = new SimulationModel(readFileSync("tests/accuracy/rc.txt", "utf8"));
  model.addPlotScope([model.traceFor("V(C1)")!], "time");
  const tile = scopeTiles({ model: () => model, listeningTrace: () => null } as unknown as ScopeHost).at(-1)!;
  const span = () => { const { lo, hi } = tile.data(600)!.x; return hi - lo; };
  const before = span();
  tile.navigate!({ how: "pan", x: { lo: 0, hi: before * 2 } });
  assert.ok(Math.abs(span() - before * 2) < 1e-12);
  tile.navigate!({ how: "zoom", x: { lo: 0, hi: before * 20 } });
  assert.ok(Math.abs(span() - before * 2) < 1e-12);
});
