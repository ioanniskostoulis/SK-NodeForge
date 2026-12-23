// The Properties section of NodeForge's Inspector as parts: the selected part's editable properties (CircuitJS's Edit dialog),
// its live sliders, its model, its tolerances and the Slider fold. `propertiesSection` is pure data over the model; what a row
// does goes back to the Inspector through `PropertiesContext`.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import type { GroupPart, RowPart, SectionPart } from "forge-shell/app/parts";
import type { PartStep } from "forge-shell/app/properties";
import {
  adjustablePosition, adjustableValue, AudioInputElm, type CircuitElm, DataInputElm, type EditInfo, type EditInput, getEditInfo, PlaceholderElm, setEditInput,
  SpiceMosfetElm, spiceModelKind, type SpiceModelKind, spiceModelOf, spicePolarity, WireElm,
} from "../engine";
import { readValue, si } from "./format";
import { type SimulationModel, type Slider, unitForEditName } from "./model";
import { DEFAULT_TOLERANCES, tolerancePercent, toleranceParams } from "./tolerance";
import { checkPercent, displayName, KIND_LABELS, modelLabel } from "./model-catalog";
import { modelParams } from "./model-params";
import { isDisplaySwitch, presentChoice, presentField, shownFields, takesPower, type FieldPresentation } from "./properties";
import { modelLibrary, saveCustomModel } from "./model-library";
import { configureSlider, removeSlider, sliderFields, sliderFor, sliderNumbers } from "./sliders";
import { buttonsRow, checkRow, type Choice, choiceRow, noteRow, numberRow, showValue, textRow } from "./inspector-rows";

/** The key of the Slider fold, inside Properties. */
const SLIDER_GROUP = "slider-config";
/** The id of the row `focusProperties` puts the focus in: the first one that can be edited. */
export const FIRST_FIELD = "first-field";

/** A slider of the part that moves while the circuit runs or is edited elsewhere: what the Inspector keeps showing in place. */
export interface LiveSlider {
  /** The slider part's id. */
  id: string;
  position(): number;
  /** What its readout says, to tell a change. */
  text(): string;
  /** What was last drawn. */
  shown: string;
}

/** The Slider fold's selection, kept while the part stays selected: which property it is about. */
export interface SliderFold {
  part: CircuitElm | null;
  index: number;
}

/** What the Properties section needs of the Inspector. */
export interface PropertiesContext {
  model: SimulationModel;
  /** A change to the circuit as one undoable step. */
  edit(change: () => void): void;
  /** A change that may be refused (it returns false): a refusal draws the Inspector again, so the row shows the value kept. */
  tryEdit(change: () => boolean): void;
  /** Mark the Inspector as changed and draw it again now. */
  redraw(): void;
  report(kind: "error" | "warning", text: string): void;
  selectNone(): void;
  circuitName(): string;
  /** An undoable slider drag: its end draws the Inspector again (the part's values moved). */
  undo(): { begin(): void; end(): void };
  /** Show a slider part at this position (its readout reads the part, which has just moved). */
  show(id: string, position: number): void;
  /** The sliders this build shows in place; filled by `propertiesSection`. */
  live: LiveSlider[];
  fold: SliderFold;
}

/** Whether a part with a slider of its own, as drawn: when it changes (a pot's type), the section has to be drawn again. */
export const hasPartSlider = (e: CircuitElm | null): boolean => !!e?.partSlider();

/**
 * Properties for what is selected: the circuit's link and the part in its path, the part's rows and the Slider fold; the
 * notes when nothing is selected or the part has nothing to edit. Null for a wire with nothing to edit: its section steps aside.
 */
