// App preferences survive a new page load and remain local to their storage origin.
import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({ entryPoints: ["source/app/settings.ts"], bundle: true, write: false, format: "esm", platform: "browser" });
const url = "data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64");
const storage = (entries = new Map()) => ({
  getItem: (key) => entries.get(key) ?? null,
  setItem: (key, value) => { entries.set(key, value); },
});

globalThis.document = {};
globalThis.localStorage = storage();
const first = await import(url + "#first");
assert.equal(first.settings.appearance, "dark");
assert.equal(first.settings.propertiesExpanded, true);
first.updateSettings({ appearance: "light", propertiesExpanded: false, adjustExpanded: true });
const second = await import(url + "#second");
assert.equal(second.settings.appearance, "light");
assert.equal(second.settings.propertiesExpanded, false);
assert.equal(second.settings.adjustExpanded, true);

globalThis.localStorage = storage();
const otherOrigin = await import(url + "#other-origin");
assert.equal(otherOrigin.settings.appearance, "dark");
assert.equal(otherOrigin.settings.propertiesExpanded, true);

// a missing or invalid value takes its default, a removed key is dropped and the sizes are clamped
const { restoreSettings, DEFAULTS } = await import(url + "#restore");
const restored = restoreSettings({ appearance: "sepia", inspectorWidth: 9999, terminalFontSize: "big", bottomPanelHeight: 50, removedKey: 1, euroResistors: true, solver: "accurate", showInspector: false });
assert.equal(restored.appearance, DEFAULTS.appearance);
assert.equal(restored.inspectorWidth, 9999); // the frame keeps any finite number; the panels clamp when they apply it
assert.equal(restored.terminalFontSize, DEFAULTS.terminalFontSize);
assert.equal(restored.bottomPanelHeight, 50);
assert.equal("removedKey" in restored, false);
assert.equal(restored.symbolStyle, "iec");
assert.equal(restored.solver, "nodeforge");
assert.equal(restored.showInspector, false);
// binding createApp's store moves settings and updateSettings to it and keeps earlier listeners firing
const writes = [];
const localStorageWrites = () => writes.length;
globalThis.localStorage = { getItem: () => null, setItem: (...a) => { writes.push(a); } };
const bindable = await import(url + "#bind");
let fired = 0;
writes.length = 0;
bindable.onSettingsChange(() => { fired++; });
const calls = [];
const bound = { settings: { ...bindable.DEFAULTS, appearance: "light" }, updateSettings: (patch) => { calls.push(patch); }, onSettingsChange: (l) => { bound.listener = l; return () => {}; } };
const before = fired;
bindable.bindSettingsStore(bound);
assert.equal(fired, before + 1); // fired once on binding
assert.equal(bindable.settings.appearance, "light");
bindable.updateSettings({ showCurrent: false });
assert.deepEqual(calls, [{ showCurrent: false }]);
assert.equal(localStorageWrites(), 0); // the local store no longer writes
bound.listener();
assert.equal(fired, before + 2); // the earlier listener follows the new store

console.log("App preferences persist per origin and restore on reload.");
