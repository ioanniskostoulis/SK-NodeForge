// Electron preload: exposes `window.forge`, the shell's desktop bridge, and `window.nodeforge` (see source/app/bridge.ts) to the interface.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { DesktopBridge } from "../app/bridge";
import { createDesktopBridge } from "forge-shell/desktop/bridge";
import { createSharedSettingsFile, sharedSettingsPath } from "forge-shell/desktop/shared-settings-file";
import { openStorageFiles } from "forge-shell/desktop/storage-files";

// The settings every installed child app shares; the main process passes their file (sharedSettingsFileArgument).
const sharedPath = sharedSettingsPath(process.argv);

const bridge: DesktopBridge = {
  ...createDesktopBridge<"nfg" | "xml" | "txt" | "spice" | "csv">(ipcRenderer, process.platform as DesktopBridge["platform"], require("../../package.json").version, webUtils,
    sharedPath ? createSharedSettingsFile(sharedPath) : undefined, openStorageFiles(process.argv, () => localStorage)),
  openCircuit: (path) => ipcRenderer.invoke("console:open", path),
  verifyCircuit: (text, accurate, relTol) => ipcRenderer.invoke("console:verify", text, accurate, relTol),
  cancelChecks: () => ipcRenderer.send("console:cancel"),
  models: {
    load: () => ipcRenderer.invoke("models:load"),
    save: (json) => ipcRenderer.invoke("models:save", json),
    openFiles: () => ipcRenderer.invoke("models:open"),
    download: (url) => ipcRenderer.invoke("models:download", url),
    check: (json) => ipcRenderer.invoke("models:check", json),
  },
};

// `window.forge` is the shell's: createApp finds the desktop through it (the drawn Windows title bar, the native macOS
// menu, updates), as in LabForge and PlotForge; `window.nodeforge` keeps NodeForge's own calls.
contextBridge.exposeInMainWorld("forge", bridge);
contextBridge.exposeInMainWorld("nodeforge", bridge);
