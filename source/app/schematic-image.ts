// Licensed under the GNU General Public License v2 or later. See LICENSE.
// The schematic as an image: the whole circuit or the selected parts drawn as a technical drawing in the shell's figure
// look (forge-shell's figure-style), which lays out and draws the paper, border, frame and title. The drawing is enlarged
// to fill the frame while its lines and labels keep their size on paper, and is written as PNG or JPEG with its resolution
// recorded in the file (forge-shell's raster-export), or as SVG by drawing it once more into the shell's svgContext.
import type { CircuitElm } from "../engine";
import { effectiveBackground, type FigureOptions, figureTitle } from "forge-shell/app/export-settings";
import { figureCanvas, type FigureFonts, figureFontsReady, type FigureLayout, figureMeasure, figureSizeMm, figureSvg, layoutFigure, titleInk } from "forge-shell/app/figure-style";
import { canvasBytes } from "forge-shell/app/raster-export";
import { svgContext } from "forge-shell/app/svg-context";
import type { TextInk } from "forge-shell/app/text-math";
import { Viewport } from "forge-shell/app/viewport";
import type { ImageFormat } from "./export-formats";
import type { SimulationModel } from "./model";
import { type PlotMode, SchematicRenderer } from "./renderer";
import { plotTheme } from "./theme";

export interface SchematicImageOptions {
  /** The shell's options of a figure, the format included. */
  figure: FigureOptions;
  /** The names of its text and maths fonts. */
  fonts: FigureFonts;
  /** Whether the parts' designators and values are drawn. */
  designators: boolean;
  values: boolean;
  /** Just these parts and wires; null for the whole circuit. */
  only: ReadonlySet<CircuitElm> | null;
}

export interface SchematicImage {
  bytes: Uint8Array;
  /** Its size on paper, in millimetres. */
  width: number;
  height: number;
}

interface Extent { x: number; y: number; w: number; h: number }

/**
 * The figure's layout for a drawing whose extent depends on its scale: labels keep their size on paper, so they take less
 * of a drawing that is enlarged more. The scale is found by laying out anew until it settles.
 */
export function fitDrawing(extentAt: (scale: number) => Extent | null, title: TextInk | null, margin: number): { layout: FigureLayout; extent: Extent; scale: number } | null {
  let scale = 1;
  for (let round = 0; ; round++) {
    const extent = extentAt(scale);
    if (!extent) return null;
    const layout = layoutFigure({ width: extent.w, height: extent.h }, { title, margin });
    const next = layout.content.scale;
    if (Math.abs(next - scale) < 0.001 || round === 8) return { layout, extent, scale: next };
    scale = next;
  }
}

/** Draw the schematic image and encode it. Throws a sentence when there is nothing to draw or it is too large. */
export async function schematicImage(model: SimulationModel, options: SchematicImageOptions): Promise<SchematicImage> {
  const { figure, fonts, only } = options;
  await figureFontsReady(fonts);
  const renderer = new SchematicRenderer(model);
  const plotAt = (scale: number): PlotMode => ({ only, fonts, scale, textSize: figure.textSize, designators: options.designators, values: options.values });
  const look = {
    ...fonts, title: figureTitle(figure).trim(), titlePt: figure.titleSize,
    background: effectiveBackground(figure.background, figure.format), border: figure.border,
  };
  const measureCanvas = document.createElement("canvas").getContext("2d")!;
  const fitted = fitDrawing((scale) => renderer.plotExtent(measureCanvas, plotTheme, plotAt(scale)), titleInk(look), figure.margin);
  if (!fitted) throw new Error(only ? "Select the parts to export first." : "The circuit is empty: there is nothing to export.");

  const { layout, extent, scale } = fitted;
  const drawSchematic = (ctx: CanvasRenderingContext2D) => renderer.draw(ctx, extent.w, extent.h,
    new Viewport(1, -extent.x, -extent.y), plotTheme, null, { marquee: null, handles: false, pointer: null }, plotAt(scale));
  if (figure.format === "svg") {
    const svg = svgContext();
    drawSchematic(svg.ctx);
    return { bytes: new TextEncoder().encode(figureSvg(layout, look, figureMeasure(fonts), svg.svg())), ...figureSizeMm(layout) };
  }
  const canvas = figureCanvas(layout, figure.dpi, look, (ctx) => drawSchematic(ctx as CanvasRenderingContext2D));
  return { bytes: await canvasBytes(canvas, figure.format as Exclude<ImageFormat, "svg">, { quality: figure.quality, dpi: figure.dpi }), ...figureSizeMm(layout) };
}
