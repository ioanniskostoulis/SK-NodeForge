// Image and text export: the schematic (or its selection) as PNG, JPEG or SVG with the circuit's own export options,
// and the Terminal's text files (netlists, CSV), both written through forge-shell's exportFiles. Never a circuit file
// or an open original; a taken name is handled as Settings › Export says.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { exportFiles, type ExportHost } from "forge-shell/app/export-files";
import { effectiveBackground, type FigureOptions } from "forge-shell/app/export-settings";
import { desktop } from "./bridge";
import { withoutCircuitExtension } from "./circuit-documents";
import type { CircuitDocument } from "./document";
import { EXPORT_FORMATS, imageMime, type ImageFormat } from "./export-formats";
import { schematicImage } from "./schematic-image";
import { onSettingsChange, settings, updateSettings } from "./settings";
import { circuitFigureOptions, exportSections, type FigureStore } from "./settings-definition";
import type { ConsoleResult } from "./terminal";

// =====================================================================================================================
// WRITTEN FILES                                                                           @anchor circuit-export.files
// =====================================================================================================================

/** The written files' names, without their folders, as the Terminal reports them. */
const writtenNames = (paths: readonly string[]) => paths.map((path) => path.split(/[\\/]/).pop()).join(", ");

/** Bytes as an address an image element can show. */
const dataUrl = (bytes: Uint8Array, mime: string) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(new Error("The preview could not be drawn."));
  reader.readAsDataURL(new Blob([bytes as BlobPart], { type: mime }));
});

// =====================================================================================================================
// IMAGE AND TEXT EXPORT                                                                  @anchor circuit-export.export
// =====================================================================================================================

/** What the exports need from the window around them. */
export interface CircuitExportHost {
  /** The active tab's document, the one an image is drawn from. */
  active(): CircuitDocument;
  /** Every open circuit, whose files an export never overwrites. */
  documents(): readonly CircuitDocument[];
}

export interface CircuitExport {
  /**
   * The schematic, or its selection, written as an image through the shell's export, with the circuit's options (Settings › Export's, with what its window changed). `window`
   * opens the export window first, which changes them; `format` is the one the Terminal was told, else the options' own.
   */
  exportImage(format: ImageFormat | null, selection: boolean, window: boolean): Promise<ConsoleResult>;
  /** Export one text file through the shell's export dialog (desktop); never a circuit file or an open original. */
  exportText(name: string, format: string, text: string, cancelled?: string): Promise<ConsoleResult>;
}

/** The window's image and text export, over its open circuits. */
export function createCircuitExport(host: CircuitExportHost): CircuitExport {
  /** Untitled circuits' export options, kept while they are open; a saved circuit's are kept by its path in the settings. */
  const untitledFigures = new WeakMap<CircuitDocument, Partial<FigureOptions>>();
  const figureStore = (d: CircuitDocument): FigureStore => ({
    stored: () => (d.path ? settings.figureByPath[d.path] : untitledFigures.get(d)) ?? {},
    store: (changed) => {
      if (!d.path) { untitledFigures.set(d, changed); return; }
      const figureByPath = { ...settings.figureByPath };
      if (Object.keys(changed).length) figureByPath[d.path] = changed; else delete figureByPath[d.path];
      updateSettings({ figureByPath });
    },
  });

  /** What every export is done with: never a circuit file or an open original, and a taken name as Settings says. */
  const exportHost = (): ExportHost => ({
    bridge: desktop ?? null, formats: EXPORT_FORMATS, overwrite: settings.exportExists,
    protectedPaths: () => host.documents().flatMap((d) => (d.path ? [d.path] : [])),
  });

  async function exportImage(format: ImageFormat | null, selection: boolean, window: boolean): Promise<ConsoleResult> {
    const target = host.active();
    const only = selection ? new Set(target.model.selection) : null;
    const store = figureStore(target);
    const options = circuitFigureOptions(store);
    const figure = () => (format ? { ...options.value(), format } : options.value());
    const circuitName = () => withoutCircuitExtension(target.name);
    const render = () => schematicImage(target.model, {
      figure: figure(), fonts: { font: settings.imageFont, mathFont: settings.imageMathFont },
      designators: settings.figureDesignators, values: settings.figureValues, only,
    });
    const name = circuitName() + (selection ? " selection" : "");
    const result = await exportFiles({
      ...exportHost(),
      ...(window ? { window: {
        title: selection ? "Export selection" : "Export circuit",
        sections: () => exportSections(store),
        subscribe: onSettingsChange,
        preview: async () => {
          const { format, dpi, background } = figure();
          const { bytes, width, height } = await render();
          const transparent = effectiveBackground(background, format) === "transparent";
          return { content: { kind: "image" as const, src: await dataUrl(bytes, imageMime(format)) }, width, height, ...(format === "svg" ? {} : { dpi }), transparent };
        },
      } } : {}),
    }, () => [{ name, format: EXPORT_FORMATS.find((f) => f.id === figure().format)!, bytes: async () => (await render()).bytes }]);
    if (!result) return { lines: ["Export cancelled."] };
    const at = figure().format === "svg" ? "" : ` at ${figure().dpi} dpi`;
    return { lines: [`Exported ${writtenNames(result.written)}${at}.`] };
  }

  async function exportText(name: string, format: string, text: string, cancelled = "Export cancelled."): Promise<ConsoleResult> {
    const result = await exportFiles(exportHost(), [{ name, format: EXPORT_FORMATS.find((f) => f.id === format)!, bytes: () => new TextEncoder().encode(text) }]);
    if (!result) return { lines: [cancelled] };
    return { lines: [`Exported ${writtenNames(result.written)}.`] };
  }

  return { exportImage, exportText };
}
