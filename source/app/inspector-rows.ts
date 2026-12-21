// The rows of NodeForge's Inspector as parts: the one place that says how a number, a check, a drop-down, a text field and
// a button row are stated to the shell (forge-shell's `RowPart`). The Inspector (inspector.ts, inspector-properties.ts)
// only decides which rows exist and what they do.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import type { ButtonSpec } from "forge-shell/app/controls";
import type { LucideIconName } from "forge-shell/app/lucide-icons";
import type { RowPart } from "forge-shell/app/parts";
import { si } from "./format";

/** Units already scaled, or compound: shown as plain numbers (no SI prefix). */
const PLAIN_UNITS = /^(%|°|°C|°C\/W|nm|Ah|V\/µs|V\/ns|kg·m²|N·m\/A|N·m·s|µm²\/V·s|A\/V²|1\/V)$/;

/** A value as a field shows it: SI prefix and unit ("300 nF"), or a plain number and unit ("45°"). */
export function showValue(value: number, unit: string): string {
  if (!PLAIN_UNITS.test(unit)) return si(value, unit, true, 6);
  return `${+value.toPrecision(6)}${unit === "%" || unit === "°" ? "" : " "}${unit}`;
}

/** The step of Up and Down in a number row: a tenth of the value's decade (1 kΩ steps 100 Ω), 1 for 0. */
const decadeStep = (value: number): number => {
  const size = Math.abs(value);
  return size > 0 && Number.isFinite(size) ? 10 ** (Math.floor(Math.log10(size)) - 1) : 1;
};

export interface NumberOptions {
  /** The new value, read and valid. */
  commit(value: number): void;
  tip?: string | null;
  /** A parameter that is shown but cannot be dialled (a library model's). */
  disabled?: boolean;
  /** How the value is written, where it is not an SI number of `unit` (a temperature in the app's unit, a whole number). */
  show?(value: number): string;
  /** How typed text is read, NaN when it is not a number; by default the shell reads it (prefixes and a typed unit). */
  read?(text: string): number;
  /** What a refused entry asks for, after "Invalid <label>." (default: a number in the unit). */
  expects?: string;
  /** Up and Down's step; a tenth of the value's decade by default. */
  step?: number;
  id?: string;
}

/**
 * A number in a row: its value written with its unit and engineering prefix ("2.2 kΩ", "5 µs"), typed in place ("10u" works),
 * Up and Down stepping it, and a refusal saying why in Messages ("Invalid resistance. Enter a number in Ω.").
 *
 * Every number of the Inspector is made here, so that how a number row is stated lives in this one function: it is a `value`
 * row of type number+unit (number when there is no unit), editable "step" (forge-shell 2.7.22, DEF-119).
 */
export function numberRow(label: string, value: number, unit: string, options: NumberOptions): RowPart {
  const show = options.show ?? ((v: number) => showValue(v, unit));
  // The shell reads and refuses typed numbers (`prefixes`, OPEN-181); `read` stays only for a value the shell has no unit for.
  const read = options.read;
  const parse = read ? (text: string): number | null => {
    const number = read(text);
    return Number.isFinite(number) ? number : null;
  } : undefined;
  const expects = options.expects ?? `Enter a number${unit ? ` in ${unit}` : ""}.`;
  return {
    ...(options.id ? { id: options.id } : {}),
    part: "value",
    spec: {
      label, type: unit ? "number+unit" : "number", value, unit: unit || null, editable: "step", step: options.step ?? decadeStep(value),
      width: "fill", disabled: options.disabled ?? false, tip: options.tip ?? null,
      onCommit: (next) => { options.commit(Number(next)); return true; },
      ...(parse ? { parse, reason: (text: string) => (parse(text) === null ? `Invalid ${label.toLowerCase()}. ${expects}` : null) } : { prefixes: true }),
      shownText: (v) => show(Number(v)), editText: (v) => show(Number(v)),
    },
  };
}

/** A checkbox. */
export function checkRow(label: string, checked: boolean, onChange: (checked: boolean) => void, tip: string | null = null, id?: string): RowPart {
  return { ...(id ? { id } : {}), part: "check", spec: { label, checked, disabled: false, tip, onChange } };
}

/** One choice of a drop-down: `[value, label]`, or a separator. */
export type Choice = readonly [value: string, label: string] | "separator";

/** A drop-down; its value is always one of the choices (the first when the given one is not). */
export function choiceRow(label: string, value: string, choices: readonly Choice[], onChange: (value: string) => void, tip: string | null = null): RowPart {
  const first = choices.find((choice): choice is readonly [string, string] => choice !== "separator");
  const shown = choices.some((choice) => choice !== "separator" && choice[0] === value) ? value : first?.[0] ?? value;
  return {
    part: "dropdown", row: { label, width: "fill", disabled: false, tip },
    spec: {
      label, value: shown, disabled: false, onChange,
      choices: choices.map((choice) => (choice === "separator" ? { type: "separator" as const } : { type: "choice" as const, value: choice[0], label: choice[1], colours: [] })),
    },
  };
}

/** A text field, or a text area of several lines. */
export function textRow(label: string, value: string, onCommit: (value: string) => void, extra: { multiline?: boolean; placeholder?: string; tip?: string | null } = {}): RowPart {
  return {
    part: "text",
    spec: {
      label, type: "text", value, width: "fill", disabled: false, validate: () => true, onCommit: (text) => onCommit(String(text)),
      ...(extra.multiline ? { multiline: true } : {}), ...(extra.placeholder ? { placeholder: extra.placeholder } : {}), ...(extra.tip ? { tip: extra.tip } : {}),
    },
  };
}

/** A quiet note in place of a section's rows. */
export function noteRow(text: string): RowPart {
  return { part: "note", spec: { kind: "empty", text } };
}

/** A read-only value. */
export function readRow(label: string, value: string, id?: string): RowPart {
  return { ...(id ? { id } : {}), part: "value", spec: { label, type: "text", value, unit: null, editable: "no", step: null, width: null, disabled: false, tip: null, onCommit: null } };
}

export interface ButtonAction {
  label: string;
  icon?: LucideIconName;
  primary?: boolean;
  disabled?: boolean;
  /** The label while the button waits for something. */
  busy?: string | null;
  tip?: string | null;
  /** Drawn hidden (`ButtonSpec.hidden`); the row keeps its place for it. */
  hidden?: boolean;
  onClick(): void;
}

/** One to three buttons in a row; `width` "group" inside a group. */
export function buttonsRow(id: string | undefined, actions: readonly ButtonAction[], width: "full" | "group" = "full"): RowPart {
  const count = actions.length as 1 | 2 | 3;
  return {
    ...(id ? { id } : {}), part: "buttons",
    buttons: actions.map((action, index): ButtonSpec => ({
      label: action.label, icon: action.icon ?? null, kind: action.primary ? "primary" : "button", disabled: action.disabled ?? false, busy: action.busy ?? null,
      ...(action.tip ? { tip: action.tip } : {}),
      ...(action.hidden ? { hidden: true } : {}),
      row: [count, (index + 1) as 1 | 2 | 3], width, onClick: action.onClick,
    })),
  };
}
