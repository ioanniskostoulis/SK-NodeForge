// An open circuit follows its file: a new path and name when it is renamed or moved, unsaved when it is deleted.
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({
  stdin: { contents: 'export { circuitDocuments } from "./source/app/circuit-documents.ts"; export { CircuitDocument } from "./source/app/document.ts";', resolveDir: ".", loader: "ts" },
  bundle: true, platform: "node", format: "esm", write: false, logLevel: "error", keepNames: true,
  define: { "import.meta.url": JSON.stringify("http://localhost/app.js") },
});
const { circuitDocuments, CircuitDocument } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);

const documents = circuitDocuments({ library: { titles: new Map() }, desktop: null });
const doc = new CircuitDocument("", { path: "/a/old.nfg", title: "Old" });

documents.moved(doc, "/b/new.nfg");
assert.deepEqual([doc.path, doc.name, doc.circuitTitle, doc.dirty], ["/b/new.nfg", "new.nfg", null, false]);

documents.moved(doc, null);
assert.deepEqual([doc.path, doc.name, doc.dirty], [null, "new.nfg", true]);

console.log("documents-moved: ok");
