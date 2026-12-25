import assert from "node:assert/strict";
import { test } from "node:test";
import { BSON } from "mongodb";
import { MongoDbAdapter } from "../packages/mongodb-adapter/src/index";
import { documentText, originalFilter, parseDocument } from "../packages/mongodb-adapter/src/documents";

const id = new BSON.ObjectId();
const original = documentText({ _id: id, count: new BSON.Long(42) });

function fixture(overrides: Record<string, unknown> = {}) {
  const calls: { operation: string; args: unknown[] }[] = [];
  const collection = {
    findOne: async (...args: unknown[]) => { calls.push({ operation: "find", args }); return { _id: id }; },
    insertOne: async (...args: unknown[]) => { calls.push({ operation: "insert", args }); },
    replaceOne: async (...args: unknown[]) => { calls.push({ operation: "replace", args }); return { matchedCount: 1 }; },
    deleteOne: async (...args: unknown[]) => { calls.push({ operation: "delete", args }); return { deletedCount: 1 }; },
    ...overrides,
  };
  const adapter = new MongoDbAdapter();
  Object.assign(adapter, { database: { collection: () => collection }, client: {} });
  return { adapter, calls };
}

test("extended JSON preserves identifiers and document types", async () => {
  const { adapter, calls } = fixture();
  await adapter.mongoGetDocument("docs", JSON.stringify({ $oid: id.toHexString() }));
  assert.ok((calls[0].args[0] as { _id: { $eq: unknown } })._id.$eq instanceof BSON.ObjectId);
  await adapter.mongoChangeDocument({ kind: "create", collection: "docs", document: original });
  const doc = calls[1].args[0] as { _id: unknown; count: unknown };
  assert.ok(doc._id instanceof BSON.ObjectId);
  assert.ok(doc.count instanceof BSON.Long);
  assert.throws(() => parseDocument("[]", "Document"), /must be a document/);
});

test("replacement preserves identity and matches the original version", async () => {
  const { adapter, calls } = fixture();
  await adapter.mongoChangeDocument({ kind: "replace", collection: "docs", original, document: documentText({ _id: id, count: 43 }) });
  assert.ok("$expr" in (calls[0].args[0] as object));
  await assert.rejects(adapter.mongoChangeDocument({ kind: "replace", collection: "docs", original, document: '{"_id":"other"}' }), /cannot be changed/);
  assert.throws(() => originalFilter({}), /include _id/);
});

test("delete distinguishes a changed document from a missing one", async () => {
  const changed = fixture({ deleteOne: async () => ({ deletedCount: 0 }) });
  await assert.rejects(changed.adapter.mongoChangeDocument({ kind: "delete", collection: "docs", original }), /changed since/);
  const missing = fixture({ deleteOne: async () => ({ deletedCount: 0 }), findOne: async () => null });
  await assert.rejects(missing.adapter.mongoChangeDocument({ kind: "delete", collection: "docs", original }), /no longer exists/);
});

test("duplicate key errors propagate", async () => {
  const { adapter } = fixture({ insertOne: async () => { throw new Error("E11000 duplicate key"); } });
  await assert.rejects(adapter.mongoChangeDocument({ kind: "create", collection: "docs", document: original }), /duplicate key/);
});
