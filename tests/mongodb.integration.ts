import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BSON, MongoClient } from "mongodb";
import { MongoDbAdapter } from "../packages/mongodb-adapter/src/index";
import { getJob, registerUpload, startImport, startExport, exportFile } from "../apps/desktop/core/transfer";
import type { ConnectionConfig } from "@nosql-studio/shared-types";

const uri = process.env.MONGODB_TEST_URI ?? "mongodb://127.0.0.1:27018";
const parsed = new URL(uri);
if (parsed.protocol !== "mongodb:" || !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) {
  throw new Error("MONGODB_TEST_URI must point to a local MongoDB instance.");
}
const database = `studio_test_${randomUUID().replaceAll("-", "")}`;
const adapter = new MongoDbAdapter();
const cleanup = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
let connected = false;
let temp = "";
const config: ConnectionConfig = {
  id: "integration", name: "MongoDB integration", engine: "mongodb", auth: "uri",
  region: "local", connectionString: uri, database,
};

before(async () => {
  await cleanup.connect();
  connected = true;
  await adapter.connect(config);
  temp = await fs.mkdtemp(path.join(os.tmpdir(), "studio-mongo-integration-"));
});
after(async () => {
  await adapter.disconnect();
  try { if (connected) await cleanup.db(database).dropDatabase(); }
  finally { await cleanup.close(); }
  if (temp) await fs.rm(temp, { recursive: true, force: true });
});

async function wait(id: string) {
  for (let i = 0; i < 1000; i++) {
    const job = getJob(id);
    if (job.state !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Transfer timed out.");
}

test("connection, catalog and supported capabilities", async () => {
  assert.equal(adapter.engine, "mongodb");
  assert.equal(typeof adapter.mongoFind, "function");
  assert.equal(typeof adapter.mongoAggregate, "function");
  assert.equal(typeof adapter.mongoCreateIndex, "function");
  await adapter.mongoChangeDocument({ kind: "create", collection: "docs", document: '{"_id":1,"group":"a","value":1}' });
  const catalog = await adapter.mongoCatalog();
  assert.equal(catalog.database, database);
  assert.ok(catalog.collections.some((c) => c.name === "docs"));
  await assert.rejects(adapter.getRecoveryStatus("docs"), /does not support/);
  await assert.rejects(adapter.searchVectors({ table: "docs", indexName: "x", vector: [1], topK: 1 }), /does not support/);
});

test("connection lifecycle reports disconnected and incomplete configurations", async () => {
  const other = new MongoDbAdapter();
  await assert.rejects(other.listTables(), /not connected/i);
  await assert.rejects(other.connect({ ...config, connectionString: undefined, host: undefined }), /connection URI/i);
  await other.connect(config);
  await other.disconnect();
  await assert.rejects(other.listTables(), /not connected/i);
});

test("CRUD, duplicate keys, conflicts and missing documents", async () => {
  await assert.rejects(adapter.mongoChangeDocument({ kind: "create", collection: "docs", document: '{"_id":1}' }), /duplicate key/i);
  const original = await adapter.mongoGetDocument("docs", "1");
  const replacement = original.replace('"value": {\n    "$numberInt": "1"\n  }', '"value": 2');
  assert.notEqual(replacement, original);
  await adapter.mongoChangeDocument({ kind: "replace", collection: "docs", original, document: replacement });
  await assert.rejects(adapter.mongoChangeDocument({ kind: "delete", collection: "docs", original }), /changed since/);
  const latest = await adapter.mongoGetDocument("docs", "1");
  await adapter.mongoChangeDocument({ kind: "delete", collection: "docs", original: latest });
  await assert.rejects(adapter.mongoGetDocument("docs", "1"), /no longer exists/);
});

test("filtered cursor pages, invalid queries, aggregation and indexes", async () => {
  for (let n = 2; n <= 6; n++) {
    await adapter.mongoChangeDocument({ kind: "create", collection: "docs", document: JSON.stringify({ _id: n, group: "a", value: n }) });
  }
  const page = await adapter.mongoFind({ collection: "docs", filter: '{"group":"a"}', sort: '{"value":-1}', limit: 4, pageSize: 2 });
  assert.equal(page.items.length, 2);
  assert.ok(page.nextToken);
  const last = await adapter.mongoFind({ token: page.nextToken });
  assert.equal(last.totalShown, 4);
  assert.equal(last.truncated, true);
  await assert.rejects(adapter.mongoFind({ collection: "docs", filter: "{", limit: 5, pageSize: 2 }), /valid JSON/);
  await assert.rejects(adapter.mongoAggregate({
    collection: "docs", pipeline: '[{"$unknownStage":{}}]', limit: 10, requestId: "invalid-stage",
  }));
  const result = await adapter.mongoAggregate({ collection: "docs", pipeline: '[{"$match":{"group":"a"}},{"$count":"total"}]', limit: 10, requestId: "integration" });
  assert.equal(result.items.length, 1);
  await adapter.mongoCreateIndex("docs", { name: "group_value", keys: [{ field: "group", direction: 1 }, { field: "value", direction: -1 }] });
  assert.ok((await adapter.mongoIndexes("docs")).some((i) => i.name === "group_value"));
  await adapter.mongoDropIndex("docs", "group_value");
});

test("projected pages retain BSON values and an explicitly closed cursor cannot be resumed", async () => {
  const collection = "projected_pages";
  const id = new BSON.ObjectId();
  await adapter.mongoChangeDocument({
    kind: "create", collection,
    document: BSON.EJSON.stringify({ _id: id, label: "first", extra: 42 }),
  });
  await adapter.mongoChangeDocument({
    kind: "create", collection,
    document: '{"label":"second","extra":43}',
  });
  const page = await adapter.mongoFind({
    collection, filter: "{}", projection: '{"label":1}', sort: '{"label":1}', limit: 10, pageSize: 1,
  });
  assert.deepEqual(page.items[0], { _id: { $oid: id.toHexString() }, label: "first" });
  assert.ok(page.nextToken);
  await adapter.mongoCloseCursor(page.nextToken);
  await assert.rejects(adapter.mongoFind({ token: page.nextToken }), /expired/);
});

test("streamed import and export report duplicate and invalid records", async () => {
  const input = path.join(temp, "docs.jsonl");
  const id = new BSON.ObjectId();
  await fs.writeFile(input, `${BSON.EJSON.stringify({ _id: id, nested: { n: 1 } }, { relaxed: false })}\n${BSON.EJSON.stringify({ _id: id })}\ninvalid\n`);
  const upload = registerUpload(randomUUID(), input, "docs.jsonl", 0, false);
  const imported = await wait(startImport(adapter, "transfers", [], upload.uploadId).id);
  assert.equal(imported.state, "done");
  assert.equal(imported.rows, 1);
  assert.equal(imported.skipped, 1);
  assert.equal(imported.failed, 1);
  const exported = await wait(startExport(adapter, {
    source: { kind: "mongo", collection: "transfers" }, format: "bson", name: "docs", maxRows: 10,
  }).id);
  assert.equal(exported.state, "done");
  const file = exportFile(exported.id).path;
  assert.equal(BSON.deserialize(await fs.readFile(file))._id.toHexString(), id.toHexString());
});
