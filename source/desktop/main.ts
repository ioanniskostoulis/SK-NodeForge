// Electron main process: the window (circuits open as tabs inside it), the native menu bar, file
// dialogs and restricted ngspice verification. The interface itself is the same web app as the
// browser version, served from the app:// protocol.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions, nativeTheme, net, protocol, screen, shell } from "electron";
import { execFile, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModelCheckResult, OpenedFile } from "../app/bridge";
import type { MenuNode } from "../app/menus";
import { createNativeMenuTemplate } from "forge-shell/desktop/native-menu";
import { appWindows, installSettingsWindow, ownerWindow, sendMenuCommand } from "forge-shell/desktop/settings-window";
import { openAppFolders } from "forge-shell/desktop/app-folders";
import { storageArguments } from "forge-shell/desktop/storage-files";
import { sharedSettingsFileArgument, storedAppearanceIn } from "forge-shell/desktop/shared-settings-file";
import { openSplash, SPLASH_STEPS, type SplashElectron, type SplashHandle } from "forge-shell/desktop/splash";
import { DesktopWindowState } from "forge-shell/desktop/window-state";
import { forwardFullScreen } from "forge-shell/desktop/full-screen";
import { DARK_WINDOW_BACKGROUND, registerTitleBarIpc, usesNativeMenu, windowChrome } from "forge-shell/desktop/title-bar";
import { documentArguments, readOpenedFiles, registerReadPathIpc, WriteApprovals } from "forge-shell/desktop/files";
import { registerShellMainIpc } from "forge-shell/desktop/ipc-main";
import { registerUpdater } from "forge-shell/desktop/updater";
import { registerExportIpc } from "forge-shell/desktop/export-main";
import { rememberFolders } from "forge-shell/desktop/dialog-folders";
import { registerRecentFilesIpc } from "forge-shell/desktop/recent-files";
import { EXPORT_FORMATS } from "../app/export-formats";
import forgeConfig from "../../forge.config.json";

