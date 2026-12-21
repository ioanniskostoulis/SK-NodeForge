// NodeForge's Settings: the shell's pages for its blocks, then its own Export page; and the options of its export window.
// Licensed under the GNU General Public License v2 or later. See LICENSE.
import { defineSettings, type SettingsPageDefinition } from "forge-shell/app/settings-block";
import { existsRow, figureOptionSections } from "forge-shell/app/export-settings";
import { fontSettingRow } from "forge-shell/app/font-choice";
import type { SettingsSection } from "forge-shell/app/settings-dialog";
import { UI_ICONS } from "forge-shell/app/tool-icons";
import { IMAGE_FORMATS } from "./export-formats";
import { DEFAULTS, settings, updateSettings } from "./settings";
import { BLOCKS, ENVIRONMENT } from "./profile";

/** Export: what holds for every export. How an image looks is in the export window alone (`exportSections`). */
export function exportPage(): SettingsPageDefinition {
  return { id: "export", name: "Export", icon: UI_ICONS.export, sections: [
    { name: "Files", items: [
      { type: "shell", row: existsRow({ key: "export-exists", value: () => settings.exportExists, set: (next) => updateSettings({ exportExists: next }), default: DEFAULTS.exportExists }) },
    ] },
    { name: "Image text", items: [
      { type: "shell", row: fontSettingRow({ key: "image-font", label: "Font", tip: "The typeface of the title and values in an exported image: any installed font. Libertinus Serif ships with the app and is used when the font is missing.",
        value: () => settings.imageFont, set: (name) => updateSettings({ imageFont: name }), default: DEFAULTS.imageFont }) },
      { type: "shell", row: fontSettingRow({ key: "image-math-font", label: "Maths font", role: "math", tip: "The typeface of designators and of mathematics in an exported image: any installed maths font. Libertinus Math ships with the app and is used when the font is missing.",
        value: () => settings.imageMathFont, set: (name) => updateSettings({ imageMathFont: name }), default: DEFAULTS.imageMathFont }) },
    ] },
  ] };
}

/** The export window's options: the shell's for every figure, then what a circuit alone has. */
export function exportSections(): SettingsSection[] {
  return [
    ...figureOptionSections({ formats: IMAGE_FORMATS, value: () => settings.figure, set: (change) => updateSettings({ figure: { ...settings.figure, ...change } }) }),
    { title: "Circuit", rows: [
      { kind: "check", key: "figure-designators", label: "Show designators", tip: "Draw each part's designator, such as R1, with its number as a subscript.",
        value: () => settings.figureDesignators, set: (next) => updateSettings({ figureDesignators: next }), default: DEFAULTS.figureDesignators },
      { kind: "check", key: "figure-values", label: "Show values", tip: "Draw each part's value or model beside it.",
        value: () => settings.figureValues, set: (next) => updateSettings({ figureValues: next }), default: DEFAULTS.figureValues },
    ] },
  ];
}

/** NodeForge's Settings: the shell's pages for its blocks, then Export. */
export const NODEFORGE_SETTINGS = defineSettings({
  environment: ENVIRONMENT, blocks: BLOCKS,
  items: { general: [], editor: [], terminal: [] },
  pages: [exportPage()],
  hide: ["data-colours"],
  commands: [],
});
