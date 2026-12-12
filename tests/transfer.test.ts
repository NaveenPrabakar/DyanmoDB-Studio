import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as T from "../apps/desktop/core/transfer";
import { decodeBsonDocument, encodeBsonDocument, encodePartiqlInsert, parsePartiqlInsert } from "../apps/desktop/core/transfer-formats";
import { DynamoDbAdapter } from "../packages/dynamodb-adapter/src/index";

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = "") => { cond ? pass++ : fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  " + extra}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitDone = async (id: string) => { for (;;) { const j = T.getJob(id); if (j.state !== "running") return j; await sleep(20); } };

// ---------- fake adapter: 2,500 items paged 1000 at a time ----------
const N = 2500;
const all = Array.from({ length: N }, (_, i) => ({ id: `id${i}`, name: i % 100 === 0 ? 'He said "hi", ok\nnew line' : `n${i}`, ...(i === 7 ? { extra: { a: 1 }, tags: { $set: ["x", "y"] }, payload: { $binary: "AAEC" } } : {}) }));
let delay = 0;
const fake: any = {
  async queryItems(r: any) { await sleep(delay); const from = r.startKey ? Number(String(r.startKey.id).slice(2)) + 1 : 0; const items = all.slice(from, from + r.limit); const end = from + items.length; return { items, lastKey: end < N ? { id: `id${end - 1}` } : null, count: items.length, scannedCount: items.length, consumedCapacity: 1, ms: 1 }; },
  async executeStatement(r: any) { await sleep(delay); const from = r.nextToken ? Number(r.nextToken) : 0; const items = all.slice(from, from + r.limit); const end = from + items.length; return { items, nextToken: end < N ? String(end) : null, ms: 1, consumedCapacity: 1 }; },
};
const src = { kind: "query" as const, request: { table: "t", mode: "scan" as const } };
const tmp = (name: string, content: string) => { const p = path.join(os.tmpdir(), name); fs.writeFileSync(p, content); return T.registerLocalFile(p).uploadId; };
const exportTo = async (format: any, extra: any = {}, source: any = src) => { const j = T.startExport(fake, { source, format, name: "My Table!", ...extra }); const done = await waitDone(j.id); return { done, file: done.state === "done" ? T.exportFile(j.id) : null }; };

// ---------- export ----------
{
  const { done, file } = await exportTo("jsonl");
  const lines = fs.readFileSync(file!.path, "utf8").trim().split("\n");
  ok("jsonl: all 2500 items across 3 pages", lines.length === N && done.rows === N, `${lines.length}/${done.rows}`);
  ok("jsonl: file name is sanitized", file!.fileName === "My_Table_.jsonl", file!.fileName);
  ok("jsonl: capacity and scanned items summed over pages", done.capacity === 3 && done.scanned === N, `${done.capacity} RCU / ${done.scanned} scanned`);
}
{
  const { file } = await exportTo("json");
  const arr = JSON.parse(fs.readFileSync(file!.path, "utf8"));
  ok("json: valid array with 2500 items", Array.isArray(arr) && arr.length === N);
  ok("json: sets keep their tag", JSON.stringify(arr[7].tags) === '{"$set":["x","y"]}');
}
{
  const { file } = await exportTo("csv");
  const text = fs.readFileSync(file!.path, "utf8");
  const header = text.split("\r\n")[0];
  ok("csv: header is the union of all attributes", header === "id,name,extra,tags,payload", header);
  ok("csv: quotes/commas/newlines escaped", text.includes('"He said ""hi"", ok\nnew line"'));
  ok("csv: nested value becomes JSON text", text.includes('"{""a"":1}"'));
}
{
  const { done } = await exportTo("jsonl", { maxRows: 1500 });
  ok("maxRows stops at exactly 1500 and scan capacity is reported", done.rows === 1500 && done.scanned === 1500, `${done.rows} rows / ${done.scanned} scanned`);
}
{
  const { done, file } = await exportTo("bson");
  const data = fs.readFileSync(file!.path);
  const first = decodeBsonDocument(data);
  ok("bson: streams concatenated documents for all rows", done.rows === N && first.item.id === "id0", `${done.rows}/${first.item.id}`);
  let offset = 0, special: Record<string, unknown> = {};
  for (let i = 0; i <= 7; i++) { const document = decodeBsonDocument(data, offset); offset = document.next; special = document.item; }
  ok("bson: preserves set tags and binary values", JSON.stringify(special.tags) === '{"$set":["x","y"]}' && (special.payload as any).$binary === "AAEC");
}
{
  const statement = encodePartiqlInsert("odd table", { id: "1", text: "it's quoted\n", tags: { $set: ["a", "b"] }, nested: [true, null, 2] });
  const item = parsePartiqlInsert(statement, "odd table");
  ok("PartiQL export/import round-trips strings, maps, lists, and sets", item.text === "it's quoted\n" && JSON.stringify(item.tags) === '{"$set":["a","b"]}' && JSON.stringify(item.nested) === '[true,null,2]');
  let rejected = false;
  try { parsePartiqlInsert(statement, "another-table"); } catch { rejected = true; }
  ok("PartiQL import rejects statements targeting another table", rejected);
}
{
  const stmt = encodePartiqlInsert("t", { id: "partiql-1", note: "safe import" });
  const upload = tmp("partiql.sql", stmt);
  const preview = await T.previewImport(upload, ["id"], "t");
  const executed: string[] = [];
  const adapter: any = { async executeStatement(r: any) { executed.push(r.statement); return { items: [], nextToken: null, ms: 1 }; } };
  const done = await waitDone(T.startImport(adapter, "t", ["id"], upload).id);
  ok("PartiQL import previews and executes only validated INSERT statements", preview.format === "sql" && preview.invalid === 0 && done.rows === 1 && executed[0] === stmt);
}
{
  const binary = encodeBsonDocument({ id: "binary-1", payload: { $binary: "AAEC" } });
  const bsonPath = path.join(os.tmpdir(), "items.bson");
  fs.writeFileSync(bsonPath, binary);
  const upload = T.registerLocalFile(bsonPath).uploadId;
  const preview = await T.previewImport(upload, ["id"]);
  ok("bson: preview restores DynamoDB binary tags", preview.format === "bson" && preview.sample[0].payload && (preview.sample[0].payload as any).$binary === "AAEC");
}
{
  let nested: any = { id: "deep" };
  for (let i = 0; i < 66; i++) nested = { child: nested };
  let rejected = false;
  try { decodeBsonDocument(encodeBsonDocument(nested)); } catch (e) { rejected = /nesting exceeds/.test((e as Error).message); }
  ok("bson: rejects excessive nested documents", rejected);
}
{
  const { done } = await exportTo("jsonl", {}, { kind: "statement", statement: "SELECT * FROM t" });
  ok("statement export pages with NextToken", done.rows === N, String(done.rows));
}
{
  delay = 80;
  const j = T.startExport(fake, { source: src, format: "json", name: "x" });
  await sleep(100); T.cancelJob(j.id);
  const done = await waitDone(j.id); delay = 0;
  ok("cancel mid-export -> state cancelled", done.state === "cancelled", done.state);
  let threw = false; try { T.exportFile(j.id); } catch { threw = true; }
  ok("cancelled export has no downloadable file", threw);
}

{
  const j = T.startExport(fake, { source: src, format: "jsonl", name: "expiring", maxRows: 1 });
  const done = await waitDone(j.id);
  const file = T.exportFile(j.id);
  T.sweepTransferRecords(done.endedAt! + 1000, 100);
  let unknown = false;
  try { T.getJob(j.id); } catch (e) { unknown = /expired/.test((e as Error).message); }
  ok("finished jobs expire from memory after the retention period", unknown);
  ok("expired exports remove their associated temporary file", !fs.existsSync(file.path));
}
{
  const created = T.newUploadPath();
  fs.writeFileSync(created.path, '{"id":"expired"}\n');
  T.registerUpload(created.uploadId, created.path, "expired.jsonl", fs.statSync(created.path).size, true);
  T.sweepTransferRecords(Date.now() + 1000, 100);
  let unknown = false;
  try { await T.previewImport(created.uploadId, ["id"]); } catch (e) { unknown = /not found/i.test((e as Error).message); }
  ok("expired uploads expire from memory", unknown);
  ok("expired uploads remove their temporary file", !fs.existsSync(created.path));
}

// ---------- import: parsing ----------
const keys = ["id"];
{
  const nasty = [
    { id: "a", note: 'brace } and { inside "quotes" and \\ backslash', n: { deep: { deeper: [1, { x: "}" }] } } },
    { id: "b", u: "ünïcödé ✓ 日本語" },
  ];
  const pretty = tmp("pretty.json", JSON.stringify(nasty, null, 2));
  const p1 = await T.previewImport(pretty, keys);
  ok("preview: pretty-printed array, nested braces in strings", p1.checked === 2 && p1.invalid === 0 && p1.format === "json", JSON.stringify(p1));
  ok("preview: strings survive intact", p1.sample[0].note === nasty[0].note && p1.sample[1].u === nasty[1].u);

  const jl = tmp("a.jsonl", nasty.map((o) => JSON.stringify(o)).join("\n") + "\n{bad json}\n" + JSON.stringify({ name: "no key" }) + "\n" + JSON.stringify([1, 2]) + "\n");
  const p2 = await T.previewImport(jl, keys);
  ok("preview: jsonl detected, skips bad/missing-key items", p2.format === "jsonl" && p2.checked === 4 && p2.invalid === 2 && p2.problems.length === 2, JSON.stringify(p2));
}
{ // big file: chunk boundaries (>64 KB per read) must not break objects
  const big = Array.from({ length: 20000 }, (_, i) => ({ id: `k${i}`, pad: "x".repeat(40), q: `"}{${i}` }));
  const up = tmp("big.jsonl", big.map((o) => JSON.stringify(o)).join("\n"));
  const batches: number[] = []; const seen = new Set<string>();
  const adapter: any = { async batchPut(_t: string, items: any[]) { batches.push(items.length); items.forEach((i) => seen.add(i.id)); return { written: items.length, failed: 0 }; } };
  const j = T.startImport(adapter, "t", keys, up); const done = await waitDone(j.id);
  ok("import: 20,000 items, none lost at chunk boundaries", done.state === "done" && done.rows === 20000 && seen.size === 20000, `${done.state} rows=${done.rows} seen=${seen.size}`);
  ok("import: batches never exceed 25", Math.max(...batches) === 25 && batches.every((b) => b <= 25));
}
{ // truncated file: valid items before the cut are still written
  const up = tmp("trunc.jsonl", '{"id":"1"}\n{"id":"2"}\n{"id":"3","x":"cut off');
  const got: string[] = []; const adapter: any = { async batchPut(_t: string, items: any[]) { items.forEach((i) => got.push(i.id)); return { written: items.length, failed: 0 }; } };
  const done = await waitDone(T.startImport(adapter, "t", keys, up).id);
  ok("import: truncated file -> error, but earlier valid items kept", done.state === "error" && got.join() === "1,2" && /truncated/.test(done.error ?? ""), JSON.stringify({ s: done.state, got }));
}
{ // mixed valid/invalid counts + cancel
  const up = tmp("mix.jsonl", [{ id: "1" }, { nope: 1 }, { id: "3" }].map((o) => JSON.stringify(o)).join("\n"));
  const adapter: any = { async batchPut(_t: string, items: any[]) { return { written: items.length, failed: 0 }; } };
  const done = await waitDone(T.startImport(adapter, "t", keys, up).id);
  ok("import: invalid item counted as failed with a note", done.rows === 2 && done.failed === 1 && /Item 2/.test(done.note ?? ""), JSON.stringify(done));
}

// ---------- adapter.batchPut ----------
const mk = (send: (cmd: any) => Promise<any>) => { const a: any = new DynamoDbAdapter(); a.client = { send }; return a as DynamoDbAdapter; };
{
  const calls: any[] = [];
  const a = mk(async (c) => { calls.push(c.input); return {}; });
  const items = [...Array.from({ length: 23 }, (_, i) => ({ id: `i${i}` })), { id: "i0", v: "dup-last-wins" }, { id: "i1" }];
  const r = await a.batchPut("t", items, ["id"]);
  const sent = calls[0].RequestItems.t;
  ok("batchPut: duplicate keys in a batch collapsed, last wins", sent.length === 23 && sent.find((x: any) => x.PutRequest.Item.id.S === "i0").PutRequest.Item.v?.S === "dup-last-wins" && r.written === 25 && r.failed === 0, `${sent.length} ${JSON.stringify(r)}`);
}
{
  let n = 0; const delivered = new Set<string>();
  const a = mk(async (c) => {
    n++; const reqs = c.input.RequestItems.t; const take = n === 1 ? reqs.slice(0, reqs.length - 3) : reqs;
    take.forEach((x: any) => delivered.add(x.PutRequest.Item.id.S));
    return n === 1 ? { UnprocessedItems: { t: reqs.slice(reqs.length - 3) } } : {};
  });
  const r = await a.batchPut("t", Array.from({ length: 25 }, (_, i) => ({ id: `u${i}` })), ["id"]);
  ok("batchPut: unprocessed items are retried until delivered", n === 2 && delivered.size === 25 && r.failed === 0, `calls=${n} delivered=${delivered.size}`);
}
{
  const a = mk(async (c) => { if (c.input.RequestItems) throw Object.assign(new Error("Item size exceeded"), { name: "ValidationException" }); if (c.input.Item.id.S === "bad") throw new Error("Item size has exceeded the maximum"); return {}; });
  const r = await a.batchPut("t", [{ id: "ok1" }, { id: "bad" }, { id: "ok2" }], ["id"]);
  ok("batchPut: one bad item is isolated, others still written", r.written === 2 && r.failed === 1 && /maximum/.test(r.firstError ?? ""), JSON.stringify(r));
}
{
  const a = mk(async () => { throw Object.assign(new Error("no such table"), { name: "ResourceNotFoundException" }); });
  let threw = false; try { await a.batchPut("nope", [{ id: "1" }], ["id"]); } catch { threw = true; }
  ok("batchPut: wrong table stops the import (rethrown)", threw);
}
{
  const a = mk(async () => ({}));
  const r = await a.batchPut("t", [{ id: "1", s: { $set: [] } }, { id: "2" }], ["id"]);
  ok("batchPut: unmarshallable item counted failed, not fatal", r.failed === 1 && r.written === 1, JSON.stringify(r));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