const isMac = process.platform === "darwin";
const devUrl = !app.isPackaged ? process.env.FORGE_DEV_URL ?? process.env.NODEFORGE_DEV_URL : undefined;
/** Root of the bundled files: build/ in development, resources/app.asar/build when packaged. */
const buildRoot = join(__dirname, "..");
// The application's folders, under its legal name in the family folder; an unpackaged run keeps its data in the
// project's build folder, apart from the installed app's (forge-shell app-folders).
const folders = openAppFolders(app, { name: forgeConfig.identity.name, legalName: forgeConfig.identity.productName, development: app.isPackaged ? null : join(buildRoot, "data") });
// File dialogs open in the folder each was last used in, after a restart too.
const dialogs = rememberFolders(dialog, { file: join(folders.state, "dialog-folders.json") });
const verificationEnv = () => ({
  ...process.env,
  ELECTRON_RUN_AS_NODE: "1",
  // Finder omits Homebrew from PATH. Windows uses its normal PATH; nfsim also looks in Spice64.
  ...(isMac ? { PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` } : {}),
});
const nfsimPath = app.isPackaged ? join(process.resourcesPath, "bin", "nfsim.cjs") : join(buildRoot, "nfsim.cjs");
const CIRCUIT_FILE = /\.(nfg|txt|xml|circuitjs)$/i;

const windows = new DesktopWindowState<OpenedFile>();
const checks = new Map<number, Set<ChildProcess>>();
/** A NodeForge circuit the person opened or chose to save as can be saved back (Save, autosave); a CircuitJS file is saved as a new .nfg. */
const writes = new WriteApprovals((path) => /\.nfg$/i.test(path));
function trackCheck(id: number, child: ChildProcess): void {
  const jobs = checks.get(id) ?? new Set<ChildProcess>();
  checks.set(id, jobs); jobs.add(child);
  child.once("close", () => { jobs.delete(child); if (!jobs.size) checks.delete(id); });
}
ipcMain.on("console:cancel", (e) => { for (const child of checks.get(e.sender.id) ?? []) child.kill(); });
let pendingOpen: string[] = [];

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function readFiles(paths: string[]): OpenedFile[] {
  return readOpenedFiles(paths, (path) => readFileSync(path, "utf8"),
    (path, error) => dialog.showErrorBox("Can't open circuit", `${path}\n${error.message}`));
}

/** Open files as tabs in the frontmost window (or a new window if there is none). */
function openFiles(paths: string[]): void {
  const files = readFiles(paths);
  if (!files.length) return;
  const win = ownerWindow(BrowserWindow.getFocusedWindow()) ?? appWindows(BrowserWindow.getAllWindows())[0];
  if (win) {
    win.webContents.send("openFiles", writes.opened(win.webContents.id, files));
    if (win.isMinimized()) win.restore();
    win.focus();
  } else openWindow(files);
}

/** The splash, until the first window takes over from it. */
let splash: SplashHandle | null = null;

function openWindow(files: OpenedFile[] = []): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 600,
    backgroundColor: DARK_WINDOW_BACKGROUND,
    title: forgeConfig.identity.name,
    // The active circuit is named in its tab; macOS keeps this row for its window controls and the tools, and Windows
    // draws its menu bar here beside its own window controls.
    ...windowChrome(process.platform),
    show: false,
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: false,
      // The settings every installed child app shares (forge-shell shared-settings-file).
      additionalArguments: [sharedSettingsFileArgument(folders.sharedSettings), ...storageArguments(folders)] },
  });
  const id = win.webContents.id;
  splash?.follow(win);
  windows.setStartupFiles(id, writes.opened(id, files));
  // The first window is shown by the splash once the 史 is written; later windows show when ready.
  win.once("ready-to-show", () => {
    const first = splash;
    splash = null;
    if (first) void first.handOff(win); else win.show();
  });
  forwardFullScreen(win);
  // unsaved circuits: the window asks in its own prompt (save the chosen ones, discard or cancel)
  win.on("close", (e) => {
    if (!windows.needsClosePrompt(id)) return;
    e.preventDefault();
    win.webContents.send("closeRequest");
  });
  win.on("closed", () => {
    writes.forget(id);
    exportIpc.forget(id);
    if (windows.closed(id, appWindows(BrowserWindow.getAllWindows()).length)) app.quit();
    for (const child of checks.get(id) ?? []) child.kill();
  });
  // Settings opens in a window of its own; links (About window credits) open in the browser.
  installSettingsWindow(win, { platform: process.platform, ipc: ipcMain, screen, boundsFile: join(folders.state, "settings-window.json"), openExternal: (url) => void shell.openExternal(url) });
  // A panel selection and a launch capture are used by desktop smoke checks.
  const requestedPanel = process.env.FORGE_PANEL ?? process.env.NODEFORGE_PANEL;
  const panel = requestedPanel ? `?panel=${encodeURIComponent(requestedPanel)}` : "";
  win.loadURL(`${devUrl ?? `app://${forgeConfig.identity.id}`}/index.html${panel}`);
  const capture = process.env.FORGE_CAPTURE ?? process.env.NODEFORGE_CAPTURE;
  if (capture) {
    win.webContents.once("did-finish-load", () => setTimeout(async () => {
      try {
        const image = await win.webContents.capturePage();
        // Publish only the complete PNG: CI polls for its existence before opening it.
        writeFileSync(`${capture}.tmp`, image.toPNG());
        renameSync(`${capture}.tmp`, capture);
        console.log(`capture: wrote ${capture}`);
      } catch (error) {
        console.error(`capture: ${String(error)}`);
      }
    }, Number(process.env.FORGE_CAPTURE_DELAY ?? process.env.NODEFORGE_CAPTURE_DELAY ?? 5000)));
  }
}

// =====================================================================================================================
// NATIVE MENU                                                                               @anchor desktop.native-menu
// Built from the renderer's menu definition.
// =====================================================================================================================

function installMenu(nodes: MenuNode[]): void {
  // Windows draws the menus in the page; no native menu bar is installed.
  if (!usesNativeMenu(process.platform)) { Menu.setApplicationMenu(null); return; }
  const template = createNativeMenuTemplate(nodes, {
    productName: forgeConfig.identity.productName,
    isMac,
    isPackaged: app.isPackaged,
    onCommand: (id, win) => sendMenuCommand(win as BrowserWindow | undefined, id),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template as MenuItemConstructorOptions[]));
}

// =====================================================================================================================
// IPC                                                                                               @anchor desktop.ipc
// =====================================================================================================================

const shellIpcOptions = {
  windows,
  windowFor: (event: { sender: { id: number } }) => BrowserWindow.fromWebContents(event.sender as Electron.WebContents),
  focusedWindow: () => ownerWindow(BrowserWindow.getFocusedWindow()),
  installMenu,
  newWindow: () => openWindow(),
  // the region Settings › General › Formats follows when a format is System
  systemLocale: () => app.getSystemLocale(),
  canWriteFile: (event: { sender: { id: number } }, path: string) => writes.allows(event.sender.id, path),
  writeFile: (path: string, text: string) => writeFile(path, text, "utf8"),
  // File › Open recent keeps its own list; this adds the file to the Dock menu and Jump Lists too
  addRecentDocument: (path: string) => app.addRecentDocument(path),
};
registerShellMainIpc(ipcMain, shellIpcOptions);
// File › Open recent follows a circuit renamed in its folder and drops one moved away or deleted; open circuits
// follow their files too, and a window keeps its right to write one under the new path.
registerRecentFilesIpc(ipcMain, { file: join(folders.state, "recent-files.json"), approvals: writes });
// Open recent and the `open` command read a circuit by its full path, and the window that asked may save an .nfg. A
// `~/` or relative name is left to `console:open`, which resolves it.
registerReadPathIpc(ipcMain, {
  approvals: writes, isDocument: (path) => isAbsolute(path) && CIRCUIT_FILE.test(path), read: (path) => readFileSync(path, "utf8"),
  addRecent: (path) => app.addRecentDocument(path),
});
// Exports (CircuitJS XML and text, SPICE, scope CSV): the shell's export dialog, folder dialog and guarded binary
// writes; an export never writes a circuit file or an original.
const exportIpc = registerExportIpc(ipcMain, {
  formats: EXPORT_FORMATS,
  ignoreCase: process.platform !== "linux",
  saveDialog: async (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender as Electron.WebContents);
    const result = win ? await dialogs.showSaveDialog(win, options) : await dialogs.showSaveDialog(options);
    return result.canceled || !result.filePath ? null : result.filePath;
  },
  folderDialog: async (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender as Electron.WebContents);
    const settings = { ...options, properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
    const result = win ? await dialogs.showOpenDialog(win, settings) : await dialogs.showOpenDialog(settings);
    return result.canceled ? null : result.filePaths[0] ?? null;
  },
  readdir: (folder) => readdir(folder),
  writeFile: (path, bytes, flag) => writeFile(path, bytes, { flag }),
  resolve: (path) => resolve(path),
  dirname: (path) => dirname(path),
});
// One-click updates from the releases of the repository named in the profile (Settings › Updates); never while a
// window has unsaved work.
const { repository } = forgeConfig.identity;
if (repository && app.isPackaged) registerUpdater(ipcMain, { repository, executable: process.execPath, platform: process.platform, quit: () => app.quit(), hasUnsavedWork: () => windows.hasEdited(), openPath: (path) => shell.openPath(path) });
// The colours of the Windows window controls follow the page's appearance.
registerTitleBarIpc(ipcMain, (event) => BrowserWindow.fromWebContents(event.sender as Electron.WebContents), nativeTheme);
ipcMain.handle("openFileDialog", async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
  const r = await dialogs.showOpenDialog(win!, {
    title: "Open Circuit",
    filters: [{ name: "Circuits", extensions: ["nfg", "txt", "xml", "circuitjs"] }, { name: "All Files", extensions: ["*"] }],
    properties: ["openFile", "multiSelections"],
  });
  if (r.canceled) return [];
  const files = readFiles(r.filePaths);
  writes.opened(e.sender.id, files);
  return files;
});
// Save (and `export nfg`): circuits are saved as .nfg; every other format is an export, through the export IPC above.
ipcMain.handle("saveDialog", async (e, defaultName: string) => {
  const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
  const r = await dialogs.showSaveDialog(win!, {
    title: "Save Circuit",
    defaultPath: defaultName,
    filters: [{ name: "NodeForge Circuit", extensions: ["nfg"] }],
  });
  if (r.canceled || !r.filePath) return null;
  const extension = ".nfg";
  const path = r.filePath.toLowerCase().endsWith(extension) ? r.filePath : `${r.filePath}${extension}`;
  writes.allow(e.sender.id, [path]);
  return path;
});
ipcMain.handle("console:open", async (e, name: string): Promise<OpenedFile> => {
  if (typeof name !== "string" || !CIRCUIT_FILE.test(name)) throw new Error("Choose a .nfg, .txt, .xml or .circuitjs circuit file");
  const path = resolve(name.startsWith("~/") ? join(app.getPath("home"), name.slice(2)) : name);
  const text = await readFile(path, "utf8");
  writes.allow(e.sender.id, [path]);
  return { path, text };
});
ipcMain.handle("console:verify", async (event, text: string, accurate: boolean, relTol: number) => {
  if (typeof text !== "string" || text.length > 16 * 1024 * 1024 || typeof accurate !== "boolean" || !Number.isFinite(relTol) || relTol <= 0) throw new Error("Invalid verification request");
  const dir = mkdtempSync(join(tmpdir(), "nodeforge-verify-"));
  const file = join(dir, "circuit.xml");
  try {
    writeFileSync(file, text);
    return await new Promise<string>((resolve) => {
      const child = execFile(process.execPath, [nfsimPath, "accuracy", file, ...(accurate ? [] : ["--circuitjs"]), "--reltol", String(relTol)],
        { env: verificationEnv(), maxBuffer: 1 << 24, timeout: 120000 },
        (error, stdout, stderr) => resolve([stdout, stderr, error ? `Verification failed: ${error.message}` : ""].filter(Boolean).join("\n").trim()));
      trackCheck(event.sender.id, child);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// =====================================================================================================================
// MODEL LIBRARY                                                                           @anchor desktop.model-library
// =====================================================================================================================

const modelsFile = () => join(folders.data, "models.json");
ipcMain.handle("models:load", async () => {
  try {
    return await readFile(modelsFile(), "utf8");
  } catch {
    return null;
  }
});
ipcMain.handle("models:save", (_e, json: string) => writeFile(modelsFile(), json, "utf8"));
ipcMain.handle("models:open", async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
  const r = await dialogs.showOpenDialog(win!, {
    title: "Import SPICE Models",
    filters: [
      { name: "SPICE models", extensions: ["lib", "mod", "spi", "sp", "cir", "sub", "model", "txt", "inc", "ckt"] },
      { name: "All Files", extensions: ["*"] },
    ],
    properties: ["openFile", "multiSelections"],
  });
  return r.canceled ? [] : readFiles(r.filePaths);
});
ipcMain.handle("models:download", async (_e, url: string) => {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return { error: "Only web links (https://…) can be downloaded" };
    const r = await net.fetch(u.toString());
    if (!r.ok) return { error: `The server answered ${r.status} ${r.statusText}` };
    const size = Number(r.headers.get("content-length") ?? 0);
    if (size > 20e6) return { error: "The file is over 20 MB" };
    const text = await r.text();
    if (/^\s*<(!doctype|html)/i.test(text)) return { error: "That link leads to a web page, not a model file (it may need you to accept terms in a browser first)" };
    return { text, name: decodeURIComponent(u.pathname.split("/").pop() || u.hostname) };
  } catch (err) {
    return { error: (err as Error).message };
  }
});
ipcMain.handle("models:check", (event, json: string) => new Promise<{ results: ModelCheckResult[] } | { error: string }>((resolve) => {
  const dir = mkdtempSync(join(tmpdir(), "nodeforge-check-"));
  const file = join(dir, "models.json");
  writeFileSync(file, json);
  const env = verificationEnv();
  const child = execFile(process.execPath, [nfsimPath, "check-models", file], { env, maxBuffer: 1 << 24, timeout: 10 * 60e3 }, (err, stdout, stderr) => {
    rmSync(dir, { recursive: true, force: true });
    try {
      resolve({ results: JSON.parse(stdout) as ModelCheckResult[] });
    } catch {
      resolve({ error: (stderr || (err as Error | null)?.message || "the check didn't run").trim().split("\n").pop()! });
    }
  });
  trackCheck(event.sender.id, child);
}));

// =====================================================================================================================
// APP LIFECYCLE                                                                           @anchor desktop.app-lifecycle
// =====================================================================================================================

/** Circuit files among command-line arguments. */
function argFiles(argv: string[], cwd = process.cwd()): string[] {
  return documentArguments(argv, cwd, (path) => CIRCUIT_FILE.test(path), resolve, existsSync);
}

// one NodeForge: a second launch (e.g. opening a file from the command line) adds tabs here
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", (_e, argv, cwd) => {
  const files = argFiles(argv.slice(1), cwd);
  if (files.length) openFiles(files);
  else appWindows(BrowserWindow.getAllWindows())[0]?.focus();
});

// macOS: files opened from Finder (before or after launch)
app.on("open-file", (event, path) => {
  event.preventDefault();
  if (app.isReady()) openFiles([path]);
  else pendingOpen.push(path);
});

app.whenReady().then(() => {
  // the splash opens in the appearance kept in Settings › General
  nativeTheme.themeSource = storedAppearanceIn(folders.sharedSettings);
  splash = openSplash({ BrowserWindow, ipcMain, screen, dark: nativeTheme.shouldUseDarkColors } as unknown as SplashElectron, buildRoot);
  protocol.handle("app", (req) => {
    const path = decodeURIComponent(new URL(req.url).pathname);
    return net.fetch(pathToFileURL(join(buildRoot, "app", path)).toString());
  });
  // Windows / Linux: files passed on the command line
  const files = [...pendingOpen, ...argFiles(process.argv.slice(app.isPackaged ? 1 : 2))];
  pendingOpen = [];
  if (files.length) splash.status(SPLASH_STEPS.opening(files.length));
  openWindow(readFiles(files));
});

app.on("activate", () => {
  if (appWindows(BrowserWindow.getAllWindows()).length === 0) openWindow();
});

app.on("before-quit", () => {
  windows.beginQuit();
});
app.on("window-all-closed", () => {
  if (!isMac) app.quit();
});
