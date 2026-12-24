// The exported image (source/app/schematic-image.ts): what each option of the export window changes in the file, with a
// canvas that records what is drawn on it. The figure's own layout and look are the shell's, and tested there.
import "./browser-stubs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FIGURE_DEFAULTS, FIGURE_OPTION_DEFAULTS, type FigureOptions } from "forge-shell/app/export-settings";
import { FIGURE_PT, FIGURE_STYLE } from "forge-shell/app/figure-style";
import type { CircuitElm } from "../source/engine";
import { SimulationModel } from "../source/app/model";
import { figureDesignator } from "../source/app/renderer";
import { EXPORT_FORMATS, IMAGE_FORMATS } from "../source/app/export-formats";
import { fitDrawing, schematicImage } from "../source/app/schematic-image";
import { circuitFigureOptions, exportSections } from "../source/app/settings-definition";
import { DEFAULTS, restoreSettings, settings, updateSettings } from "../source/app/settings";

interface Drawn { texts: string[]; fonts: string[]; boxes: number[][]; papers: number; widths: Set<number>; type: string; quality: number | undefined; width: number; height: number }
let drawn: Drawn;

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...Array(17).fill(0), 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

/** A canvas that notes its text, boxes, paper and line widths; letters are half as wide as their size. */
function recordingCanvas() {
  const state: Record<string | symbol, unknown> = { font: "10px serif" };
  const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10);
  const own: Record<string, (...args: never[]) => unknown> = {
    measureText: (text: string) => ({ width: text.length * size() / 2, actualBoundingBoxAscent: size() * 0.7, actualBoundingBoxDescent: size() * 0.2 }),
    getTransform: () => new DOMMatrix(),
    getLineDash: () => [],
    fillText: (text: string) => { drawn?.texts.push(text); drawn?.fonts.push(String(state.font)); },
    strokeRect: (...box: number[]) => { drawn.boxes.push(box); },
    fillRect: () => { drawn.papers++; },
    stroke: () => { drawn?.widths.add(Math.round((state.lineWidth as number) * 1000) / 1000); },
  };
  const context = new Proxy(state, { get: (target, key) => (key in own ? own[key as string] : key in target ? target[key] : () => undefined), set: (target, key, value) => { target[key] = value; return true; } });
  return {
    width: 0, height: 0, style: {}, getContext: () => context,
    toBlob(done: (blob: Blob) => void, type: string, quality?: number) {
      Object.assign(drawn, { type, quality, width: this.width, height: this.height });
      done(new Blob([type === "image/jpeg" ? JPEG : PNG], { type }));
    },
  };
}
(document as unknown as { createElement: () => unknown }).createElement = recordingCanvas;

const model = () => new SimulationModel(readFileSync("tests/accuracy/rc.txt", "utf8"));
const part = (m: SimulationModel, name: string) => m.circuit.elements.find((e) => m.designator(e) === name)!;
async function drawImage(figure: Partial<FigureOptions> = {}, more: { designators?: boolean; values?: boolean; only?: (m: SimulationModel) => CircuitElm[] } = {}) {
  const m = model();
  drawn = { texts: [], fonts: [], boxes: [], papers: 0, widths: new Set(), type: "", quality: undefined, width: 0, height: 0 };
  const image = await schematicImage(m, {
    figure: { ...FIGURE_OPTION_DEFAULTS, ...figure }, fonts: { font: DEFAULTS.imageFont, mathFont: DEFAULTS.imageMathFont },
    designators: more.designators ?? true, values: more.values ?? true, only: more.only ? new Set(more.only(m)) : null,
  });
  return { image, drawn };
}
/** The text on the figure, its mathematical letters as plain ones. */
const text = (d: Drawn) => d.texts.join(" ").normalize("NFKC");

test("a designator is set as mathematics, its number a subscript", () => {
  assert.equal(figureDesignator("R1"), "$R_{1}$");
  assert.equal(figureDesignator("SW12"), "$SW_{12}$");
  assert.equal(figureDesignator("Load"), "Load");
});

test("the drawing is laid out anew until its labels have the scale it is drawn at", () => {
  // labels 60 wide on paper beside a drawing 250 wide
  const extentAt = (scale: number) => ({ x: 0, y: 0, w: 250 + 60 / scale, h: 100 });
  const { layout, extent, scale } = fitDrawing(extentAt, null, 3)!;
  assert.ok(scale > 1 && scale <= FIGURE_STYLE.enlarge);
  assert.ok(Math.abs(extent.w - extentAt(scale).w) < 1);
  assert.equal(layout.content.scale, scale);
  assert.equal(fitDrawing(() => null, null, 3), null);
});

