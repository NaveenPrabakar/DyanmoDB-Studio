import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { once } from "node:events";
import type { DatabaseAdapter } from "@nosql-studio/database-core";
import type { ExportFormat, ExportRequest, ImportPreview, Item, JobStatus, UploadInfo } from "@nosql-studio/shared-types";

// Exports and imports run as background jobs that stream through temp files, so big tables never sit in memory.
const dir = path.join(os.tmpdir(), "nosql-studio");
const ensureDir = () => fs.mkdirSync(dir, { recursive: true });
const sweep = () => { // temp files older than 6 hours go away
  try { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (Date.now() - fs.statSync(p).mtimeMs > 6 * 3600_000) fs.rmSync(p, { force: true }); } } catch { /* nothing to sweep */ }
};

/** Finished exports are kept for downloading, then removed after 6 hours. */
export const startSweeper = () => { ensureDir(); sweep(); setInterval(sweep, 30 * 60_000).unref(); };

interface Job { status: JobStatus; abort: AbortController; file?: string; onDone?: (s: JobStatus) => void }
interface Upload { path: string; name: string; size: number; temp: boolean }
const jobs = new Map<string, Job>();
const uploads = new Map<string, Upload>();
const CANCELLED = "cancelled";

// Destroying a stream with a write in flight emits 'error'. Unhandled, that would crash the whole process.
const openOut = (file: string) => { const ws = fs.createWriteStream(file); ws.on("error", () => {}); return ws; };
const write = async (ws: fs.WriteStream, s: string) => { if (!ws.write(s)) await once(ws, "drain"); };
const closeStream = (ws: fs.WriteStream) => new Promise<void>((res, rej) => { ws.once("error", rej); ws.end(() => res()); });
const safeName = (s: string) => s.replace(/[^\w.-]+/g, "_").slice(0, 80) || "export";

function finish(job: Job, err?: unknown) {
  const s = job.status;
  if (s.endedAt) return; // already finished
  s.endedAt = Date.now();
  if (!err) s.state = "done";
  else {
    const msg = err instanceof Error ? err.message : String(err);
    if (job.abort.signal.aborted || msg === CANCELLED) s.state = "cancelled";
    else { s.state = "error"; s.error = msg; }
  }
  try { job.onDone?.({ ...s }); } catch { /* a failing hook must never break a job */ }
}
const newJob = (kind: JobStatus["kind"], fileName?: string): Job => {
  ensureDir(); sweep();
  const job: Job = { status: { id: crypto.randomUUID(), kind, state: "running", rows: 0, failed: 0, bytes: 0, capacity: 0, fileName, startedAt: Date.now() }, abort: new AbortController() };
  jobs.set(job.status.id, job);
  return job;
};

export function getJob(id: string): JobStatus {
  const j = jobs.get(id);
  if (!j) throw new Error("Unknown job (it may have expired)");
  return { ...j.status };
}
export function cancelJob(id: string) { jobs.get(id)?.abort.abort(); }

// ---------------- export ----------------
const csvCell = (s: string) => (/[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const cellValue = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

export function startExport(adapter: DatabaseAdapter, req: ExportRequest): JobStatus {
  const ext = req.format === "csv" ? "csv" : req.format === "json" ? "json" : "jsonl";
  const job = newJob("export", `${safeName(req.name)}.${ext}`);
  runExport(adapter, req, job).catch((e) => finish(job, e));
  return { ...job.status };
}

async function runExport(adapter: DatabaseAdapter, req: ExportRequest, job: Job) {
  const { status, abort } = job;
  const spool = path.join(dir, `${status.id}.spool`);
  const out = path.join(dir, `${status.id}.out`);
  const columns = new Set<string>();
  const ws = openOut(spool);
  try {
    let startKey: Item | undefined;
    let token: string | undefined;
    const max = req.maxRows ?? Infinity;
    for (;;) {
      if (abort.signal.aborted) throw new Error(CANCELLED);
      let items: Item[]; let more: boolean; let cu = 0;
      if (req.source.kind === "query") {
        const p = await adapter.queryItems({ ...req.source.request, limit: 1000, startKey });
        items = p.items; startKey = p.lastKey ?? undefined; more = !!p.lastKey; cu = p.consumedCapacity ?? 0;
      } else {
        const r = await adapter.executeStatement({ statement: req.source.statement, parameters: req.source.parameters, limit: 1000, nextToken: token });
        items = r.items; token = r.nextToken ?? undefined; more = !!r.nextToken; cu = r.consumedCapacity ?? 0;
      }
      status.capacity = (status.capacity ?? 0) + cu;
      for (const item of items.slice(0, max - status.rows)) {
        const line = JSON.stringify(item) + "\n";
        await write(ws, line);
        if (req.format === "csv") for (const k of Object.keys(item)) columns.add(k);
        status.rows++; status.bytes += line.length;
      }
      if (!more || status.rows >= max) break;
    }
    await closeStream(ws);
    await finalize(req.format, columns, spool, out, abort.signal);
    status.bytes = (await fsp.stat(out)).size;
    job.file = out;
    finish(job);
  } catch (e) {
    ws.destroy();
    fsp.rm(out, { force: true }).catch(() => {});
    finish(job, e);
  } finally {
    fsp.rm(spool, { force: true }).catch(() => {});
  }
}

/** Turns the JSON-lines spool into the requested format. CSV needs every column up front, hence the spool. */
async function finalize(format: ExportFormat, columns: Set<string>, spool: string, out: string, signal: AbortSignal) {
  if (format === "jsonl") return fsp.rename(spool, out);
  const ws = openOut(out);
  const rl = readline.createInterface({ input: fs.createReadStream(spool, { encoding: "utf8" }), crlfDelay: Infinity });
  const cols = [...columns];
  await write(ws, format === "json" ? "[\n" : cols.map(csvCell).join(",") + "\r\n");
  let first = true;
  for await (const line of rl) {
    if (!line) continue;
    if (signal.aborted) { rl.close(); ws.destroy(); throw new Error(CANCELLED); }
    if (format === "json") { await write(ws, (first ? "" : ",\n") + line); first = false; }
    else { const row = JSON.parse(line) as Item; await write(ws, cols.map((c) => csvCell(cellValue(row[c]))).join(",") + "\r\n"); }
  }
  if (format === "json") await write(ws, "\n]\n");
  await closeStream(ws);
}

export function exportFile(jobId: string): { path: string; fileName: string } {
  const j = jobs.get(jobId);
  if (!j || j.status.kind !== "export" || j.status.state !== "done" || !j.file) throw new Error("This export isn't ready (or has expired)");
  return { path: j.file, fileName: j.status.fileName ?? "export" };
}

// ---------------- import ----------------
export function newUploadPath(): { uploadId: string; path: string } {
  ensureDir(); sweep();
  const uploadId = crypto.randomUUID();
  return { uploadId, path: path.join(dir, `${uploadId}.upload`) };
}
export function registerUpload(uploadId: string, file: string, name: string, size: number, temp: boolean): UploadInfo {
  uploads.set(uploadId, { path: file, name, size, temp });
  return { uploadId, name, size };
}
export function registerLocalFile(file: string): UploadInfo { // desktop: the file stays where it is
  return registerUpload(crypto.randomUUID(), file, path.basename(file), fs.statSync(file).size, false);
}
const getUpload = (id: string) => {
  const u = uploads.get(id);
  if (!u) throw new Error("Upload not found. Choose the file again.");
  return u;
};

/** Yields the text of each top-level {...} object in a JSON array or a JSON-lines file, without loading the file. */
async function* readObjects(file: string): AsyncGenerator<string> {
  let depth = 0, inStr = false, esc = false, buf = "";
  for await (const chunk of fs.createReadStream(file, { encoding: "utf8" }) as AsyncIterable<string>) {
    let start = depth > 0 ? 0 : -1;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];
      if (depth === 0) { if (ch === "{") { depth = 1; start = i; inStr = false; esc = false; } continue; }
      if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) { buf += chunk.slice(start, i + 1); yield buf; buf = ""; start = -1; }
    }
    if (depth > 0) buf += chunk.slice(start);
  }
  if (depth > 0) throw new Error("The file ends in the middle of an item (is it truncated?)");
}

