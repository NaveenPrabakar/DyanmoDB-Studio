import assert from "node:assert/strict";
import { test } from "node:test";
import { MongoDbAdapter } from "../packages/mongodb-adapter/src/index";

function fixture() {
  const calls: unknown[][] = [];
  const collection = {
    listIndexes: () => ({ toArray: async () => [
      { name: "_id_", key: { _id: 1 }, v: 2 },
      { name: "status_date", key: { status: 1, date: -1 }, unique: true, v: 2 },
    ] }),
    createIndex: async (...args: unknown[]) => { calls.push(args); },
    dropIndex: async (...args: unknown[]) => { calls.push(args); },
  };
  const adapter = new MongoDbAdapter();
  Object.assign(adapter, { client: {}, database: { collection: () => collection } });
  return { adapter, calls };
}

test("lists ordered keys and index options", async () => {
  const indexes = await fixture().adapter.mongoIndexes("docs");
  assert.deepEqual(indexes[1].keys, [{ field: "status", direction: 1 }, { field: "date", direction: -1 }]);
  assert.equal(indexes[1].options.unique, true);
});

test("creates compound indexes with options and rejects duplicate fields", async () => {
  const { adapter, calls } = fixture();
  await adapter.mongoCreateIndex("docs", {
    name: "status_date", keys: [{ field: "status", direction: 1 }, { field: "date", direction: -1 }],
    unique: true, partialFilter: '{"status":"active"}',
  });
  assert.deepEqual([...calls[0][0] as Map<string, number>], [["status", 1], ["date", -1]]);
  assert.deepEqual(calls[0][1], { name: "status_date", unique: true, partialFilterExpression: { status: "active" } });
  await assert.rejects(adapter.mongoCreateIndex("docs", {
    name: "dup", keys: [{ field: "x", direction: 1 }, { field: "x", direction: -1 }],
  }), /unique/);
});

test("drops a named index and preserves the identifier index", async () => {
  const { adapter, calls } = fixture();
  await assert.rejects(adapter.mongoDropIndex("docs", "_id_"), /unavailable/);
  await assert.rejects(adapter.mongoDropIndex("docs", "*"), /unavailable/);
  await adapter.mongoDropIndex("docs", "status_date");
  assert.deepEqual(calls, [["status_date"]]);
});