test("Format, Resolution and JPEG quality are the file's", async () => {
  const png = await drawImage({ dpi: 300 });
  assert.equal(png.drawn.type, "image/png");
  const jpeg = await drawImage({ format: "jpeg", quality: 75, dpi: 600 });
  assert.equal(jpeg.drawn.type, "image/jpeg");
  assert.equal(jpeg.drawn.quality, 0.75);
  assert.ok(Math.abs(jpeg.drawn.width - 2 * png.drawn.width) <= 2);
  assert.equal(jpeg.image.width, png.image.width);
});

test("SVG is the same figure drawn into the shell's svgContext, with no pixels", async () => {
  const png = await drawImage({ title: "Filter" });
  const svg = await drawImage({ title: "Filter", format: "svg" });
  assert.equal(svg.drawn.type, "", "no canvas is encoded");
  const file = new TextDecoder().decode(svg.image.bytes);
  assert.match(file, /^<svg[\s\S]*<\/svg>\s*$/);
  assert.match(file, /width="[\d.]+mm"/);
  assert.match(file.normalize("NFKC"), /Filter/);
  assert.match(file.normalize("NFKC"), /Ω/);
  assert.match(file, /<path/);
  assert.equal(svg.image.width, png.image.width);
  assert.equal(svg.image.height, png.image.height);
  assert.ok(IMAGE_FORMATS.includes("svg"));
  assert.ok(EXPORT_FORMATS.some((f) => f.id === "svg" && f.extensions.includes("svg")));
});

test("Show title, Title and Title size", async () => {
  const plain = await drawImage({ title: "Filter", showTitle: false });
  assert.doesNotMatch(text(plain.drawn), /Filter/);
  const titled = await drawImage({ title: "Filter" });
  assert.match(text(titled.drawn), /Filter/);
  // a small figure keeps its size: the title takes its room from the frame
  const frameTop = (d: Drawn) => Math.max(...d.boxes.map((box) => box[1]));
  assert.ok(frameTop(titled.drawn) > frameTop(plain.drawn));
  const large = await drawImage({ title: "Filter", titleSize: 20 });
  assert.ok(large.drawn.fonts[large.drawn.texts.indexOf("Filter")].includes(`${20 * FIGURE_PT}px`));
});

test("Margin, Background and Border", async () => {
  const usual = await drawImage();
  const frameLeft = (d: Drawn) => Math.max(...d.boxes.map((box) => box[0]));
  assert.ok(Math.abs(frameLeft((await drawImage({ margin: 10 })).drawn) - (10 * 96) / 25.4) < 1);
  assert.ok(Math.abs(frameLeft(usual.drawn) - (3 * 96) / 25.4) < 1);
  assert.equal((await drawImage({ border: false })).drawn.boxes.length, usual.drawn.boxes.length - 1);
  assert.equal((await drawImage({ background: "transparent" })).drawn.papers, usual.drawn.papers - 1);
  // JPEG has no transparency
  assert.equal((await drawImage({ background: "transparent", format: "jpeg" })).drawn.papers, usual.drawn.papers);
});

test("Show designators and Show values", async () => {
  assert.match(text((await drawImage()).drawn), /R 1 .*Ω/);
  const unnamed = text((await drawImage({}, { designators: false })).drawn);
  assert.doesNotMatch(unnamed, /\bR\b/);
  assert.match(unnamed, /Ω/);
  const unvalued = text((await drawImage({}, { values: false })).drawn);
  assert.match(unvalued, /R 1/);
  assert.doesNotMatch(unvalued, /Ω/);
});

test("the title is 11 pt and designators and values 10 pt on paper, whatever the drawing's scale", async () => {
  const { drawn: d } = await drawImage({ title: "Filter" }, { only: (m) => [part(m, "R1")] });
  const pt = (piece: string, scale = 1) => {
    const px = Number(/([\d.]+)px/.exec(d.fonts[d.texts.findIndex((t) => t.normalize("NFKC").includes(piece))])![1]);
    return Math.round((px * scale) / FIGURE_PT * 1000) / 1000;
  };
  assert.equal(FIGURE_OPTION_DEFAULTS.titleSize, FIGURE_STYLE.titlePt);
  assert.equal(pt("Filter"), 11);
  // a small drawing is enlarged as far as the figure allows, its labels drawn smaller by as much
  assert.equal(pt("R", FIGURE_STYLE.enlarge), FIGURE_STYLE.textPt);
  assert.equal(pt("Ω", FIGURE_STYLE.enlarge), FIGURE_STYLE.textPt);
  assert.equal(FIGURE_STYLE.textPt, 10);
});