function parseItem(text: string, keyNames: string[]): { item: Item } | { error: string } {
  let v: unknown;
  try { v = JSON.parse(text); } catch (e) { return { error: `invalid JSON (${(e as Error).message})` }; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "not a JSON object" };
  const item = v as Item;
  const missing = keyNames.filter((k) => item[k] === undefined || item[k] === null);
  return missing.length ? { error: `missing key attribute(s): ${missing.join(", ")}` } : { item };
}

async function detectFormat(file: string): Promise<"json" | "jsonl"> {
  const fh = await fsp.open(file, "r");
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(65536), 0, 65536, 0);
    return buffer.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, "").trimStart().startsWith("[") ? "json" : "jsonl";
  } finally { await fh.close(); }
}

export async function previewImport(uploadId: string, keyNames: string[]): Promise<ImportPreview> {
  const up = getUpload(uploadId);
  const sample: Item[] = []; const problems: string[] = [];
  let checked = 0, invalid = 0, truncated = false;
  try {
    for await (const text of readObjects(up.path)) {
      if (checked >= 10_000) { truncated = true; break; } // preview looks at the first 10k items only
      checked++;
      const r = parseItem(text, keyNames);
      if ("error" in r) { invalid++; if (problems.length < 5) problems.push(`Item ${checked}: ${r.error}`); }
      else if (sample.length < 5) sample.push(r.item);
    }
  } catch (e) { invalid++; problems.push(e instanceof Error ? e.message : String(e)); }
  return { format: await detectFormat(up.path), sample, checked, invalid, problems, truncated };
}

export function startImport(adapter: DatabaseAdapter, table: string, keyNames: string[], uploadId: string, onDone?: (s: JobStatus) => void): JobStatus {
  const up = getUpload(uploadId);
  const job = newJob("import", up.name);
  job.onDone = onDone;
  runImport(adapter, table, keyNames, up, job).catch((e) => finish(job, e));
  return { ...job.status };
}

async function runImport(adapter: DatabaseAdapter, table: string, keyNames: string[], up: Upload, job: Job) {
  const { status, abort } = job;
  let batch: Item[] = [];
  const flush = async () => {
    if (!batch.length) return;
    const r = await adapter.batchPut(table, batch, keyNames);
    status.rows += r.written; status.failed += r.failed;
    if (r.firstError) status.note ??= r.firstError;
    batch = [];
  };
  try {
    let n = 0;
    for await (const text of readObjects(up.path)) {
      if (abort.signal.aborted) throw new Error(CANCELLED);
      n++;
      const r = parseItem(text, keyNames);
      if ("error" in r) { status.failed++; status.note ??= `Item ${n}: ${r.error}`; continue; }
      batch.push(r.item);
      if (batch.length === 25) await flush(); // BatchWriteItem takes 25 at a time
    }
    await flush();
    finish(job);
  } catch (e) {
    // Items already read are valid, so don't lose the partial batch unless the user cancelled.
    if (!abort.signal.aborted && !(e instanceof Error && e.message === CANCELLED)) await flush().catch(() => {});
    finish(job, e);
  } finally {
    if (up.temp) fsp.rm(up.path, { force: true }).catch(() => {});
  }
}
