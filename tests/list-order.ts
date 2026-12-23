// The order of every list of choices NodeForge defines (GUIDELINES-CORE.md, Order of a list; OPEN-220): each has its kind
// here, and a natural one is checked in the order it is shown. NodeForge has no list of names of its own: the model list is
// the makers in groups with Custom…, which the shell places last, and fonts are the shell's.
import "./browser-stubs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { listOrderProblems, type ListOrderKind, type SelectChoice } from "forge-shell/app/select-control";
import { CONSOLE_COMMANDS } from "../source/app/commands";
import { RELTOL_CHOICES } from "../source/app/inspector";
import { KIND_LABELS } from "../source/app/model-catalog";

const words = (list: readonly (string | number)[]): SelectChoice[] => list.map((value) => ({ value: String(value), label: String(value) }));
const completions = (name: string) => CONSOLE_COMMANDS.find((entry) => entry.name === name)!.choices!;
/** A percentage's size. */
const size = (value: string): number => Number(value.replace("%", ""));

const LISTS: Readonly<Record<string, readonly [ListOrderKind, readonly SelectChoice[]]>> = {
  "relative tolerance": ["natural", words(RELTOL_CHOICES.map(([value]) => value))],
  "reltol, in the Terminal": ["natural", words(completions("reltol"))],
  "accuracy, in the Terminal": ["natural", words(completions("accuracy").filter((word) => word !== "check"))],
  "model kinds": ["fixed", words(Object.keys(KIND_LABELS))],
  "panel, in the Terminal": ["fixed", words(completions("panel"))],
  "models, in the Terminal": ["fixed", words(completions("models"))],
  "show, in the Terminal": ["fixed", words(completions("show"))],
  "plot, in the Terminal": ["fixed", words(completions("plot"))],
  "scope, in the Terminal": ["fixed", words(completions("scope"))],
};

test("every list of choices of NodeForge is in the order of its kind", () => {
  for (const [name, [kind, choices]] of Object.entries(LISTS)) {
    assert.ok(choices.length > 1, `${name} has choices`);
    assert.deepEqual(listOrderProblems(kind, choices, { numeric: size }), [], name);
  }
});
