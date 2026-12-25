import assert from "node:assert/strict";
import { test } from "node:test";
import { MongoDbAdapter } from "../packages/mongodb-adapter/src/index";

function fixture() {
  const makeDb = (databaseName: string) => ({
    databaseName,
    admin: () => ({ listDatabases: async () => ({ databases: [{ name: "alpha" }, { name: "beta" }] }) }),
    listCollections: () => ({ toArray: async () => {
      if (databaseName === "denied") throw new Error("Collection listing denied");
      return [{ name: "z", type: "view" }, { name: "a", type: "collection", options: {} }];
    } }),
    collection: (name: string) => ({ estimatedDocumentCount: async () => {
      if (name === "z") throw new Error("Count unavailable");
      return 12;
    } }),
  });
  const adapter = new MongoDbAdapter();
  Object.assign(adapter, { database: makeDb("alpha"), client: { db: makeDb } });
  return adapter;
}

test("catalog lists databases and collections with optional counts", async () => {
  const catalog = await fixture().mongoCatalog();
  assert.deepEqual(catalog.databases, ["alpha", "beta"]);
  assert.deepEqual(catalog.collections.map((c) => [c.name, c.type, c.estimatedCount]), [
    ["a", "collection", 12], ["z", "view", undefined],
  ]);
});
test("switching updates the active database only after a successful listing", async () => {
  const adapter = fixture();
  assert.equal((await adapter.mongoCatalog("beta")).database, "beta");
  await assert.rejects(adapter.mongoCatalog("denied"), /Collection listing denied/);
  assert.equal((await adapter.mongoCatalog()).database, "beta");
  await assert.rejects(adapter.mongoCatalog("bad/name"), /valid MongoDB database name/);
});
