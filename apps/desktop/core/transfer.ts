import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { once } from "node:events";
import type { DatabaseAdapter } from "@nosql-studio/database-core";
import type { ExportFormat, ExportRequest, ImportPreview, Item, JobStatus, UploadInfo } from "@nosql-studio/shared-types";
import { decodeBsonDocument, encodeBsonDocument, encodePartiqlInsert, parsePartiqlInsert } from "./transfer-formats";
import { BSON } from "mongodb";
import { mongoJson, mongoPreview, readMongoRecords } from "./mongo-transfer-formats";

// Exports and imports run as background jobs that stream through temp files, so big tables never sit in memory.
const dir = path.join(os.tmpdir(), "nosql-studio");
const ensureDir = () => fs.mkdirSync(dir, { recursive: true });
const DEFAULT_RETENTION_MS = 6 * 3600_000;

const transferRetentionMs = () => {
  const ms = Number(process.env.TRANSFER_RETENTION_MS);
  if (Number.isFinite(ms) && ms > 0) return ms;
  const hours = Number(process.env.TRANSFER_RETENTION_HOURS);
  if (Number.isFinite(hours) && hours > 0) return hours * 3600_000;
  return DEFAULT_RETENTION_MS;
};

interface Job { status: JobStatus; abort: AbortController; file?: string; onDone?: (s: JobStatus) => void }
interface Upload { path: string; name: string; size: number; temp: boolean; createdAt: number }
const jobs = new Map<string, Job>();
const uploads = new Map<string, Upload>();
const CANCELLED = "cancelled";

/** Removes expired in-memory records and their temporary files alongside old disk files. */
export const sweepTransferRecords = (now = Date.now(), retentionMs = transferRetentionMs()) => {
  ensureDir();

  for (const [id, job] of jobs) {
    if (job.status.endedAt && now - job.status.endedAt >= retentionMs) {
      if (job.file) fs.rmSync(job.file, { force: true });
      jobs.delete(id);
    }
  }

  for (const [id, upload] of uploads) {
    if (now - upload.createdAt >= retentionMs) {
      if (upload.temp) fs.rmSync(upload.path, { force: true });
      uploads.delete(id);
    }
  }

  try {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (now - fs.statSync(p).mtimeMs >= retentionMs) fs.rmSync(p, { force: true });
    }
  } catch { /* nothing to sweep */ }
};

/** Finished exports and uploads expire after six hours by default. */
export const startSweeper = () => {
  ensureDir();
  sweepTransferRecords();
  setInterval(sweepTransferRecords, 30 * 60_000).unref();
};

// Destroying a stream with a write in flight emits 'error'. Unhandled, that would crash the whole process.
const openOut = (file: string) => { const ws = fs.createWriteStream(file); ws.on("error", () => {}); return ws; };
const write = async (ws: fs.WriteStream, s: string) => { if (!ws.write(s)) await once(ws, "drain"); };
const writeBuffer = async (ws: fs.WriteStream, buffer: Buffer) => { if (!ws.write(buffer)) await once(ws, "drain"); };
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
  ensureDir(); sweepTransferRecords();
  const job: Job = { status: { id: crypto.randomUUID(), kind, state: "running", rows: 0, failed: 0, bytes: 0, scanned: 0, capacity: 0, fileName, startedAt: Date.now() }, abort: new AbortController() };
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
  const ext = req.format === "csv" ? "csv" : req.format === "json" ? "json" : req.format === "bson" ? "bson" : req.format === "sql" ? "sql" : "jsonl";
  if (req.format === "sql" && !exportTable(req.source)) throw new Error("SQL export needs a SELECT statement with a recognizable table name.");
  const job = newJob("export", `${safeName(req.name)}.${ext}`);
  (req.source.kind === "mongo" ? runMongoExport(adapter, req, job) : runExport(adapter, req, job)).catch((e) => finish(job, e));
  return { ...job.status };
}

