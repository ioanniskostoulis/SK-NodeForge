// NodeForge's documents for the shell's createApp: opening, saving, closing and recovering circuits.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import type { AppDocuments, DocumentDraft, IncomingFile, SaveReason } from "forge-shell/app/create-app";
import { openBrowserFiles } from "forge-shell/app/file-open";
import { saveDocument } from "forge-shell/app/file-save";
import type { Draft } from "forge-shell/app/saving";
import type { DesktopBridge } from "./bridge";
import { askToSave } from "./dialogs";
import { CircuitDocument } from "./document";
import type { Library } from "./library";
import type { MessageKind } from "./messages";

/** What the documents need from the window around them. */
export interface CircuitDocumentsHost {
  library: Library;
  desktop: DesktopBridge | null;
  /** The version stamped into a saved file's `app` field. */
  version: string;
  /** The open documents. */
  documents(): readonly CircuitDocument[];
  /** Add a further document, for an Open dialog that returned several files. */
  add(doc: CircuitDocument): void;
  /** The answer to something the user just did: the circuit's Messages log and a status flash. */
  note(message: string, kind: MessageKind, doc: CircuitDocument): void;
  /** A document was read from a file or the library: log its load error and warnings. */
  opened(doc: CircuitDocument): void;
  /** Before a save: finish a gesture in progress. */
  beforeSave(): void;
  /** A document is closing: pause its clock, clear its scopes. */
  dispose(doc: CircuitDocument): void;
}

/** Circuit files are saved as .nfg; CircuitJS XML and text are exports. */
export const withoutCircuitExtension = (name: string): string => name.replace(/\.(nfg|txt|xml|circuitjs)$/i, "");

/** What an .nfg file says about itself, brought up to date as it is saved. */
export function stampMeta(d: CircuitDocument, version: string): void {
  const old = d.model.circuit.meta;
  const now = new Date().toISOString();
  const { title, description, author, created, modified: _modified, app: _app, ...rest } = old;
  const kept = title ?? d.circuitTitle;
  d.model.circuit.meta = {
    ...(kept ? { title: kept } : {}), ...(description !== undefined ? { description } : {}), ...(author !== undefined ? { author } : {}),
    created: created ?? now, modified: now, app: version, ...rest,
  };
}

/**
 * Whether a circuit has work to lose, the circuit form of the shell's `hasUnsavedWork`: a saved file while it is
 * dirty, an untitled one only once it has parts, so an untitled circuit emptied again closes without a question.
 */
export function hasWork(d: CircuitDocument): boolean {
  return d.dirty && !!(d.path || d.model.circuit.elements.length);
}

const baseName = (path: string): string => path.split(/[\\/]/).pop()!;

/** The `documents` hooks of NodeForge's window, for createApp. `show` is the window's own. */
export function circuitDocuments(host: CircuitDocumentsHost): Omit<AppDocuments<CircuitDocument>, "show"> {
  const { library, desktop } = host;

  /** Read a document from a file and let the window log what it found. */
  const made = (doc: CircuitDocument): CircuitDocument => {
    host.opened(doc);
    return doc;
  };
  const fromFile = (file: { path: string; text: string }): CircuitDocument => {
    desktop?.addRecentDocument(file.path);
    return made(new CircuitDocument(file.text, { path: file.path, title: library.titles.get(baseName(file.path)) ?? null }));
  };

  async function openPath(path: string): Promise<CircuitDocument | null> {
    try {
      return fromFile(await desktop!.openCircuit(path));
    } catch {
      // the shell keeps Open recent itself
      host.note(`Couldn't open ${baseName(path)}. It was moved or deleted.`, "error", host.documents()[0] ?? CircuitDocument.empty());
      return null;
    }
  }

  async function openDialog(): Promise<CircuitDocument | null> {
    if (desktop) {
      const open = new Set(host.documents().map((d) => d.path).filter((p): p is string => !!p));
      const files = (await desktop.openFileDialog()).filter((f) => !open.has(f.path));
      const [first, ...rest] = files.map(fromFile);
      for (const doc of rest) host.add(doc);
      return first ?? null;
    }
    // a cancelled dialog gives the browser no event, so this promise stays pending then
    return new Promise((resolve) => {
      openBrowserFiles(".nfg,.txt,.xml,.circuitjs,text/plain,application/json", async (file) => {
        resolve(made(new CircuitDocument(await file.text(), { name: file.name, title: library.titles.get(file.name) ?? null })));
      });
    });
  }

  /** Save a tab as an .nfg file; false when cancelled or failed. */
  async function save(doc: CircuitDocument, as: boolean, reason: SaveReason = "save"): Promise<boolean> {
    const saved = await saveDocument({
      document: doc, as, extension: "nfg", mimeType: "application/json",
      stripExtension: withoutCircuitExtension,
      beforeSave: host.beforeSave,
      prepare: (d) => stampMeta(d, host.version),
      serialize: (d) => d.model.serialize("nfg"),
      nativeFormat: "nfg",
      unsupportedMessage: "This circuit has parts that only CircuitJS text can keep. Export it with export txt.",
      // an autosave reports only a failure
      report: (message, kind, d) => { if (reason !== "autosave" || kind !== "info") host.note(message, kind, d); },
      afterSave: () => {},
      desktop: desktop ?? undefined,
    });
    if (saved && doc.path) desktop?.addRecentDocument(doc.path);
    return saved;
  }

  return {
    create: () => CircuitDocument.empty(host.documents()),

    open: (path) => (path && desktop ? openPath(path) : openDialog()),

    save: async (doc, as, reason) => { await save(doc, as, reason); },

    moved(doc, path) {
      doc.path = path;
      if (path) {
        doc.name = baseName(path);
        doc.circuitTitle = null;
      } else doc.dirty = true;
    },

    async close(doc) {
      if (hasWork(doc)) {
        const choice = await askToSave(doc.name);
        if (choice === "cancel") return false;
        if (choice === "save" && !await save(doc, false, "save")) return false;
      }
      host.dispose(doc);
      return true;
    },

    // an untitled or CircuitJS-file circuit is left to recovery
    canAutosave: (d) => !!desktop && d.dirty && !!d.path && /\.nfg$/i.test(d.path),

    hasWork,

    draft: (d): DocumentDraft | null => hasWork(d) ? { name: d.name, path: d.path, text: d.model.serialize("nfg").text } : null,

    restore(draft: Draft) {
      const doc = new CircuitDocument(draft.text, { path: draft.path, name: draft.name });
      doc.dirty = true;
      return made(doc);
    },

    async openFile(file: IncomingFile) {
      const text = await file.text();
      if (file.path) desktop?.addRecentDocument(file.path);
      // a file opened from disk is named by its path, as the Open dialog does
      return made(new CircuitDocument(text, file.path
        ? { path: file.path, title: library.titles.get(baseName(file.path)) ?? null }
        : { name: file.name, title: library.titles.get(file.name) ?? null }));
    },

    // ".nfg" is the profile's own extension
    accept: [".txt", ".xml", ".circuitjs"],
  };
}
