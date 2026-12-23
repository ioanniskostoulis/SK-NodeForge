// NodeForge's Settings: the shell's pages for its blocks, the shell's Figures and Export (given as settingsHosts); and the options of its export window.
// Licensed under the GNU General Public License v2 or later. See LICENSE.
import { defineSettings } from "forge-shell/app/settings-block";
import { documentFigureOptions, type FigureOptions, figureOptionSections, type FigureOptionsSource, readFigureOptions } from "forge-shell/app/export-settings";
import type { SettingsSection } from "forge-shell/app/settings-dialog";
import { IMAGE_FORMATS } from "./export-formats";
import { DEFAULTS, settings, updateSettings } from "./settings";
import { BLOCKS, ENVIRONMENT } from "./profile";

/** A circuit's export options store: what its export window changed from Settings › Export, kept with the circuit. */
export interface FigureStore {
  stored(): unknown;
  store(changed: Partial<FigureOptions>): void;
}

/**
 * A circuit's export options: Settings › Export's defaults with what this circuit's window changed (`documentFigureOptions`),
 * except that a circuit's figure has no title until one is asked for: Show title starts off, where the shell's look has it on.
 * What differs from that look is kept with the circuit, and Restore defaults puts it back.
 */
export function circuitFigureOptions(store: FigureStore): Pick<FigureOptionsSource, "value" | "set" | "formats" | "defaults"> {
  const look = (): FigureOptions => ({
    ...documentFigureOptions({ defaults: () => settings.figureDefaults, stored: () => ({}), store: () => {}, formats: IMAGE_FORMATS }).value(),
    showTitle: false,
  });
  const value = (): FigureOptions => readFigureOptions(store.stored(), IMAGE_FORMATS, look());
  return {
    formats: IMAGE_FORMATS, value,
    get defaults() { return look(); },
    set(change) {
      const from = look(), next = { ...value(), ...change };
      store.store(Object.fromEntries((Object.keys(next) as (keyof FigureOptions)[]).filter((name) => next[name] !== from[name]).map((name) => [name, next[name]])) as Partial<FigureOptions>);
    },
  };
}

/** The export window's options: the shell's for every figure, then what a circuit alone has. The title is only what is typed. */
export function exportSections(store?: FigureStore): SettingsSection[] {
  let kept: Partial<FigureOptions> = {};
  const figure = circuitFigureOptions(store ?? { stored: () => kept, store: (changed) => { kept = changed; } });
  // an empty Title draws nothing, so it says None (OPT-placeholder); the shell leaves it blank without a figure's own title
  const shared = figureOptionSections({ ...figure, key: "figure" }).map((section) => ({
    ...section, rows: section.rows.map((row) => ("key" in row && row.key === "figure-title" ? { ...row, placeholder: "None" } : row)),
  }));
  return [
    ...shared,
    { title: "Circuit", rows: [
      { kind: "check", key: "figure-designators", label: "Show designators", tip: "Draw each part's designator, such as R1, with its number as a subscript.",
        value: () => settings.figureDesignators, set: (next) => updateSettings({ figureDesignators: next }), default: DEFAULTS.figureDesignators },
      { kind: "check", key: "figure-values", label: "Show values", tip: "Draw each part's value or model beside it.",
        value: () => settings.figureValues, set: (next) => updateSettings({ figureValues: next }), default: DEFAULTS.figureValues },
    ] },
  ];
}

/** NodeForge's Settings: the shell's pages for its blocks; Figures and Export are the shell's, given to createApp as settingsHosts. */
export const NODEFORGE_SETTINGS = defineSettings({
  environment: ENVIRONMENT, blocks: BLOCKS,
  items: { general: [], editor: [], terminal: [] },
  pages: [],
  hide: ["data-colours"],
  commands: [],
});