export function propertiesSection(ctx: PropertiesContext, e: CircuitElm | null): { section: SectionPart | null; first: string | null } {
  const made = (path: readonly PartStep[], rows: readonly RowPart[], groups?: readonly GroupPart[], first: string | null = null) => ({
    section: { key: "properties", title: "Properties", place: "properties", properties: { path }, rows, ...(groups?.length ? { groups } : {}) } satisfies SectionPart,
    first,
  });
  ctx.live = [];
  if (!e) return made([], [noteRow("Nothing selected.")]);
  const { model } = ctx;
  const path: PartStep[] = [
    { label: ctx.circuitName() || "Circuit", select: () => ctx.selectNone() },
    { label: [model.designator(e), model.kindName(e)].filter(Boolean).join(" ") || "Part" },
  ];
  if (e instanceof PlaceholderElm) return made(path, [noteRow("This component is unsupported. Properties are unavailable.")]);
  // its live sliders first: those of the circuit on its properties, and its own (a pot's wiper)
  const rows: RowPart[] = sliderRows(ctx, e);
  // electrical properties next, then display options (symbols, labels); display switches are in the right-click menu
  const display: RowPart[] = [];
  // a diode or MOSFET: one model, CircuitJS's own or one from the library
  const spiceKind = spiceModelKind(e);
  const spice = spiceKind ? spiceModelOf(e) : null;
  for (const [n, ei] of shownFields(e)) {
    const pres = presentField(e, ei, unitForEditName);
    if (isDisplaySwitch(ei, pres)) continue;
    const isModel = ei.kind === "choice" && ei.name === "Model";
    if (spiceKind && isModel) {
      rows.push(...modelRows(ctx, e, spiceKind));
      continue;
    }
    // a transistor on a library or custom model takes its gain from the model's BF
    if (spiceKind === "bjt" && spice && ei.name === "Beta/hFE") continue;
    const row = editRow(ctx, e, n, ei, pres);
    if (!row) continue;
    // a choice that decides which other properties exist (waveform, type) comes first
    if (/^(Waveform|Type)$/.test(pres.label)) rows.unshift(row);
    else (pres.display ? display : rows).push(row);
  }
  // tolerances: this part's own, or its type's default (a library MOSFET's: its model's threshold and gain)
  for (const p of toleranceParams(e)) {
    rows.push(numberRow(p.label, tolerancePercent(e, p), "%", {
      commit: (v) => ctx.tryEdit(() => {
        if (!(v >= 0)) return false;
        const own = { ...(e.tolerance ?? {}) };
        if (v === DEFAULT_TOLERANCES[p.kind]) delete own[p.kind];
        else own[p.kind] = v;
        e.tolerance = Object.keys(own).length ? own : null;
        model.toleranceChanged();
        return true;
      }),
      tip: `Variation from the nominal value (default ± ${DEFAULT_TOLERANCES[p.kind]}%)${model.tolerance.enabled ? "" : ". Enable component variation in Tolerance to apply it"}`,
    }));
  }
  // a library power MOSFET with a thermal model: its heatsink (case to ambient), free air by default
  const freeAir = e instanceof SpiceMosfetElm ? e.freeAirRthca() : null;
  if (e instanceof SpiceMosfetElm && freeAir !== null) {
    rows.push(numberRow("Heatsink", e.heatsink ?? freeAir, "°C/W", {
      commit: (v) => ctx.tryEdit(() => {
        if (!(v > 0)) return false;
        e.heatsink = v === freeAir ? null : v;
        model.toleranceChanged();
        return true;
      }),
      tip: `Thermal resistance from the case to ambient, mounting included (free air: ${showValue(freeAir, "°C/W")})${model.circuit.options.selfHeating ? "" : ". Enable Self-heating in Circuit to apply it"}`,
    }));
  }
  // a part that takes power: counted as the circuit's output when marked (the power report)
  if (takesPower(e)) {
    rows.push(checkRow("Load", e.powerLoad, (v) => ctx.edit(() => { e.powerLoad = v; }), "Count this part's power as the circuit's output (power report efficiency)."));
  }
  rows.push(...display);
  const group = sliderGroup(ctx, e);
  // a wire has nothing left to edit here: the section steps aside
  if (!rows.length && !group && e instanceof WireElm) return { section: null, first: null };
  if (!rows.length && !group) rows.push(noteRow("No editable properties."));
  const first = rows.find((row) => focusable(row));
  if (first && first.id === undefined) first.id = FIRST_FIELD;
  return made(path, rows, group ? [group] : [], first?.id ?? null);
}

/** A row a person can put the focus in. */
const focusable = (row: RowPart): boolean => {
  switch (row.part) {
    case "value": return row.spec.editable !== "no" && !row.spec.disabled;
    case "note": case "info": case "buttons": return false;
    default: return true;
  }
};