async function runMongoExport(adapter: DatabaseAdapter, req: ExportRequest, job: Job) {
  if (req.source.kind !== "mongo" || !adapter.mongoExportDocuments || !req.maxRows ||
      !["json", "jsonl", "bson"].includes(req.format)) throw new Error("Invalid MongoDB export request.");
  const out = path.join(dir, `${job.status.id}.out`);
  const ws = openOut(out);
  const { status, abort } = job;
  try {
    if (req.format === "json") await write(ws, "[\n");
    for await (const doc of adapter.mongoExportDocuments(req.source, req.maxRows + 1, abort.signal)) {
      if (abort.signal.aborted) throw new Error(CANCELLED);
      if (status.rows >= req.maxRows) { status.note = "Result limit reached. More documents matched."; break; }
      if (req.format === "bson") await writeBuffer(ws, Buffer.from(BSON.serialize(doc)));
      else {
        const line = mongoJson(doc);
        await write(ws, req.format === "json" ? (status.rows ? ",\n" : "") + line : line + "\n");
      }
      status.rows++;
    }
    if (abort.signal.aborted) throw new Error(CANCELLED);
    if (req.format === "json") await write(ws, "\n]\n");
    await closeStream(ws);
    status.bytes = (await fsp.stat(out)).size;
    job.file = out;
    finish(job);
  } catch (e) {
    ws.destroy();
    await fsp.rm(out, { force: true }).catch(() => {});
    finish(job, e);
  }
}

async function runExport(adapter: DatabaseAdapter, req: ExportRequest, job: Job) {
  const { status, abort } = job;
  const spool = path.join(dir, `${status.id}.spool`);
  const out = path.join(dir, `${status.id}.out`);
  const columns = new Set<string>();
  const ws = openOut(spool);
  try {
    const table = exportTable(req.source);
    let startKey: Item | undefined;
    let token: string | undefined;
    const max = req.maxRows ?? Infinity;
    for (;;) {
      if (abort.signal.aborted) throw new Error(CANCELLED);
      let items: Item[]; let more: boolean; let cu = 0;
      if (req.source.kind === "query") {
        const remaining = max - status.rows;
        const p = await adapter.queryItems({ ...req.source.request, limit: Math.min(1000, remaining), startKey });
        items = p.items; startKey = p.lastKey ?? undefined; more = !!p.lastKey; cu = p.consumedCapacity ?? 0;
        status.scanned = (status.scanned ?? 0) + p.scannedCount;
      } else if (req.source.kind === "statement") {
        const remaining = max - status.rows;
        const r = await adapter.executeStatement({ statement: req.source.statement, parameters: req.source.parameters, limit: Math.min(1000, remaining), nextToken: token });
        items = r.items; token = r.nextToken ?? undefined; more = !!r.nextToken; cu = r.consumedCapacity ?? 0;
      } else throw new Error("MongoDB export requires the MongoDB transfer workflow.");
      status.capacity = (status.capacity ?? 0) + cu;
      for (const item of items.slice(0, max - status.rows)) {
        const line = req.format === "sql" ? encodePartiqlInsert(table!, item) : JSON.stringify(item) + "\n";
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

function exportTable(source: ExportRequest["source"]): string | undefined {
  if (source.kind === "query") return source.request.table;
  if (source.kind === "mongo") return source.collection;
  const sql = source.statement.replace(/'(?:''|[^'])*'/g, "''").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\r\n]*/g, " ");
  const match = /\bfrom\s+("[^"]+"|[A-Za-z_][\w.$-]*)/i.exec(sql);
  return match?.[1].replace(/^"|"$/g, "").replace(/""/g, '"');
}

/** Turns the JSON-lines spool into the requested format. CSV needs every column up front, hence the spool. */
async function finalize(format: ExportFormat, columns: Set<string>, spool: string, out: string, signal: AbortSignal) {
  if (format === "jsonl" || format === "sql") return fsp.rename(spool, out);
  if (format === "bson") {
    const ws = openOut(out);
    const rl = readline.createInterface({ input: fs.createReadStream(spool, { encoding: "utf8" }), crlfDelay: Infinity });
    try {
      for await (const line of rl) {
        if (!line) continue;
        if (signal.aborted) throw new Error(CANCELLED);
        await writeBuffer(ws, encodeBsonDocument(JSON.parse(line) as Item));
      }
      await closeStream(ws);
    } catch (error) {
      rl.close(); ws.destroy();
      throw error;
    }
    return;
  }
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
  ensureDir(); sweepTransferRecords();
  const uploadId = crypto.randomUUID();
  return { uploadId, path: path.join(dir, `${uploadId}.upload`) };
}
export function registerUpload(uploadId: string, file: string, name: string, size: number, temp: boolean): UploadInfo {
  uploads.set(uploadId, { path: file, name, size, temp, createdAt: Date.now() });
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

function validateItem(value: unknown, keyNames: string[]): { item: Item } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "not an item object" };
  const item = value as Item;
  const missing = keyNames.filter((k) => item[k] === undefined || item[k] === null);
  return missing.length ? { error: `missing key attribute(s): ${missing.join(", ")}` } : { item };
}

function parseJsonItem(text: string, keyNames: string[]): { item: Item } | { error: string } {
  let value: unknown;
  try { value = JSON.parse(text); } catch (e) { return { error: `invalid JSON (${(e as Error).message})` }; }
  return validateItem(value, keyNames);
}

async function detectFormat(up: Upload): Promise<ImportPreview["format"]> {
  const ext = path.extname(up.name).toLowerCase();
  if (ext === ".bson") return "bson";
  if (ext === ".sql") return "sql";
  const fh = await fsp.open(up.path, "r");
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(65536), 0, 65536, 0);
    const text = buffer.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, "").trimStart();
    if (text.startsWith("[")) return "json";
    if (/^INSERT\s+INTO\b/i.test(text)) return "sql";
    if (text.startsWith("{")) return "jsonl";
    return "bson";
  } finally { await fh.close(); }
}

