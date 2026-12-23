// Scopes on the schematic (OPEN-186): placed, docked, saved, undone, copied and removed with the circuit; their view kept;
// the tile is the Scopes pane's own; and where a scope's pane lies over its box. The app has them off (SHEET_SCOPES), so
// they are turned on here, but for the tests of them off.
import "./browser-stubs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ScopeElm } from "../source/engine";
import { CircuitDocument, copySelection, pasteText } from "../source/app/document";
import { SimulationModel } from "../source/app/model";
import { SHEET_SCOPES } from "../source/app/scope-runtime";
import { MathTrace } from "../source/app/scope-traces";
import { scopeTile, scopeTiles, type ScopeHost } from "../source/app/scope-tiles";
import { paneBox } from "../source/app/sheet-scopes";

SHEET_SCOPES.on = true;
/** `run` with scopes on the schematic off, as in the app. */
function off(run: () => void): void {
  SHEET_SCOPES.on = false;
  try { run(); } finally { SHEET_SCOPES.on = true; }
}

const open = () => new CircuitDocument(readFileSync("tests/accuracy/rc.txt", "utf8"), { name: "rc.txt" });
const part = (m: SimulationModel, name: string) => m.circuit.elements.find((e) => m.designator(e) === name)!;
const host = (m: SimulationModel) => ({ model: () => m, listeningTrace: () => null }) as unknown as ScopeHost;
const onSheet = (m: SimulationModel) => [...m.sheetScopes.values()];
function placed() {
  const doc = open(), m = doc.model;
  doc.edit(() => m.addScope(part(m, "C1")));
  const scope = m.scopes[0], tile = scopeTiles(host(m))[0];
  doc.edit(() => m.undockScope(scope, 320, 0, 384, 224));
  return { doc, m, scope, tile };
}

test("a scope placed on the sheet is the same scope with the same tile, and docks again", () => {
  const { doc, m, scope, tile } = placed();
  assert.equal(m.scopes.length, 0);
  assert.equal(onSheet(m)[0], scope);
  assert.equal(scopeTile(scope, host(m)), tile);
  doc.edit(() => m.dockScope([...m.sheetScopes.keys()][0]));
  assert.equal(m.scopes[0], scope);
  assert.equal(m.sheetScopes.size, 0);
});

test("placing, moving and removing are undone one by one", () => {
  const { doc, m } = placed();
  doc.undo();
  assert.deepEqual([m.scopes.length, m.sheetScopes.size], [1, 0]);
  doc.redo();
  assert.deepEqual([m.scopes.length, m.sheetScopes.size], [0, 1]);
  doc.edit(() => m.removeScope(onSheet(m)[0].id));
  assert.equal(m.sheetScopes.size, 0);
  doc.undo();
  assert.equal(m.sheetScopes.size, 1);
});

test("it zooms as its tile does, and undoing an edit leaves the view", () => {
  const { doc, m, scope, tile } = placed();
  tile.data(600);
  tile.begin!(false);
  tile.navigate!({ how: "zoom", y: new Map([["V", { lo: -4, hi: 4 }]]) });
  assert.deepEqual(tile.data(600)!.ranges!.get("V"), { lo: -4, hi: 4 });
  const view = scope.encodeView();
  doc.edit(() => { (part(m, "R1") as unknown as { resistance: number }).resistance = 4700; });
  doc.undo();
  assert.equal(onSheet(m)[0].encodeView(), view);
  onSheet(m)[0].navBack();
});

test("every setting is saved with the circuit", () => {
  const { doc, m, scope } = placed();
  doc.edit(() => {
    m.addMathTrace(scope, "int", scope.traces[0], null);
    scope.measures.add("max");
    Object.assign(scope.view.trigger, { edge: 1, level: 2 });
  });
  const back = new SimulationModel(m.serialize("text").text), read = onSheet(back)[0];
  assert.ok(read.traces.some((t) => t instanceof MathTrace));
  assert.ok(read.measures.has("max"));
  assert.deepEqual({ ...read.view.trigger }, { edge: 1, trace: 0, level: 2 });
  assert.equal(back.scopes.length, 0);
});

test("a scope goes with its last part, and one nothing is left of is not written", () => {
  const { doc, m } = placed();
  doc.edit(() => { m.circuit.elements = m.circuit.elements.filter((e) => m.designator(e) !== "C1"); });
  assert.equal(m.sheetScopes.size, 0);
  assert.equal(onSheet(new SimulationModel(m.serialize("text").text)).length, 0);
  doc.undo();
  assert.equal(m.sheetScopes.size, 1);
});

test("a copied scope shows the copied parts, and is left out without them", () => {
  const { doc, m } = placed();
  const [elm] = m.sheetScopes.keys();
  m.selection.clear();
  m.selection.add(elm);
  assert.equal(copySelection(m), null);
  m.selection.add(part(m, "C1"));
  const before = m.snapshot().text;
  const text = copySelection(m)!;
  assert.equal(m.snapshot().text, before);
  let added: unknown[] = [];
  doc.edit(() => { added = pasteText(m, text, 32, 32); });
  assert.equal(m.sheetScopes.size, 2);
  assert.ok(added.includes(onSheet(m)[1].traces[0].elm));
});

test("the scope a CircuitJS file places on the sheet stays there", () => {
  const m = new SimulationModel(readFileSync("public/circuits/multivib-a.txt", "utf8"));
  assert.ok(m.sheetScopes.size > 0);
});

test("the pane follows the box as the sheet moves and zooms, inside its outline", () => {
  const elm = { x: 100, y: 200, x2: 0, y2: 0 };
  assert.deepEqual(paneBox(elm, { scale: 1, ox: 10, oy: 20 }), { x: 13, y: 23, w: 94, h: 194 });
  assert.deepEqual(paneBox(elm, { scale: 2, ox: 0, oy: 0 }), { x: 3, y: 3, w: 194, h: 394 });
  assert.equal(paneBox(elm, { scale: 0.1, ox: 0, oy: 0 }), null);
});

test("off: the scopes a file places on the sheet open in the scope panel, each in its own column", () => off(() => {
  const text = readFileSync("public/circuits/multivib-a.txt", "utf8");
  const m = new SimulationModel(text);
  assert.equal(m.sheetScopes.size, 0);
  assert.ok(!m.circuit.elements.some((e) => e instanceof ScopeElm));
  assert.equal(m.scopes.length, text.split("\n").filter((line) => /^(403|o) /.test(line)).length);
  assert.equal(new Set(m.scopes.map((s) => s.position)).size, m.scopes.length);
  const back = new SimulationModel(m.serialize("text").text);
  assert.equal(back.scopes.length, m.scopes.length);
}));

test("off: a scope saved on the sheet keeps its settings in the panel, and undo leaves it there", () => {
  const { m, scope } = placed();
  scope.measures.add("max");
  const text = m.serialize("text").text;
  off(() => {
    const doc = new CircuitDocument(text, { name: "rc.nfg" }), back = doc.model;
    assert.deepEqual([back.scopes.length, back.sheetScopes.size], [1, 0]);
    assert.ok(back.scopes[0].measures.has("max"));
    assert.equal(back.scopes[0].traces[0].elm, part(back, "C1"));
    doc.edit(() => back.removeScope(back.scopes[0].id));
    doc.undo();
    assert.deepEqual([back.scopes.length, back.sheetScopes.size], [1, 0]);
  });
});
