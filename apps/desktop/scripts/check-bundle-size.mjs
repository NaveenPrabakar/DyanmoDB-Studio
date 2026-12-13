import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const dist = path.resolve("dist");
const manifestPath = path.join(dist, ".vite", "manifest.json");
if (!fs.existsSync(manifestPath)) throw new Error("Vite build manifest is missing.");

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const htmlPath = path.join(dist, "index.html");
if (!fs.existsSync(htmlPath)) throw new Error("The built application HTML is missing.");
const html = fs.readFileSync(htmlPath, "utf8");
const entryFiles = [...html.matchAll(/<script\b(?=[^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+\.js)["'][^>]*>/g)]
  .map(([, src]) => src.replace(/^(?:\.\/|\/)+/, ""));
if (!entryFiles.length) throw new Error("No JavaScript application entry was found in the built HTML.");

const entries = entryFiles.map((file) => Object.entries(manifest).find(([, chunk]) => chunk.isEntry && chunk.file === file));
if (entries.some((entry) => !entry)) throw new Error("An application entry is missing from the Vite build manifest.");

const jsSize = (file) => gzipSync(fs.readFileSync(path.join(dist, file))).byteLength;
const collectStaticFiles = (key, seen = new Set()) => {
  if (seen.has(key)) return seen;
  seen.add(key);
  const chunk = manifest[key];
  if (chunk) for (const imported of chunk.imports ?? []) collectStaticFiles(imported, seen);
  return seen;
};

const initialGzipBytes = entries.reduce((total, [key]) => {
  const files = collectStaticFiles(key);
  return total + [...files].reduce((size, imported) => {
    const file = manifest[imported]?.file;
    return size + (file?.endsWith(".js") ? jsSize(file) : 0);
  }, 0);
}, 0);
const initialFiles = new Set(entries.flatMap(([key]) => [...collectStaticFiles(key)]));
const initialBudget = 450 * 1024;
console.log(`Initial JavaScript (gzip): ${(initialGzipBytes / 1024).toFixed(1)} KiB / ${initialBudget / 1024} KiB`);
if (initialGzipBytes > initialBudget) throw new Error("Initial JavaScript exceeds the 450 KiB gzip budget.");

const editorChunk = Object.entries(manifest).find(([, chunk]) => /\/SqlEditor-[^/]+\.js$/.test(chunk.file));
if (!editorChunk) throw new Error("The SQL editor chunk is missing.");
if (initialFiles.has(editorChunk[0])) throw new Error("The SQL editor must not be statically imported by the application entry.");

const chunkBudget = 900 * 1024;
for (const { file } of Object.values(manifest)) {
  if (!file.endsWith(".js")) continue;
  const bytes = jsSize(file);
  if (bytes > chunkBudget) throw new Error(`JavaScript chunk ${file} exceeds the 900 KiB gzip budget.`);
}
