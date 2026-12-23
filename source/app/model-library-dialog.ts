// The Model library window: browse the models (built-in and the user's), import SPICE model files
// or a link to one, and check models against ngspice.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { createButton } from "forge-shell/app/builders";
import { createCheckbox, createDropDown, createNote, createTextField } from "forge-shell/app/controls";
import { dateText, numberText } from "forge-shell/app/formats";
import { makeInput } from "forge-shell/app/inputs";
import { textField } from "forge-shell/app/text-field";
import { createSelectControl } from "forge-shell/app/select-control";
import { createTable, type PaneTableRow } from "forge-shell/app/table";
import { openBrowserFiles } from "forge-shell/app/file-open";
import { openDialog } from "forge-shell/app/dialogs";
import { desktop } from "./bridge";
import { checkPercent, displayName, findModels, KIND_LABELS, type LibraryModel, type ModelKind } from "./model-catalog";
import { MAKER_MODELS } from "./maker-models";
import { modelLibrary } from "./model-library";

/** Models being checked against ngspice right now (by name). */
const checking = new Set<string>();

/** Check models against ngspice in the background (desktop), saving each result in the library. */
export async function checkModels(models: LibraryModel[], onDone: () => void): Promise<string | null> {
  if (!desktop) return "Model checks require ngspice in the desktop app.";
  const todo = models.filter((m) => !checking.has(m.name));
  if (!todo.length) return null;
  for (const m of todo) checking.add(m.name);
  onDone();
  try {
    const r = await desktop.models.check(JSON.stringify(todo));
    if ("error" in r) return /ngspice/i.test(r.error) ? r.error : `Couldn't check: ${r.error} (is ngspice installed?)`;
    const date = new Date().toISOString().slice(0, 10);
    for (const res of r.results) await modelLibrary.update(res.name, { check: { error: res.error, date, note: res.note } });
    return null;
  } catch (error) {
    return `Couldn't check: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    for (const m of todo) checking.delete(m.name);
    onDone();
  }
}

const NOTE = "Imported models are stored in your library and circuit files. Check the model licence before sharing.";
const EXTENSIONS = ".lib,.mod,.spi,.sp,.cir,.sub,.model,.txt,.inc,.ckt";

interface Found { name: string; text: string; source?: string }

const div = (className: string, ...children: Node[]) => {
  const e = Object.assign(document.createElement("div"), { className });
  e.append(...children);
  return e;
};

/** The line of a dialog that says what is happening, empty until something does. */
function statusLine() {
  const element = div("models-status");
  return {
    element,
    say(text: string, problem = false) {
      element.replaceChildren(...(text ? [createNote({ kind: problem ? "problem" : "empty", text })] : []));
    },
  };
}

/** Open the Model library window. */
export function openModelLibrary(): void {
  void modelLibrary.load().then(() => showList());
}

// =====================================================================================================================
// LIST                                                                                @anchor model-library-dialog.list
// =====================================================================================================================

let query = "";
let kindFilter: ModelKind | "" = "";

function checkCell(m: LibraryModel) {
  if (checking.has(m.name)) return { text: "checking…", value: -1 };
  if (m.check?.error != null) {
    const error = m.check.error;
    return {
      text: () => `±${checkPercent(error).replace(/\d+(?:\.\d+)?/, (n) => numberText(n))}`, value: error, warning: error > 1,
      tip: `NodeForge and ngspice on the ${KIND_LABELS[m.kind].toLowerCase()} test circuit, worst difference in waveform shape${m.check.note ?? ""}`,
    };
  }
  return m.check ? { text: "not checked", value: -2, warning: true, tip: m.check.note ?? "" } : "";
}

function modelRow(m: LibraryModel): PaneTableRow {
  const date = m.check?.date;
  const specs = () => Object.entries(m.specs).map(([k, v]) => `${k} ${numberText(v)}`).join(", ");
  return { id: m.name, cells: {
    name: { text: displayName(m), tip: [`SPICE name: ${m.name}`, m.source, m.builtIn ? "Built in, so it cannot be removed." : ""].filter(Boolean).join("\n") },
    maker: m.manufacturer ?? "",
    kind: KIND_LABELS[m.kind],
    specs: { text: specs, tip: m.description ?? specs() },
    error: checkCell(m),
    date: date ? { text: () => dateText(new Date(`${date}T00:00:00`)), value: date } : "",
  } };
}

/** The models left by the search and the kind: by manufacturer (Generic first), then kind and name. */
function shownRows(): PaneTableRow[] {
  const q = query.trim().toLowerCase();
  const manufacturer = (m: LibraryModel) => (m.manufacturer === "Generic" ? "" : m.manufacturer ?? "~");
  return modelLibrary.all
    .filter((m) => (!kindFilter || m.kind === kindFilter)
      && (!q || `${m.name} ${displayName(m)} ${m.manufacturer ?? ""} ${m.description ?? ""} ${Object.entries(m.specs).flat().join(" ")}`.toLowerCase().includes(q)))
    .sort((a, b) => manufacturer(a).localeCompare(manufacturer(b)) || a.kind.localeCompare(b.kind) || displayName(a).localeCompare(displayName(b), undefined, { numeric: true }))
    .map(modelRow);
}

/** The library's page. `refresh` redraws the rows and `say` sets the line above them. */
function showList() {
  const status = statusLine();
  const find = (id: string) => modelLibrary.find(id);
  const imported = (id: string) => { const m = find(id); return !!m && !m.builtIn; };
  const note = () => (modelLibrary.all.length ? "No model matches." : "No models. Import a SPICE file (.lib, .mod or .spi).");
  const table = createTable({
    label: "Models", note: note(), rows: shownRows(),
    columns: [
      { key: "name", heading: "Name" }, { key: "maker", heading: "Manufacturer" }, { key: "kind", heading: "Kind" },
      { key: "specs", heading: "Specifications", fill: true }, { key: "error", heading: "Against ngspice", numeric: true }, { key: "date", heading: "Checked" },
    ],
    actions: [
      ...(desktop ? [{
        label: "Check", tip: "Compare this model with ngspice.",
        enabled: (id: string) => imported(id) && !checking.has(id),
        run: (id: string) => {
          const m = find(id);
          if (m) void checkModels([m], refresh).then((err) => err && status.say(err, true));
        },
      }] : []),
      { label: "Remove", enabled: imported, run: (id) => void modelLibrary.remove(id).then(refresh) },
    ],
  });
  const refresh = () => {
    table.setNote(note());
    table.set({ rows: shownRows() });
  };

  const search = makeInput({ type: "search", className: "", label: "Search models", hint: "Search model names, manufacturers and specifications." });
  search.placeholder = "Search models";
  search.value = query;
  search.addEventListener("input", () => {
    query = search.value;
    refresh();
  });
  const kind = createSelectControl({
    label: "Kind", value: kindFilter,
    choices: ([["", "All kinds"], ...Object.entries(KIND_LABELS)] as [string, string][]).map(([value, label]) => ({ value, label })),
    shape: { kind: "fixed", lead: [""] },
    onChange: (value) => {
      kindFilter = value as ModelKind | "";
      refresh();
    },
  });
  const importFile = createButton({ label: "Import file…" });
  importFile.addEventListener("click", () => void importFromFiles((files) => {
    dialog.close("close");
    review(files);
  }));
  const importLink = createButton({ label: "Import from link…" });
  const makers = createButton({ label: "Makers' models…" });
  let leaving = false;
  makers.addEventListener("click", () => {
    dialog.close("close");
    showMakers();
  });
  const bar = div("models-bar", textField(search, { size: "md", width: "fill", text: "ui", icon: null }), kind, importFile, importLink, makers);

  // the address of a model, shown when asked for
  const url = createTextField({
    label: "SPICE model URL", type: "text", value: "", width: "fill", disabled: false, labelHidden: true,
    placeholder: "SPICE model URL", validate: () => true, onCommit: () => {},
  });
  const input = url.element.querySelector("input")!;
  const go = createButton({ label: "Download", primary: true });
  const run = async () => {
    const address = input.value.trim();
    if (!address || leaving) return;
    status.say("Downloading…");
    const got = await download(address);
    if ("error" in got) return status.say(got.error, true);
    status.say("");
    leaving = true;
    dialog.close("close");
    review([{ name: got.name, text: got.text, source: address }]);
  };
  go.addEventListener("click", () => void run());
  const linkRow = div("models-bar", url.element, go);
  linkRow.hidden = true;
  importLink.addEventListener("click", () => {
    linkRow.hidden = false;
    input.focus();
  });

  const dialog = openDialog({
    title: "Model library", detail: NOTE, kind: "info", size: "page",
    body: [bar, linkRow, status.element, table.element], actions: table.actions, initialFocus: search,
    // Return in the address field downloads, as the button does
    keys: (event) => {
      if (event.key !== "Enter" || event.target !== input) return false;
      void run();
      return true;
    },
  });
  return { refresh, say: status.say };
}

/** The manufacturers' models: links only (their terms don't let NodeForge ship them). Closing it goes back to the library. */
function showMakers(): void {
  const status = statusLine();
  let importing = false;
  const find = (id: string) => MAKER_MODELS.find((m) => m.part === id);
  const table = createTable({
    label: "Makers' models", note: "No models.",
    columns: [
      { key: "part", heading: "Part" }, { key: "maker", heading: "Manufacturer" }, { key: "kind", heading: "Kind" },
      { key: "terms", heading: "Terms", fill: true },
    ],
    rows: MAKER_MODELS.map((m) => ({ id: m.part, cells: { part: m.checked ? { text: m.part, tip: m.checked } : m.part, maker: m.maker, kind: m.kind ? KIND_LABELS[m.kind] : "", terms: m.terms } })),
    actions: [
      {
        label: "Import", tip: "Download the model file and import it.",
        enabled: (id) => !!find(id)?.file,
        run: (id) => void (async () => {
          const file = find(id)!.file!;
          status.say("Downloading…");
          const got = await download(file);
          if ("error" in got) return status.say(got.error, true);
          importing = true;
          dialog.close("close");
          review([{ name: got.name, text: got.text, source: file }]);
        })(),
      },
      { label: "Open page", tip: "Open the manufacturer's page.", run: (id) => void window.open(find(id)!.page, "_blank") },
    ],
  });
  const dialog = openDialog({ title: "Makers' models", kind: "info", size: "page", body: [status.element, table.element], actions: table.actions });
  void dialog.closed.then(() => {
    if (!importing) showList();
  });
}

// =====================================================================================================================
// IMPORTING                                                                      @anchor model-library-dialog.importing
// =====================================================================================================================

async function importFromFiles(take: (files: Found[]) => void): Promise<void> {
  const named = (path: string, text: string): Found => {
    const name = path.split(/[\\/]/).pop() ?? path;
    return { name, text, source: name };
  };
  if (desktop) {
    const files = await desktop.models.openFiles();
    if (files.length) take(files.map((f) => named(f.path, f.text)));
    return;
  }
  // the browser edition is told of one file at a time; all are there by the next task
  const picked: File[] = [];
  openBrowserFiles(EXTENSIONS, (file) => {
    if (!picked.length) setTimeout(() => void Promise.all(picked.map(async (f) => named(f.name, await f.text()))).then(take));
    picked.push(file);
  });
}

/** Show what files contain, to choose which models to add and as what; then go back to the library. */
function review(files: Found[]): void {
  const found: { m: LibraryModel; take: boolean }[] = [];
  let skipped = 0;
  for (const f of files) {
    const r = findModels(f.text, f.source);
    skipped += r.skipped.length;
    for (const m of r.models) found.push({ m, take: true });
  }
  if (!found.length) return showList().say(`No supported SPICE models found in ${files.map((f) => f.name).join(", ")}.`, true);
  const rows = div("models-review");
  for (const item of found) {
    const existing = modelLibrary.find(item.m.name);
    const box = createCheckbox({
      label: item.m.name, checked: true, disabled: false,
      onChange: (checked) => {
        item.take = checked;
        dialog.setEnabled("add", found.some((f) => f.take));
      },
    });
    const kind = createDropDown({
      label: `Kind of ${item.m.name}`, value: item.m.kind, disabled: false,
      choices: Object.entries(KIND_LABELS).map(([value, label]) => ({ type: "choice" as const, value, label, colours: [] })),
      shape: { kind: "fixed" },
      onChange: (value) => (item.m.kind = value as ModelKind),
    });
    const specs = [item.m.manufacturer, ...Object.entries(item.m.specs).map(([k, v]) => `${k} ${numberText(v)}`)].filter(Boolean).join(", ");
    const notes = div("models-review-note");
    if (specs) notes.append(createNote({ kind: "empty", text: specs }));
    if (existing) notes.append(createNote({ kind: "problem", text: existing.builtIn ? "Replaces a built-in model." : "Replaces an imported model." }));
    rows.append(box.element, kind, notes);
  }
  const ignored = skipped ? ` (${skipped} line${skipped === 1 ? "" : "s"} not understood, ignored)` : "";
  const dialog = openDialog({
    title: `${found.length} model${found.length === 1 ? "" : "s"} found${ignored}.`, detail: "Choose what to add to the library.",
    body: rows, kind: "pick-add", size: "page",
  });
  void dialog.closed.then(async (answer) => {
    const chosen = answer === "add" ? found.filter((f) => f.take).map((f) => f.m) : [];
    if (!chosen.length) return void showList();
    await modelLibrary.add(chosen);
    const view = showList();
    const added = `Added ${chosen.length} model${chosen.length === 1 ? "" : "s"}`;
    view.say(`${added}.${desktop ? " Checking against ngspice…" : ""}`);
    if (desktop) {
      const err = await checkModels(chosen, view.refresh);
      view.say(err ?? `${added} and checked them against ngspice.`, !!err);
    }
  });
}

/** Download a model file: through the desktop app (no browser restrictions), or fetch on the web. */
async function download(url: string): Promise<{ text: string; name: string } | { error: string }> {
  if (desktop) return desktop.models.download(url);
  try {
    const r = await fetch(url);
    if (!r.ok) return { error: `The server answered ${r.status}` };
    return { text: await r.text(), name: new URL(url).pathname.split("/").pop() || url };
  } catch {
    return { error: "Download failed. Save the file locally, then choose Import file…" };
  }
}