async function* readBsonDocuments(file: string): AsyncGenerator<Item> {
  let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(file)) {
    pending = pending.length ? Buffer.concat([pending, chunk as Buffer]) : chunk as Buffer;
    let offset = 0;
    while (pending.length - offset >= 4) {
      const length = pending.readInt32LE(offset);
      if (length < 5 || length > 16 * 1024 * 1024) throw new Error("Invalid BSON document length.");
      if (pending.length - offset < length) break;
      const decoded = decodeBsonDocument(pending, offset);
      if (decoded.next !== offset + length) throw new Error("BSON decoder returned an inconsistent document length.");
      yield decoded.item;
      offset = decoded.next;
    }
    if (offset) pending = pending.subarray(offset);
  }
  if (pending.length) throw new Error("The BSON file ends in the middle of a document.");
}

async function* readSqlStatements(file: string): AsyncGenerator<string> {
  const lines = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of lines) if (line.trim()) yield `${line}\n`;
}

async function* readImportRecords(up: Upload, format: ImportPreview["format"]): AsyncGenerator<unknown> {
  if (format === "bson") yield* readBsonDocuments(up.path);
  else if (format === "sql") yield* readSqlStatements(up.path);
  else yield* readObjects(up.path);
}

function parseImportRecord(raw: unknown, format: ImportPreview["format"], keyNames: string[], table: string): { item: Item } | { error: string } {
  if (format === "json" || format === "jsonl") return parseJsonItem(String(raw), keyNames);
  if (format === "bson") return validateItem(raw, keyNames);
  let item: Item;
  try { item = parsePartiqlInsert(String(raw), table); }
  catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  return validateItem(item, keyNames);
}

function mongoFormat(up: Upload): "json" | "jsonl" | "bson" {
  const ext = path.extname(up.name).toLowerCase();
  if (ext === ".json") return "json";
  if (ext === ".jsonl" || ext === ".ndjson") return "jsonl";
  if (ext === ".bson") return "bson";
  throw new Error("MongoDB imports accept JSON, JSONL, or BSON files.");
}

