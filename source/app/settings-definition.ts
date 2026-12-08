// NodeForge's Settings: the shell's pages for its blocks, then its own Export page.
// Licensed under the GNU General Public License v2 or later. See LICENSE.
import { defineSettings, type SettingsPageDefinition } from "forge-shell/app/settings-block";
import { formatRow, qualityRow, resolutionRow } from "forge-shell/app/export-settings";
import { fontSettingRow } from "forge-shell/app/font-choice";
import { UI_ICONS } from "forge-shell/app/tool-icons";
import { IMAGE_FORMATS, type ImageFormat } from "./schematic-image";
import { PLOT_TITLE_SIZES } from "./plot-style";
import { DEFAULTS, settings, updateSettings } from "./settings";
import { BLOCKS, ENVIRONMENT } from "./profile";

/**
 * Export: how the schematic is written as an image (File › Export as › Image, `export png`): its format, quality and
 * resolution with the shell's rows, the title above it, and the figure's text, as PlotForge's Settings › Plots › Text.
 */
export function exportPage(): SettingsPageDefinition {
  return { id: "export", name: "Export", icon: UI_ICONS.export, sections: [
    { name: "Image", items: [
      { type: "shell", row: formatRow({ key: "image-format", formats: IMAGE_FORMATS, value: () => settings.imageFormat, set: (next) => updateSettings({ imageFormat: next as ImageFormat }),
        default: DEFAULTS.imageFormat, note: "PNG keeps thin lines and small text sharp; JPEG is lossy." }) },
      { type: "shell", row: qualityRow({ key: "image-quality", value: () => settings.imageJpegQuality, set: (next) => updateSettings({ imageJpegQuality: next }), default: DEFAULTS.imageJpegQuality }) },
      { type: "shell", row: resolutionRow({ key: "image-dpi", value: () => settings.imageDpi, set: (next) => updateSettings({ imageDpi: next }), default: DEFAULTS.imageDpi,
        note: "One grid square is 16 px at print size." }) },
    ] },
    { name: "Title", items: [
      { type: "toggle", id: "image-title-shown", name: "Show title", tip: "Draw the title above the schematic's box, centred on it.", command: null,
        value: () => settings.imageTitleShown, set: (next) => updateSettings({ imageTitleShown: next }), default: DEFAULTS.imageTitleShown },
      { type: "text", id: "image-title", name: "Title", placeholder: "Title", tip: "The title's text. Write mathematics between dollar signs, as in LaTeX: $V_{in} = 12\\,\\mathrm{V}$.", command: null,
        value: () => settings.imageTitle, set: (next) => updateSettings({ imageTitle: next }), default: DEFAULTS.imageTitle },
      { type: "choice", id: "image-title-size", name: "Size", tip: "The title's size in points; 11 pt, as PlotForge's plots.", command: null,
        options: () => [...new Set([...PLOT_TITLE_SIZES, settings.imageTitlePt])].sort((a, b) => a - b).map((pt) => ({ id: String(pt), name: `${pt} pt` })),
        value: () => String(settings.imageTitlePt), set: (next) => updateSettings({ imageTitlePt: Number(next) }), default: String(DEFAULTS.imageTitlePt) },
    ] },
    { name: "Text", items: [
      { type: "shell", row: fontSettingRow({ key: "image-font", label: "Font", tip: "The typeface of the title, designators and values: any installed font. Libertinus Serif ships with the app and is used when the font is missing.",
        value: () => settings.imageFont, set: (name) => updateSettings({ imageFont: name }), default: DEFAULTS.imageFont }) },
      { type: "shell", row: fontSettingRow({ key: "image-math-font", label: "Maths font", role: "math", tip: "The typeface of mathematics in the title: any installed maths font. Libertinus Math ships with the app and is used when the font is missing.",
        value: () => settings.imageMathFont, set: (name) => updateSettings({ imageMathFont: name }), default: DEFAULTS.imageMathFont }) },
    ] },
  ] };
}

/** NodeForge's Settings: the shell's pages for its blocks, then Export. */
export const NODEFORGE_SETTINGS = defineSettings({
  environment: ENVIRONMENT, blocks: BLOCKS,
  items: { general: [], editor: [], terminal: [] },
  pages: [exportPage()],
  hide: ["data-colours"],
  commands: [],
});