/** One property field. A number the part would not take is said in Messages. */
function editRow(ctx: PropertiesContext, e: CircuitElm, n: number, ei: EditInfo, pres: FieldPresentation): RowPart | null {
  const tip = pres.hint ?? null;
  const input = (o: Partial<EditInput>): EditInput => ({ value: ei.value, checked: ei.checked, selected: ei.selected, text: ei.text, ...o });
  /** The rows the part shows: when a change alters them (a waveform adds a frequency), the Inspector is drawn again. */
  const shape = () => shownFields(e).map(([i, f]) => `${i}:${f.name}:${f.kind}:${f.kind === "choice" ? f.choices.length : ""}`).join("|");
  /** One undoable change of the part's property; a value the part refused, or rows that came or went, draw the Inspector again. */
  const apply = (o: Partial<EditInput>) => {
    const before = shape();
    let refused = false;
    ctx.edit(() => {
    let err = setEditInput(e, n, input(o)) ?? null;
    // a number the part didn't take (out of its range, not a whole number…): say so, rather than the field just going back to what it was
    if (!err && o.value !== undefined) {
      const back = getEditInfo(e, n);
      if (back && back.name === ei.name && !(Math.abs(back.value - o.value) <= 1e-9 * Math.abs(o.value) + 1e-15)) {
        const why = ei.positive && o.value <= 0 ? ", it must be more than 0" : ei.nonNegative && o.value < 0 ? ", it can't be negative" : "";
        err = `${pres.label}: ${showValue(o.value, pres.unit)} isn't accepted${why} (kept ${showValue(back.value, pres.unit)})`;
      }
    }
    if (err) { refused = true; ctx.report("error", err); }
    });
    if (refused || shape() !== before) ctx.redraw();
  };
  switch (ei.kind) {
    case "check":
      return checkRow(pres.label, ei.checked, (v) => apply({ checked: v }), tip);
    case "choice":
      return ei.choices.length ? choiceRow(pres.label, String(ei.selected), ei.choices.map((c, i): Choice => [String(i), presentChoice(c, ei.name)]), (v) => apply({ selected: Number(v) }), tip) : null;
    case "text":
      return textRow(pres.label, ei.text, (v) => apply({ text: v }), { tip });
    case "textarea":
      return textRow(pres.label, ei.text, (v) => apply({ text: v }), { multiline: true, tip });
    case "file":
      return { part: "file", spec: { label: pres.label, accept: ei.text || null, disabled: false, onPick: (file) => loadPartFile(ctx, e, file), tip } };
    default:
      return numberRow(pres.label, ei.value, pres.unit, { commit: (v) => apply({ value: v }), tip });
  }
}

/** A data or audio file for an input part: read (and decode) it, then hand it over. */
function loadPartFile(ctx: PropertiesContext, e: CircuitElm, file: File): void {
  if (e instanceof DataInputElm) {
    void file.text().then((text) => ctx.edit(() => {
      if (!e.loadData(text, file.name)) ctx.report("error", "Expected one number per line (lines starting with # are comments).");
    }));
  } else if (e instanceof AudioInputElm) {
    file.arrayBuffer()
      .then((buffer) => new AudioContext().decodeAudioData(buffer))
      .then((audio) => ctx.edit(() => e.loadAudio(audio.getChannelData(0), audio.sampleRate, file.name)))
      .catch(() => ctx.report("error", "Couldn't read that audio file."));
  }
}

/** A part's live sliders: the circuit's sliders on its properties, then its own; their readouts follow the part (`LiveSlider`). */
function sliderRows(ctx: PropertiesContext, e: CircuitElm): RowPart[] {
  const { model } = ctx;
  const rows: RowPart[] = [];
  const shown = (id: string, position: () => number, text: () => string) => ctx.live.push({ id, position, text, shown: `${position()}|${text()}` });
  model.sliders.filter((s) => s.elm === e).forEach((s, index) => {
    const id = `circuit-slider-${index}`;
    const field = sliderFields(s.elm).find((f) => f.index === s.adj.editItem);
    const unit = field?.unit ?? "";
    const labels = [
      { value: 0, text: showValue(s.adj.minValue, unit) },
      { value: 100, text: showValue(s.adj.maxValue, unit) },
    ];
    rows.push({
      id, part: "slider",
      spec: {
        label: s.adj.label || "Value", value: s.position, min: 0, max: 100, step: 1, scale: "linear",
        ticks: [{ value: 0, major: true }, { value: 100, major: true }], labels, reset: null,
        // the readout is the part's value: before a drag moves the slider it is the position's own, after it the part's
        format: (position) => (position === s.position ? model.sliderValueText(s) : si(adjustableValue(s.adj, position), unitForEditName(field?.name ?? ""), true)),
        disabled: false, undo: ctx.undo(),
        onChange: (position) => {
          model.setSlider(s, position);
          ctx.show(id, position);
          const live = ctx.live.find((candidate) => candidate.id === id);
          if (live) live.shown = `${live.position()}|${live.text()}`;
        },
        ...(field ? { typeable: true, parse: (text: string) => typedPosition(s, unit, text) } : {}),
      },
    });
    shown(id, () => s.position, () => model.sliderValueText(s));
  });
  const ps = e.partSlider();
  if (ps) {
    rows.push({
      id: "part-slider", part: "slider",
      spec: {
        label: ps.label, value: ps.value, min: 0, max: 100, step: 1, scale: "linear", ticks: [], labels: [], reset: null,
        format: () => e.partSlider()?.valueText ?? "", disabled: false, undo: ctx.undo(),
        onChange: (position) => {
          e.partSlider()?.set(position);
          model.partSliderMoved();
          // (the readout reads the part, which has just moved)
          ctx.show("part-slider", position);
        },
      },
    });
    shown("part-slider", () => e.partSlider()?.value ?? 0, () => e.partSlider()?.valueText ?? "");
  }
  return rows;
}

