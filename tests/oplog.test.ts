import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendOp, listOps, getOp, clearOps, configureOpLog } from "../apps/desktop/core/oplog";
import * as T from "../apps/desktop/core/transfer";
import { registerAdapter } from "../packages/database-core/src/index";
import { studioService as svc } from "../apps/desktop/core/service";

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = "") => { cond ? pass++ : fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  " + extra}`); };
const J = (x: unknown) => JSON.stringify(x);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oplog-")); const file = path.join(dir, "ops.jsonl");
const base = { connection: { id: "c", name: "c", region: "r" }, ok: true };

// ---------------- the log file itself ----------------
configureOpLog(file);
for (let i = 0; i < 5; i++) appendOp({ ...base, kind: "item.put", summary: `op ${i}` });
let l = listOps(3);
ok("list is newest first and honours the limit", l.entries.map((e) => e.summary).join() === "op 4,op 3,op 2" && l.total === 5, J(l.entries.map((e) => e.summary)));
ok("each entry gets a unique id and a timestamp", new Set(listOps(10).entries.map((e) => e.id)).size === 5 && listOps(1).entries[0].at > 0);
ok("getOp finds an entry by id", getOp(l.entries[0].id)?.summary === "op 4");
fs.appendFileSync(file, "{ this line is damaged\n");
appendOp({ ...base, kind: "item.put", summary: "after damage" });
ok("a damaged line is skipped, the rest survive", listOps(50).total === 6 && listOps(1).entries[0].summary === "after damage");
ok("file is private to the user (0600)", process.platform === "win32" || (fs.statSync(file).mode & 0o777) === 0o600, (fs.statSync(file).mode & 0o777).toString(8));
{ // rotation
  const big = "x".repeat(2000);
  for (let i = 0; i < 2800; i++) appendOp({ ...base, kind: "item.put", summary: `bulk ${i}`, details: { pad: big } });
  const size = fs.statSync(file).size; const after = listOps(5000);
  ok("rotation keeps the file bounded and keeps the newest entries", size < 6 * 1024 * 1024 && after.total <= 4000 && after.entries[0].summary === "bulk 2799", `size=${size} total=${after.total}`);
}
clearOps(); ok("clear empties the log", listOps(10).total === 0);
{ // logging failure must not throw
  configureOpLog(path.join(dir, "ops.jsonl", "nested", "x.jsonl")); // parent is a file -> mkdir/append fails
  fs.writeFileSync(path.join(dir, "ops.jsonl"), "x");
  let threw = false; try { appendOp({ ...base, kind: "item.put", summary: "x" }); } catch { threw = true; }
  ok("a log write failure never throws, and is reported", !threw && !!listOps(1).logError, J(listOps(1)));
  configureOpLog(file); fs.rmSync(path.join(dir, "ops.jsonl"), { force: true }); appendOp({ ...base, kind: "item.put", summary: "ok again" });
  ok("...and the error clears once logging works again", listOps(1).logError === undefined);
  clearOps();
}

// ---------------- service: every change is recorded ----------------
const store = new Map<string, any>(); // userId -> item, in a fake table
const calls: string[] = [];
let failPut = false, denyGet = false;
const fake: any = {
  engine: "dynamodb", connect: async () => {}, disconnect: async () => {}, listTables: async () => ["Users"],
  describeTable: async () => ({ name: "Users", keys: [{ name: "userId", type: "HASH" }], indexes: [], attributes: [], itemCount: 10 }),
  getItem: async (_t: string, key: any) => { if (denyGet) throw new Error("AccessDenied: GetItem"); return store.get(key.userId) ?? null; },
  putItem: async (_t: string, item: any) => { if (failPut) throw new Error("ProvisionedThroughputExceeded"); calls.push("put:" + item.userId); store.set(item.userId, item); },
  deleteItem: async (_t: string, key: any) => { calls.push("del:" + key.userId); store.delete(key.userId); },
  executeStatement: async (r: any) => { calls.push("stmt:" + r.statement.slice(0, 12)); return { items: r.statement.startsWith("SELECT") ? [{ a: 1 }] : [], nextToken: null, ms: 1 }; },
  createTable: async () => {}, alterTable: async () => {}, deleteTable: async () => {},
  batchPut: async (_t: string, items: any[]) => { items.forEach((i) => store.set(i.userId, i)); return { written: items.length, failed: 0 }; },
};
registerAdapter("dynamodb", () => fake);
const conn = (extra: any = {}) => ({ id: "c1", name: "prod", engine: "dynamodb", region: "us-east-1", auth: "keys", accessKeyId: "fakeid", secretAccessKey: "fakekey", ...extra });
const last = () => listOps(1).entries[0];
const all = () => listOps(100).entries;
configureOpLog(file);

let r: any = await svc.openConnection(conn({ readOnly: false, allowSchemaChanges: true }) as any);
ok("connect is logged with its access mode", r.ok && last().kind === "connection.open" && /read\/write \+ schema/.test(last().summary), J(last()));
ok("credentials never reach the log file", !fs.readFileSync(file, "utf8").match(/fakeid|fakekey/));
ok("only the auth method is recorded", last().details?.auth === "keys" && !("accessKeyId" in (last().details ?? {})));

const bad: any = await svc.openConnection({ ...conn({ readOnly: false }), region: "" } as any);
ok("a zod-rejected request isn't logged (nothing was attempted)", !bad.ok && all().filter((e) => e.kind === "connection.open").length === 1);
fake.connect = async () => { throw new Error("ECONNREFUSED"); };
r = await svc.openConnection(conn({ id: "c2", name: "broken" }) as any);
ok("a failed connection attempt is logged with its error", !r.ok && last().ok === false && /ECONNREFUSED/.test(last().error ?? "") && last().connection.name === "broken");
fake.connect = async () => {};
await svc.openConnection(conn({ readOnly: false, allowSchemaChanges: true }) as any);
let failedAdapterDisconnected = false;
let activeAdapterDisconnects = 0;
fake.disconnect = async () => { activeAdapterDisconnects++; };
const activeAdapterDisconnectsBeforeFailure = activeAdapterDisconnects;
registerAdapter("dynamodb", () => ({
  ...fake,
  connect: async () => {},
  listTables: async () => { throw new Error("ListTables failed"); },
  disconnect: async () => { failedAdapterDisconnected = true; },
}));
r = await svc.openConnection(conn({ id: "c3", name: "setup-failure" }) as any);
ok("a newly connected adapter is disconnected when setup fails", !r.ok && failedAdapterDisconnected && /ListTables failed/.test(r.error ?? ""));
ok("failed setup leaves the active adapter connected", activeAdapterDisconnects === activeAdapterDisconnectsBeforeFailure);
registerAdapter("dynamodb", () => fake);

// --- item put: new, then replace
r = await svc.putItem("Users", { userId: "u1", name: "Ann" });
let e = last();
ok("new item: logged as Added, restorable by deleting it", r.ok && e.kind === "item.put" && /^Added item userId=u1/.test(e.summary) && e.restorable === "delete" && (e.details as any).existed === false, J(e));
r = await svc.putItem("Users", { userId: "u1", name: "Anna" });
e = last();
ok("replacing: before-image captured, restorable by writing it back", /^Replaced/.test(e.summary) && J((e.details as any).before) === J({ userId: "u1", name: "Ann" }) && J((e.details as any).after) === J({ userId: "u1", name: "Anna" }) && e.restorable === "put", J(e));
ok("log records the key, table and duration", J((e.details as any).key) === '{"userId":"u1"}' && e.table === "Users" && typeof e.ms === "number");

// --- delete
r = await svc.deleteItem("Users", { userId: "u1" });
e = last();
ok("delete: item copied into the log, restorable", r.ok && e.kind === "item.delete" && J((e.details as any).before) === J({ userId: "u1", name: "Anna" }) && e.restorable === "put" && !store.has("u1"), J(e));
const delEntry = e;
r = await svc.deleteItem("Users", { userId: "ghost" });
ok("deleting a missing item is noted and not restorable", /did not exist/.test(last().summary) && last().restorable === undefined);

// --- restore
const before = calls.length;
r = await svc.restoreOperation(delEntry.id);
ok("restore (put): the deleted item is back, exactly as it was", r.ok && J(store.get("u1")) === J({ userId: "u1", name: "Anna" }), J(r));
ok("restore is itself logged and points at the original", last().kind === "item.restore" && (last().details as any).restoredFrom === delEntry.id && last().ok);
await svc.putItem("Users", { userId: "u9", name: "New" });
const newEntry = last();
r = await svc.restoreOperation(newEntry.id);
ok("restore (delete): undoes the creation of a new item", r.ok && !store.has("u9") && /undoing its creation/.test(last().summary), J(r));
r = await svc.restoreOperation("does-not-exist"); ok("restoring an unknown entry is refused", !r.ok);
const imp = (await svc.listOperations(10) as any).data.entries.find((x: any) => x.kind === "connection.open");
r = await svc.restoreOperation(imp.id); ok("non-restorable entries are refused", !r.ok && /can't be restored/.test(r.error));

// --- failure is logged
failPut = true;
r = await svc.putItem("Users", { userId: "u2", name: "X" });
ok("failed write: error is returned AND logged as failed, labelled so, never restorable", !r.ok && last().ok === false && /Throughput/.test(last().error ?? "") && /^Failed: Added item/.test(last().summary) && last().restorable === undefined, J(last()));
failPut = false;
{ // a failed write must not offer a bogus restore (nothing changed)
  const f = listOps(1).entries[0];
  ok("a failed write is not offered for restore", f.ok === false, J(f));
  r = await svc.restoreOperation(f.id); ok("...and restoring it is refused", !r.ok);
}

// --- before-image can't be read: write still happens, logged honestly
denyGet = true;
r = await svc.putItem("Users", { userId: "u3", name: "Z" });
ok("no permission to read first: write still goes through, note explains, not restorable", r.ok && store.has("u3") && /not captured/.test((last().details as any).note) && last().restorable === undefined, J(last()));
denyGet = false;

// --- big items aren't copied
store.set("big", { userId: "big", blob: "x".repeat(80_000) });
await svc.deleteItem("Users", { userId: "big" });
ok("huge item isn't copied into the log; says so; not restorable", last().restorable === undefined && (last().details as any).before === undefined && /too large/.test((last().details as any).note ?? ""), J(last().details));
ok("log lines stay small even then", fs.statSync(file).size < 400_000);

// --- statements
const n0 = all().length;
await svc.executeStatement({ statement: 'SELECT * FROM "Users"' } as any);
ok("SELECT is not logged", all().length === n0);
r = await svc.executeStatement({ statement: `INSERT INTO "Users" VALUE {'userId':'p1'}`, parameters: [] } as any);
ok("INSERT/UPDATE/DELETE statements are logged with the statement text and table", r.ok && last().kind === "statement.write" && last().table === "Users" && /INSERT INTO/.test((last().details as any).statement), J(last()));

// --- schema
await svc.createTable({ name: "Orders", partitionKey: { name: "id", type: "S" }, billing: { mode: "on-demand" }, gsis: [] } as any);
ok("create table logged", last().kind === "schema.createTable" && /Created table Orders/.test(last().summary) && last().ok);
await svc.alterTable("Orders", { kind: "billing", billing: { mode: "provisioned", read: 5, write: 2 } } as any);
ok("alter table logged with the change", last().kind === "schema.alterTable" && /provisioned 5\/2/.test(last().summary) && J((last().details as any).change).includes("provisioned"));
await svc.alterTable("Orders", { kind: "ttl", enabled: true, attribute: "exp" } as any);
ok("ttl change logged", /TTL on \(exp\)/.test(last().summary));
await svc.deleteTable("Users", "Users");
ok("delete table logged with a description of what it looked like", last().kind === "schema.deleteTable" && J((last().details as any).tableBefore?.keys) === '[{"name":"userId","type":"HASH"}]' && /about 10 items/.test(last().summary), J(last()));
const g = all().length; r = await svc.deleteTable("Users", "wrong");
ok("a refused schema change (bad confirmation) isn't logged as a change", !r.ok && all().length === g);

// --- import is logged on completion, with counts
const up = path.join(dir, "in.jsonl"); fs.writeFileSync(up, [{ userId: "i1" }, { userId: "i2" }, { nokey: 1 }].map((o) => JSON.stringify(o)).join("\n"));
const info = T.registerLocalFile(up);
r = await svc.startImport(info.uploadId, "Users") as any;
for (let i = 0; i < 100 && !all().some((x) => x.kind === "import"); i++) await sleep(20);
const im = all().find((x) => x.kind === "import")!;
ok("import logged when it finishes: counts, file and skipped items", !!im && im.ok && (im.details as any).written === 2 && (im.details as any).failed === 1 && /Imported 2 items into Users from in\.jsonl, 1 skipped/.test(im.summary), J(im));

// --- blocked attempts leave no trace, and read-only wins
await svc.openConnection(conn({ readOnly: true }) as any);
const k = all().length;
const blocked = [await svc.putItem("Users", { userId: "z" }), await svc.deleteItem("Users", { userId: "z" }), await svc.executeStatement({ statement: "DELETE FROM \"Users\"" } as any), await svc.createTable({ name: "Nope", partitionKey: { name: "i", type: "S" }, billing: { mode: "on-demand" }, gsis: [] } as any)];
ok("on a read-only connection every write is refused", blocked.every((x: any) => !x.ok));
ok("...and blocked attempts add nothing to the log", all().length === k);
r = await svc.restoreOperation(delEntry.id); ok("restore is refused on a read-only connection", !r.ok && /read-only/.test(r.error), J(r));
await svc.openConnection(conn({ id: "other", name: "staging", readOnly: false }) as any);
r = await svc.restoreOperation(delEntry.id); ok("restore is refused on a different connection", !r.ok && /Connect to "prod"/.test(r.error), J(r));
await svc.openConnection(conn({ id: "new-id-same-name", readOnly: false }) as any);
r = await svc.restoreOperation(delEntry.id); ok("restore still works after reconnecting to the same-named connection", r.ok, J(r));

// --- list / clear through the API
const lst: any = await svc.listOperations(5); ok("listOperations returns newest first with a total", lst.ok && lst.data.entries.length === 5 && lst.data.total > 5 && lst.data.entries[0].at >= lst.data.entries[4].at);
const bad2: any = await svc.listOperations(0); ok("limit is validated", !bad2.ok);
const cl: any = await svc.clearOperations(); const after = (await svc.listOperations(10) as any).data;
ok("clearing leaves one entry saying it was cleared", cl.ok && after.total === 1 && after.entries[0].kind === "log.clear");

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
