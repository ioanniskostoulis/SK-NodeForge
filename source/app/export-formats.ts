// The formats NodeForge exports besides its circuit file (.nfg, written only by Save), shared by the page and the
// main process's export IPC (forge-shell's exportFiles and registerExportIpc).
// Licensed under the GNU General Public License v2 or later. See LICENSE.
import type { ExportFormat } from "forge-shell/app/export-plan";

export type ImageFormat = "png" | "jpeg" | "svg";
/** The formats a schematic is drawn in: pictures in pixels, and SVG drawn once more into the shell's svgContext. */
export const IMAGE_FORMATS: readonly ImageFormat[] = ["png", "jpeg", "svg"];
/** The media type of an image format, for its preview. */
export const imageMime = (format: string): string => (format === "svg" ? "image/svg+xml" : `image/${format}`);

export const EXPORT_FORMATS: ExportFormat[] = [
  { id: "xml", name: "CircuitJS XML", extensions: ["xml"], mime: "application/xml" },
  { id: "txt", name: "CircuitJS Text", extensions: ["txt"], mime: "text/plain" },
  { id: "spice", name: "SPICE netlist", extensions: ["cir"], mime: "text/plain" },
  { id: "csv", name: "CSV data", extensions: ["csv"], mime: "text/csv" },
  { id: "png", name: "PNG image", extensions: ["png"], mime: "image/png" },
  { id: "jpeg", name: "JPEG image", extensions: ["jpg", "jpeg"], mime: "image/jpeg" },
  { id: "svg", name: "SVG image", extensions: ["svg"], mime: "image/svg+xml" },
];