export async function previewImport(uploadId: string, keyNames: string[], table?: string, mongo = false): Promise<ImportPreview> {
  const up = getUpload(uploadId);
  if (mongo) {
    const format = mongoFormat(up);
    const sample: Item[] = [], problems: string[] = [];
    let checked = 0, invalid = 0, truncated = false;
    try {
      for await (const record of readMongoRecords(up.path, format)) {
        if (checked >= 10_000) { truncated = true; break; }
        checked++;
        if ("error" in record) {
          invalid++;
          if (problems.length < 5) problems.push(`Document ${checked}: ${record.error}`);
        } else if (sample.length < 5) sample.push(mongoPreview(record.item));
      }
    } catch (e) { invalid++; problems.push(e instanceof Error ? e.message : String(e)); }
    return { format, sample, checked, invalid, problems, truncated };
  }
  const format = await detectFormat(up);
  if (format === "sql" && !table) throw new Error("The target table is required to preview a PartiQL import.");
  const sample: Item[] = []; const problems: string[] = [];
  let checked = 0, invalid = 0, truncated = false;
  try {
    for await (const record of readImportRecords(up, format)) {
      if (checked >= 10_000) { truncated = true; break; }
      checked++;
      const r = parseImportRecord(record, format, keyNames, table ?? "");
      if ("error" in r) { invalid++; if (problems.length < 5) problems.push(`Item ${checked}: ${r.error}`); }
      else if (sample.length < 5) sample.push(r.item);
    }
  } catch (e) { invalid++; problems.push(e instanceof Error ? e.message : String(e)); }
  return { format, sample, checked, invalid, problems, truncated };
}

export function startImport(adapter: DatabaseAdapter, table: string, keyNames: string[], uploadId: string, onDone?: (s: JobStatus) => void): JobStatus {
  const up = getUpload(uploadId);
  const job = newJob("import", up.name);
  job.onDone = onDone;
  (adapter.engine === "mongodb" ? runMongoImport(adapter, table, up, uploadId, job) :
    runImport(adapter, table, keyNames, up, uploadId, job)).catch((e) => finish(job, e));
  return { ...job.status };
}

async function runMongoImport(adapter: DatabaseAdapter, table: string, up: Upload, uploadId: string, job: Job) {
  const { status, abort } = job;
  status.skipped = 0;
  let batch: Item[] = [], n = 0;
  const flush = async () => {
    if (!batch.length) return;
    if (!adapter.mongoImportBatch) throw new Error("MongoDB import is unavailable.");
    const pending = batch;
    batch = [];
    const result = await adapter.mongoImportBatch(table, pending);
    status.rows += result.written;
    status.skipped = (status.skipped ?? 0) + result.skipped;
    status.failed += result.failed;
    if (result.failed && result.firstError) status.note ??= result.firstError;
  };
  try {
    for await (const record of readMongoRecords(up.path, mongoFormat(up))) {
      if (abort.signal.aborted) throw new Error(CANCELLED);
      n++;
      if ("error" in record) {
        status.failed++;
        status.note ??= `Document ${n}: ${record.error}`;
        continue;
      }
      batch.push(record.item);
      if (batch.length === 100) await flush();
    }
    await flush();
    finish(job);
  } catch (e) { finish(job, e); }
  finally {
    if (up.temp) await fsp.rm(up.path, { force: true }).catch(() => undefined);
    uploads.delete(uploadId);
  }
}

async function runImport(adapter: DatabaseAdapter, table: string, keyNames: string[], up: Upload, uploadId: string, job: Job) {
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
    const format = await detectFormat(up);
    let n = 0;
    for await (const record of readImportRecords(up, format)) {
      if (abort.signal.aborted) throw new Error(CANCELLED);
      n++;
      const r = parseImportRecord(record, format, keyNames, table);
      if ("error" in r) { status.failed++; status.note ??= `Item ${n}: ${r.error}`; continue; }
      if (format === "sql") {
        try {
          await adapter.executeStatement({ statement: String(record) });
          status.rows++;
        } catch (error) {
          if ((error as Error).name === "ResourceNotFoundException") throw error;
          status.failed++;
          status.note ??= `Item ${n}: ${error instanceof Error ? error.message : String(error)}`;
        }
        continue;
      }
      batch.push(r.item);
      if (batch.length === 25) await flush();
    }
    await flush();
    finish(job);
  } catch (e) {
    if (!abort.signal.aborted && !(e instanceof Error && e.message === CANCELLED)) await flush().catch(() => {});
    finish(job, e);
  } finally {
    if (up.temp) fsp.rm(up.path, { force: true }).catch(() => {});
    uploads.delete(uploadId);
  }
}