test("a selection draws only its parts, and nothing selected is refused", async () => {
  const one = text((await drawImage({}, { only: (m) => [part(m, "R1")] })).drawn);
  assert.match(one, /R 1/);
  assert.doesNotMatch(one, /C 1/);
  await assert.rejects(drawImage({}, { only: () => [] }), /Select the parts to export first\./);
});

test("wires have the figure's line and outlines its heavier one, whatever the drawing's scale", async () => {
  const { drawn: d } = await drawImage({}, { only: (m) => [part(m, "R1")] });
  // a small drawing is enlarged as far as the figure allows
  const at = (pt: number) => Math.round((pt * FIGURE_PT * 1000) / FIGURE_STYLE.enlarge) / 1000;
  assert.deepEqual([...d.widths].sort((a, b) => a - b), [at(FIGURE_STYLE.linePt), at(FIGURE_STYLE.outlinePt)]);
});

test("the export window has the shell's options and then the circuit's, and keeps what is chosen with the circuit", () => {
  let kept: Partial<FigureOptions> = {};
  const store = { stored: () => kept, store: (changed: Partial<FigureOptions>) => { kept = changed; } };
  const sections = exportSections(store);
  assert.deepEqual(sections.map((section) => section.title), ["File", "Title", "Figure", "Circuit"]);
  const rows = sections.flatMap((section) => section.rows) as unknown as { key: string; set(value: unknown): void }[];
  rows.find((row) => row.key === "figure-border")!.set(false);
  rows.find((row) => row.key === "figure-values")!.set(false);
  assert.deepEqual(kept, { border: false });
  assert.equal(circuitFigureOptions(store).value().border, false);
  assert.equal(settings.figureValues, false);
  const again = restoreSettings(JSON.parse(JSON.stringify(settings)));
  assert.equal(again.figureValues, false);
  updateSettings({ figureValues: true });
});

test("a circuit's export starts from Settings › Export, and a later change there reaches what the circuit did not change", () => {
  const kept: Partial<FigureOptions> = { dpi: 600 };
  const options = circuitFigureOptions({ stored: () => kept, store: () => {} });
  updateSettings({ figureDefaults: { ...DEFAULTS.figureDefaults, format: "jpeg", dpi: 150 } });
  assert.equal(options.value().format, "jpeg");
  assert.equal(options.value().dpi, 600);
  updateSettings({ figureDefaults: DEFAULTS.figureDefaults });
});

test("a circuit's figure has no title until one is asked for, and Show title set back to off is forgotten", () => {
  let kept: Partial<FigureOptions> = {};
  const store = { stored: () => kept, store: (changed: Partial<FigureOptions>) => { kept = changed; } };
  const options = circuitFigureOptions(store);
  assert.equal(options.value().showTitle, false);
  assert.equal(options.defaults!.showTitle, false);
  options.set({ showTitle: true });
  assert.deepEqual(kept, { showTitle: true });
  options.set({ showTitle: false });
  assert.deepEqual(kept, {});
  // an empty Title shows None, the shell's own placeholder (DEF-188); the circuit sets none of its own
  const title = exportSections(store).flatMap((section) => section.rows).find((row) => "key" in row && row.key === "figure-title") as { placeholder?: string };
  assert.equal(title.placeholder, "None");
});

test("the options of an earlier version give the defaults, and a wrong one takes its default", () => {
  const { figureDefaults } = restoreSettings({ imageFormat: "jpeg", imageDpi: 600, imageJpegQuality: 80, imageTitleShown: true, imageTitle: "Old", imageTitlePt: 14 });
  assert.deepEqual(figureDefaults, { format: "jpeg", dpi: 600, quality: 80 });
  assert.deepEqual(restoreSettings({ figure: { format: "png", dpi: 300, border: false } }).figureDefaults, { ...FIGURE_DEFAULTS, format: "png", dpi: 300 });
  assert.deepEqual(restoreSettings({ figure: { format: "gif", margin: -4 } }).figureDefaults, FIGURE_DEFAULTS);
});
