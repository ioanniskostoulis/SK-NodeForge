// The toolbar marks the tool in use; a part placed from the Draw menu without a tile (Routed wire) marks none and
// throws nothing (the shell's setActive throws for an id it has no tile for).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

Object.defineProperty(globalThis, "navigator", { value: { platform: "MacIntel" }, configurable: true });
const bundle = await build({
  stdin: { contents: 'export { toolStripParts } from "./source/app/tool-strip";', resolveDir: ".", loader: "ts" },
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "error",
  define: { "import.meta.url": JSON.stringify("http://localhost/app.js") },
});
const { toolStripParts } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);
const draw = JSON.parse(readFileSync("public/drawmenu.json", "utf8"));
const strip = toolStripParts(draw, () => {});
const tiles = new Set(["pointer", ...strip.toolbar.groups.flat().flatMap((entry) => entry.type === "group" ? entry.tools.map((t) => t.id) : [entry.id])]);
const toolbar = {
  active: "pointer",
  setActive(id, on) {
    if (!tiles.has(id)) throw new Error(`toolbar: no tool '${id}'`);
    this.active = on ? id : "pointer";
  },
  setEnabled() {}, setMode(label) { this.mode = label; }, setFamilyTools() {},
};
const state = (tool) => ({ canUndo: false, canRedo: false, hasSelection: false, tool });

strip.update(toolbar, state("WireElm"), "Wire");
assert.equal(toolbar.active, "tool:WireElm", "a toolbar part is marked");
assert.doesNotThrow(() => strip.update(toolbar, state("RoutedWireElm"), "Routed wire"), "a part without a tile");
assert.equal(toolbar.active, "pointer", "no tile stays marked for a part without one");
assert.match(toolbar.mode, /^Place Routed wire/);
strip.update(toolbar, state(null), null);
assert.equal(toolbar.active, "pointer");
console.log("Tool strip: the tool in use is marked; a part without a tile marks none.");
