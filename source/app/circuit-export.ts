// Image and text export: the schematic (or its selection) as PNG, JPEG or SVG with the circuit's own export options,
// and the Terminal's text files (netlists, CSV), both written through forge-shell's exportFiles. Never a circuit file
// or an open original; a taken name is handled as Settings › Export says.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { exportFiles, type ExportHost } from "forge-shell/app/export-files";
import { exportFigures } from "forge-shell/app/export-figures";
import type { FigureOptions, FigureOptionsSource } from "forge-shell/app/export-settings";
import { desktop } from "./bridge";
import { withoutCircuitExtension } from "./circuit-documents";
import type { CircuitDocument } from "./document";
import { EXPORT_FORMATS, IMAGE_FORMATS, type ImageFormat } from "./export-formats";
import { schematicFigure } from "./schematic-image";
import { settings, updateSettings } from "./settings";
import { circuitFigureOptions, exportSections, type FigureStore } from "./settings-definition";
import type { ConsoleResult } from "./terminal";

// =====================================================================================================================
// WRITTEN FILES                                                                           @anchor circuit-export.files
// =====================================================================================================================

/** The written files' names, without their folders, as the Terminal reports them. */
const writtenNames = (paths: readonly string[]) => paths.map((path) => path.split(/[\\/]/).pop()).join(", ");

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
    const circuit = circuitFigureOptions(store);
    // the Terminal's format is this export's only; the circuit keeps its own
    const options: FigureOptionsSource = { ...circuit, key: "figure", value: () => (format ? { ...circuit.value(), format } : circuit.value()) };
    const { bridge, overwrite, protectedPaths } = exportHost();
    const sentence = await exportFigures({ bridge, overwrite, protectedPaths }, {
      title: selection ? "Export selection" : "Export circuit",
      formats: EXPORT_FORMATS.filter((f) => (IMAGE_FORMATS as readonly string[]).includes(f.id)),
      options, count: 1, alt: selection ? "The selection" : "The schematic",
      name: () => withoutCircuitExtension(target.name) + (selection ? " selection" : ""),
      draw: (_index, figure) => schematicFigure(target.model, {
        figure, fonts: { font: settings.imageFont, mathFont: settings.imageMathFont },
        designators: settings.figureDesignators, values: settings.figureValues, only,
      }),
      sections: () => exportSections(store).slice(-1),
    }, { window });
    return { lines: [sentence] };
  }

  async function exportText(name: string, format: string, text: string, cancelled = "Export cancelled."): Promise<ConsoleResult> {
    const result = await exportFiles(exportHost(), [{ name, format: EXPORT_FORMATS.find((f) => f.id === format)!, bytes: () => new TextEncoder().encode(text) }]);
    if (!result) return { lines: [cancelled] };
    return { lines: [`Exported ${writtenNames(result.written)}.`] };
  }

  return { exportImage, exportText };
}
