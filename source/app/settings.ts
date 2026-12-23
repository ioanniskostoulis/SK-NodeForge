// Licensed under the GNU General Public License v2 or later. See LICENSE.
import { currentShape, type CurrentShape } from "./current-flow";
import { createSettingsStore } from "forge-shell/app/settings";
import { settingsStorageKey } from "forge-shell/app/profile";
import { forgeApp } from "./profile";
import { FIGURE_DEFAULTS, type FigureDefaults, type FigureOptions, readFigureDefaults } from "forge-shell/app/export-settings";
import { OVERWRITE_CHOICES, type OverwriteChoice } from "forge-shell/app/export-plan";
import { FONT_FALLBACK, isFontName } from "forge-shell/app/font-choice";
import { IMAGE_FORMATS } from "./export-formats";
import { resolveAppearance } from "forge-shell/app/shell-preferences";
import { frameStore, type AppSettings, type FrameSettings } from "forge-shell/app/create-app";

/** NodeForge's own options (the CircuitJS Options menu), kept beside the frame's settings under one key. */
export interface NodeForgeSettings {
  showCurrent: boolean;
  showVoltage: boolean;
  showValues: boolean;
  /** Draw a bridge where separate wires cross without a junction. */
  showWireJumps: boolean;
  /** A wire drawn diagonally becomes an L (horizontal, then vertical); off, it stays one diagonal wire. */
  rightAngleWires: boolean;
  /** The hover card: the details of the part or wire under the pointer, beside it (the shell's Show hover card). */
  hoverCard: boolean;
  /** Show the hovered scope's circuit-time readout on every visible time plot. */
  linkedReadout: boolean;
  /** Schematic and toolbar symbol convention, for every part with a distinct variant. */
  symbolStyle: "us" | "iec";
  /** Temperatures are shown and typed in °C, °F or K (the circuit stores °C). */
  temperatureUnit: "C" | "F" | "K";
  whiteBackground: boolean;
  conventionalCurrent: boolean;
  currentShape: CurrentShape;
  currentSteadyBand: boolean;
  currentSteadyArrows: boolean;
  /**
   * The scroll wheel always zooms (for a mouse the trackpad check gets wrong); otherwise a
   * trackpad's two-finger scroll pans and a mouse wheel zooms.
   */
  wheelZooms: boolean;
  /** NodeForge's engine (error-controlled steps) or CircuitJS (fixed steps, exactly as CircuitJS). */
  solver: "nodeforge" | "circuitjs";
  /** NodeForge engine: allowed relative error per step. */
  relTol: number;
  /** Work out recommended settings in the background whenever a circuit sits unedited. */
  backgroundAnalysis: boolean;
  /** Current marker speed relative to the default (0.1–5×). */
  dotSpeed: number;
  adjustExpanded: boolean;
  propertiesExpanded: boolean;
  pointerExpanded: boolean;
  /** Settings › Export: what every export's file starts from (format, resolution, JPEG quality). */
  figureDefaults: FigureDefaults;
  /** Each saved circuit's own export options, by its path: what its export window changed from the defaults. */
  figureByPath: Record<string, Partial<FigureOptions>>;
  figureDesignators: boolean;
  figureValues: boolean;
  /** Settings › Export: what happens when an exported file's name is taken. */
  exportExists: OverwriteChoice;
  /** The figure's text and maths fonts. */
  imageFont: string;
  imageMathFont: string;
}

const APP_DEFAULTS: NodeForgeSettings = {
  showCurrent: true,
  showVoltage: true,
  showValues: true,
  showWireJumps: false,
  rightAngleWires: true,
  hoverCard: true,
  linkedReadout: false,
  symbolStyle: "us",
  temperatureUnit: "C",
  whiteBackground: false,
  conventionalCurrent: true,
  currentShape: "dots",
  currentSteadyBand: false,
  currentSteadyArrows: true,
  wheelZooms: false,
  dotSpeed: 1,
  solver: "nodeforge",
  relTol: 1e-5,
  backgroundAnalysis: true,
  adjustExpanded: false,
  propertiesExpanded: true,
  pointerExpanded: true,
  figureDefaults: { ...FIGURE_DEFAULTS },
  figureByPath: {},
  figureDesignators: true,
  figureValues: true,
  exportExists: "ask",
  imageFont: FONT_FALLBACK.text.shipped,
  imageMathFont: FONT_FALLBACK.math.shipped,
};

const RANGES: Partial<Record<keyof NodeForgeSettings, [number, number]>> = {
  dotSpeed: [0.1, 5], relTol: [1e-9, 1],
};
const CHOICES: Partial<Record<keyof NodeForgeSettings, readonly string[]>> = {
  exportExists: OVERWRITE_CHOICES,
};

