import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePipeline } from "../packages/mongodb-adapter/src/aggregation";
import { MongoDbAdapter } from "../packages/mongodb-adapter/src/index";

test("pipeline validation reports the stage and rejects output stages", () => {
  assert.deepEqual(parsePipeline('[{"$match":{"status":"active"}},{"$limit":3}]'), [
    { $match: { status: "active" } }, { $limit: 3 },
  ]);
  assert.throws(() => parsePipeline("{"), /valid JSON/);
  assert.throws(() => parsePipeline("{}"), /array/);
  assert.throws(() => parsePipeline('[{"$match":{}},{}]'), /Stage 2/);
  assert.throws(() => parsePipeline('[{"$out":"archive"}]'), /Stage 1.*writes data/);
  assert.throws(() => parsePipeline('[{"$merge":"archive"}]'), /writes data/);
});

test("aggregation bounds results and closes the cursor", async () => {
  let limit = 0, closed = false;
  const cursor = {
    limit(n: number) { limit = n; return this; },
    async toArray() { return [{ n: 1 }, { n: 2 }, { n: 3 }]; },
    async close() { closed = true; },
  };
  const adapter = new MongoDbAdapter();
  Object.assign(adapter, { client: {}, database: { collection: () => ({ aggregate: () => cursor }) } });
  const result = await adapter.mongoAggregate({ collection: "docs", pipeline: "[]", limit: 2, requestId: "test" });
  assert.equal(limit, 3);
  assert.equal(result.items.length, 2);
  assert.equal(result.truncated, true);
  assert.equal(closed, true);
});

test("cancellation reports a cancelled aggregation and closes the cursor", async () => {
  let closed = false;
  const adapter = new MongoDbAdapter();
  Object.assign(adapter, { client: {}, database: { collection: () => ({
    aggregate: (_pipeline: unknown, options: { signal: AbortSignal }) => ({
      limit() { return this; },
      toArray: () => new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })),
      async close() { closed = true; },
    }),
  }) } });
  const running = adapter.mongoAggregate({ collection: "docs", pipeline: "[]", limit: 2, requestId: "cancel" });
  await adapter.mongoCancelAggregate("cancel");
  await assert.rejects(running, /cancelled/);
  assert.equal(closed, true);
});