/** A typed value of a circuit slider, in the part's unit, as the slider's position; null when it is not one or outside the slider. */
function typedPosition(s: Slider, unit: string, text: string): number | null {
  const value = readValue(text, unit);
  if (!Number.isFinite(value) || value < s.adj.minValue || value > s.adj.maxValue) return null;
  return adjustablePosition(s.adj, value);
}

/** Configure a selected part's adjustable property, in a fold at the end of Properties; its live dial is at the top. */
function sliderGroup(ctx: PropertiesContext, e: CircuitElm): GroupPart | null {
  const { model, fold } = ctx;
  const fields = sliderFields(e);
  if (!fields.length) return null;
  if (fold.part !== e || !fields.some((field) => field.index === fold.index)) {
    fold.part = e;
    fold.index = fields[0].index;
  }
  const field = fields.find((candidate) => candidate.index === fold.index)!;
  const slider = sliderFor(model, e, field.index);
  const span = Math.max(Math.abs(field.value), 1e-9);
  const min = slider?.adj.minValue ?? (field.positive ? Math.max(span / 10, Number.MIN_VALUE) : field.nonNegative ? 0 : field.value - span);
  const max = slider?.adj.maxValue ?? (field.value > 0 ? field.value * 2 : field.value + span);
  // what is typed is kept as it is committed (on Enter, or when the field loses focus, before a button is clicked)
  const numbers = [min, max, field.value, slider?.adj.step ?? 0];
  // plain numbers at the six digits the fields show
  const plain = (value: number) => String(Number(value.toPrecision(6)));
  const typed = numbers.map(plain);
  const save = () => {
    let before: ReturnType<SimulationModel["snapshot"]> | null = null;
    try {
      const [lo, hi, value, step] = sliderNumbers(field, typed);
      before = model.snapshot();
      ctx.edit(() => configureSlider(model, e, field, lo, hi, value, step));
      // the slider is there now: its row, and the fold's values
      ctx.redraw();
    } catch (error) {
      if (before) {
        model.restore(before);
        ctx.redraw();
      }
      ctx.report("error", (error as Error).message);
    }
  };
  const remove = () => {
    try {
      ctx.edit(() => removeSlider(model, e, field));
      ctx.redraw();
    } catch (error) { ctx.report("error", (error as Error).message); }
  };
  return {
    key: SLIDER_GROUP, title: "Slider", folded: true,
    rows: [
      choiceRow("Property", String(field.index), fields.map((candidate): Choice => [String(candidate.index), candidate.name]), (value) => { fold.index = Number(value); ctx.redraw(); }),
      ...["Minimum", "Maximum", "Value", "Step"].map((label, index) => numberRow(label, numbers[index], field.unit, { commit: (value) => { typed[index] = plain(value); } })),
      // Add, or Update and Remove: Remove is there only once the part has a slider
      buttonsRow("slider-actions", [{ label: slider ? "Update slider" : "Add slider", onClick: save }, { label: "Remove", hidden: !slider, onClick: remove }], "group"),
    ],
  };
}

/**
 * A diode's, MOSFET's, JFET's or transistor's model: one list: Custom…, which the shell places last, and every model (the library's, CircuitJS's,
 * the circuit's own). On Custom… the part has a model of its own, and its parameters are
 * properties under it, dialled like a resistor's resistance.
 */
