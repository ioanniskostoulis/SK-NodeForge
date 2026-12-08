// Menu shortcuts against the shell's tiers (forge-shell/app/shortcuts), on macOS and on Windows, with no exclusions:
// the standard items on their standard keys, Run and Reset on their named conventions, every other command on an App
// or Secondary key, no two commands on one key, no key the system takes and no key that types a character.
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({
  stdin: { contents: 'export { checkShortcuts } from "forge-shell/app/shortcuts"; export { standardItem } from "forge-shell/app/standard-items"; export { MENU_COMMANDS, SHORTCUT_CONVENTIONS, isStandardAction } from "./source/app/commands";', resolveDir: ".", loader: "ts" },
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "error",
  define: { "import.meta.url": JSON.stringify("http://localhost/app.js") },
});
const { checkShortcuts, standardItem, MENU_COMMANDS, SHORTCUT_CONVENTIONS, isStandardAction } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);

// the registry holds this platform's keys; a standard item takes each platform's own (Next tab: Shift+Cmd+], Ctrl+Tab)
const entriesFor = (mac) => MENU_COMMANDS.map((command) => {
  const standard = isStandardAction(command.id);
  return { id: command.id, key: standard ? standardItem(command.id, {}, {}, mac).key : command.key, owner: standard ? "shell" : "app",
    ...(SHORTCUT_CONVENTIONS[command.id] ? { convention: SHORTCUT_CONVENTIONS[command.id] } : {}) };
}).filter((entry) => entry.key);
const entries = entriesFor(true);
for (const mac of [true, false]) assert.deepEqual(checkShortcuts(entriesFor(mac), mac), [], mac ? "macOS" : "Windows");
// the keys that moved out of the shell's Arrange keys and the text fields' Cmd+Right
const key = (id) => MENU_COMMANDS.find((command) => command.id === id).key;
assert.equal(key("edit.rotate-cw"), "CmdOrCtrl+Shift+R");
assert.equal(key("edit.rotate-ccw"), "CmdOrCtrl+Shift+L");
// 2.7.13: Shift+Cmd+T is the shell's Trim trailing whitespace, so Step moved to Shift+Cmd+K
assert.equal(key("sim.step"), "CmdOrCtrl+Shift+K");
// 2.7.16: Actual size is Cmd+0 (the zoom reset), Fit is Cmd+1
assert.equal(key("view.fit"), "CmdOrCtrl+1");
assert.equal(key("view.actualSize"), "CmdOrCtrl+0");
console.log(`Shortcuts: ${entries.length} menu keys pass the shell's checks on macOS and Windows, with no exclusions.`);
