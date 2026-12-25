import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BSON } from "mongodb";
import { readMongoRecords, mongoJson } from "../apps/desktop/core/mongo-transfer-formats";
import { exportFile, getJob, previewImport, registerUpload, startExport, startImport } from "../apps/desktop/core/transfer";
import type { DatabaseAdapter } from "@nosql-studio/database-core";

async function wait(id: string) {
  for (let i = 0; i < 500; i++) {
    const job = getJob(id);
    if (job.state !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Job timed out");
}

test("JSON, JSONL and BSON preserve nested BSON types and report invalid records", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mongo-transfer-test-"));
  try {
    const doc = { _id: new BSON.ObjectId(), nested: { count: BSON.Long.fromString("9007199254740993") } };
    const json = path.join(dir, "docs.json");
    await fs.writeFile(json, `[${mongoJson(doc)}, 7, {"ok":true}]`);
    const records = [];
    for await (const record of readMongoRecords(json, "json")) records.push(record);
    assert.equal(records.length, 3);
    assert.ok("item" in records[0] && records[0].item._id instanceof BSON.ObjectId);
    assert.ok("error" in records[1]);
    const lines = path.join(dir, "docs.jsonl");
    await fs.writeFile(lines, `${mongoJson(doc)}\ninvalid\n`);
    const upload = registerUpload("preview-test", lines, "docs.jsonl", 0, false);
    const preview = await previewImport(upload.uploadId, [], "docs", true);
    assert.equal(preview.checked, 2);
    assert.equal(preview.invalid, 1);
    const bson = path.join(dir, "docs.bson");
    await fs.writeFile(bson, BSON.serialize(doc));
    for await (const record of readMongoRecords(bson, "bson")) {
      assert.ok("item" in record && record.item._id instanceof BSON.ObjectId);
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("streamed exports indicate limits and imports count partial outcomes", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mongo-transfer-job-"));
  const docs = [{ _id: new BSON.ObjectId(), value: 1 }, { _id: new BSON.ObjectId(), value: 2 }];
  const adapter = {
    engine: "mongodb",
    async *mongoExportDocuments() { yield* docs; },
    async mongoImportBatch() { return { written: 1, skipped: 1, failed: 0 }; },
  } as unknown as DatabaseAdapter;
  try {
    const job = startExport(adapter, { source: { kind: "mongo", collection: "docs" }, format: "jsonl", name: "docs", maxRows: 1 });
    const exported = await wait(job.id);
    assert.equal(exported.state, "done");
    assert.equal(exported.rows, 1);
    assert.match(exported.note!, /limit reached/);
    const file = exportFile(job.id).path;
    assert.match(await fs.readFile(file, "utf8"), /\$oid/);
    const input = path.join(dir, "docs.json");
    await fs.writeFile(input, `[${docs.map(mongoJson).join(",")}]`);
    registerUpload("import-test", input, "docs.json", 0, false);
    const imported = await wait(startImport(adapter, "docs", [], "import-test").id);
    assert.equal(imported.rows, 1);
    assert.equal(imported.skipped, 1);
    assert.equal(imported.failed, 0);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