/** The stored defaults of every export; before forge-shell 2.9.2 they were the last export's options (`figure`), before 2.8.1 settings of their own. */
function restoreFigureDefaults(stored: Record<string, unknown>): FigureDefaults {
  return readFigureDefaults(stored.figureDefaults ?? stored.figure ?? {
    format: stored.imageFormat, dpi: stored.imageDpi, quality: stored.imageJpegQuality,
  }, IMAGE_FORMATS);
}

/** NodeForge's keys as the application part of the frame's store: defaults, and how a stored value is read. */
function restoreAppSettings(stored: Record<string, unknown>): NodeForgeSettings {
  const loaded: Record<string, unknown> = { ...APP_DEFAULTS };
  for (const key of Object.keys(APP_DEFAULTS) as (keyof NodeForgeSettings)[]) {
    const value = stored[key];
    if (typeof value !== typeof APP_DEFAULTS[key]) continue;
    const range = RANGES[key];
    if (typeof value === "number") {
      if (Number.isFinite(value)) loaded[key] = range ? Math.min(range[1], Math.max(range[0], value)) : value;
    } else if (!CHOICES[key] || CHOICES[key]!.includes(value as string)) loaded[key] = value;
  }
  loaded.symbolStyle = stored.symbolStyle === "iec" || stored.symbolStyle === "us" ? stored.symbolStyle
    : stored.symbolStyle === "eu" || stored.euroResistors === true || stored.europeanSymbols === true ? "iec" : APP_DEFAULTS.symbolStyle;
  loaded.temperatureUnit = stored.temperatureUnit === "F" || stored.temperatureUnit === "K" ? stored.temperatureUnit : "C";
  if (stored.currentShape === "steady") loaded.currentSteadyBand = true;
  // the canvas readout under the pointer, before the shell's hover card replaced it
  if (typeof stored.hoverCard !== "boolean" && stored.showReadout === false) loaded.hoverCard = false;
  // the NodeForge engine was saved as "accurate" before it was named
  loaded.solver = stored.solver === "circuitjs" ? "circuitjs" : "nodeforge";
  loaded.figureDefaults = restoreFigureDefaults(stored);
  if (!loaded.figureByPath || Array.isArray(loaded.figureByPath)) loaded.figureByPath = {};
  for (const key of ["imageFont", "imageMathFont"] as const) if (!isFontName(loaded[key])) loaded[key] = APP_DEFAULTS[key];
  loaded.currentShape = typeof stored.currentShape === "string" ? currentShape(stored.currentShape) ?? APP_DEFAULTS.currentShape : APP_DEFAULTS.currentShape;
  return loaded as unknown as NodeForgeSettings;
}

export const NODEFORGE_APP_SETTINGS: AppSettings<NodeForgeSettings> = { defaults: APP_DEFAULTS, parse: restoreAppSettings };

/** Every setting of the window: the frame's keys (read by the frame) and NodeForge's own. */
export type Settings = FrameSettings & NodeForgeSettings;

const { defaults, parse } = frameStore(undefined, NODEFORGE_APP_SETTINGS);
export const DEFAULTS: Settings = defaults;

/** Restore saved preferences: a missing or invalid value takes its default, a removed key is dropped, and names of earlier versions are mapped. */
export function restoreSettings(stored: Record<string, unknown>): Settings {
  return parse(stored);
}

interface SettingsStore {
  settings: Settings;
  updateSettings(patch: Partial<Settings>): void;
  onSettingsChange(listener: () => void): () => void;
}

// The local store serves until main.ts binds createApp's store (the same storage key).
let current: SettingsStore = createSettingsStore<Settings>(settingsStorageKey(forgeApp), DEFAULTS, restoreSettings);
export let settings: Settings = current.settings;

const listeners = new Set<() => void>();
const notify = (): void => { for (const listener of [...listeners]) listener(); };
let forwarding: () => void = current.onSettingsChange(notify);

export function updateSettings(patch: Partial<Settings>): void {
  current.updateSettings(patch);
}

export function onSettingsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Move `settings`, `updateSettings` and the listeners to createApp's store (`app.store`); the local store no longer writes. */
export function bindSettingsStore(store: SettingsStore): void {
  forwarding();
  current = store;
  settings = store.settings;
  forwarding = store.onSettingsChange(notify);
  notify();
}

/** Whether the sheet and scopes are drawn light: the Light appearance, or System while the system is light. */
export function lightAppearance(): boolean {
  const systemDark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)").matches : true;
  return resolveAppearance(settings.appearance, systemDark) === "light";
}