function modelRows(ctx: PropertiesContext, e: CircuitElm, kind: SpiceModelKind): RowPart[] {
  const { model } = ctx;
  const part = e as CircuitElm & { modelName: string };
  const pnp = spicePolarity(e);
  const library = modelLibrary.forPart(kind, pnp);
  const circuitJS = modelLibrary.circuitJS(kind, pnp);
  const libName = spiceModelOf(e);
  const custom = model.isCustomModel(e);
  const current = custom ? "custom" : libName ? `lib:${libName}` : `cjs:${part.modelName}`;

  // Custom… (the shell places it last), and the models by manufacturer: CircuitJS's own, Generic (NodeForge's), the makers
  // of imported parts alphabetically, then any without one
  const choices: Choice[] = [["custom", "Custom…"]];
  const groups = new Map<string, [string, string][]>();
  const add = (maker: string | undefined, value: string, text: string) => {
    const k = maker || "Other";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push([value, text]);
  };
  for (const m of circuitJS) add("CircuitJS", `cjs:${m.name}`, displayName(m));
  for (const m of library) add(m.manufacturer, `lib:${m.name}`, displayName(m));
  if (libName && !custom && !library.some((m) => m.name.toLowerCase() === libName.toLowerCase())) {
    add(modelLibrary.describe(libName)?.manufacturer, `lib:${libName}`, modelLabel(libName));
  }
  // the shell's drop-down has no group headings, so a separator divides the makers (the field's tip names the maker)
  const rank = (k: string) => (k === "CircuitJS" ? 0 : k === "Generic" ? 1 : k === "Other" ? 3 : 2);
  for (const k of [...groups.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) {
    choices.push("separator");
    for (const choice of groups.get(k)!.sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }))) choices.push(choice);
  }
  // a model the lists do not hold (one a file named) is still the part's
  if (!choices.some((choice) => choice !== "separator" && choice[0] === current)) choices.push("separator", [current, part.modelName || current]);

  // what the model is and how it was checked
  const entry = custom ? null : libName ? modelLibrary.describe(libName) : circuitJS.find((m) => m.name === part.modelName) ?? null;
  let tip: string | null = null;
  if (entry) {
    const about = [[KIND_LABELS[entry.kind], entry.manufacturer, ...Object.entries(entry.specs).slice(0, 5).map(([k, v]) => `${k} ${v}`)].filter(Boolean).join("\n")];
    if (entry.check) about.push(entry.check.error === null ? `Not checked: ${entry.check.note ?? ""}` : `Matches ngspice within ${checkPercent(entry.check.error)}${entry.check.note ?? ""}`);
    tip = about.join("\n");
  } else if (custom) tip = "Edit this component's model parameters below.";
  const out: RowPart[] = [choiceRow("Model", current, choices, (v) => {
    ctx.edit(() => {
      if (v === "custom") model.useCustomModel(e);
      else if (v.startsWith("cjs:")) model.useCircuitJSModel(e, v.slice(4));
      else model.setSpiceModel(e, v.slice(4));
    });
    // the model decides which parameters there are, and whether they can be dialled
    ctx.redraw();
  }, tip)];

  // the model's parameters: dialled on a custom model, shown greyed out on any other (a subcircuit has none to show)
  const card = model.modelCard(e);
  if (card) {
    for (const p of modelParams(card.type, pnp)) {
      out.push(numberRow(p.label, card.params.get(p.key) ?? p.def, p.unit, {
        commit: (v) => ctx.edit(() => model.setCustomParam(e, p.key, p.zeroIsNone && v === 0 ? null : v)),
        disabled: !custom,
        tip: `SPICE ${p.key.toUpperCase()}${p.zeroIsNone ? " (0: none)" : ""}${custom ? "" : ". Choose Custom… to edit this parameter"}`,
      }));
    }
  }

  // a custom model can be kept: saved to the library under a name, and the part put on it
  if (custom && card) {
    let libraryName = "";
    out.push(
      textRow("Library name", "", (text) => { libraryName = text.trim(); }, { placeholder: "Model name", tip: "Name this custom model to save it to your model library." }),
      buttonsRow("save-model", [{
        label: "Save to library",
        onClick: async () => {
          const problem = await saveCustomModel(card, libraryName);
          if (problem) {
            ctx.report("error", problem);
            return;
          }
          ctx.edit(() => model.setSpiceModel(e, libraryName));
          ctx.redraw();
        },
      }]),
    );
  }
  // its problems and warnings are in the Messages log (and its badge on the schematic)
  return out;
}
