import assert from "node:assert/strict";
import { test } from "node:test";
import { REDIS_KEY_TYPES, type RedisConnectionConfig, type RedisTransferRecord } from "@nosql-studio/shared-types";
import {
  createAdapter, getEngineCapabilities, requireEngineCapability, requireRedisOperations,
  RedisDatabaseAdapter, UnsupportedEngineOperationError, UnregisteredEngineError, type DatabaseAdapter,
} from "../packages/database-core/src/index";

test("Redis contracts describe standalone key types and remain separate from table and document features", () => {
  const redis = getEngineCapabilities("redis");
  assert.equal(redis.engine, "redis");
  if (redis.engine !== "redis") throw new Error("Expected Redis capabilities");
  assert.equal(redis.topology, "standalone");
  assert.deepEqual(redis.keyTypes, ["string", "hash", "list", "set", "sorted-set", "stream"]);
  assert.deepEqual(redis.keyTypes, REDIS_KEY_TYPES);
  requireEngineCapability("redis", "redis-streams");
  requireEngineCapability("redis", "redis-expiration");
  assert.throws(() => requireEngineCapability("redis", "partiql"), UnsupportedEngineOperationError);
  assert.throws(() => requireEngineCapability("redis", "mongo-find"), UnsupportedEngineOperationError);
});

test("existing engines expose their own capabilities", () => {
  requireEngineCapability("dynamodb", "tables");
  requireEngineCapability("dynamodb", "partiql");
  requireEngineCapability("mongodb", "mongo-find");
  requireEngineCapability("mongodb", "aggregation");
  for (const engine of ["dynamodb", "mongodb"] as const) {
    assert.throws(() => requireEngineCapability(engine, "redis-keyspace"), (error: unknown) =>
      error instanceof UnsupportedEngineOperationError && error.engine === engine && error.feature === "redis-keyspace");
  }
});

test("unavailable adapters and operations fail explicitly", () => {
  assert.throws(() => createAdapter("redis"), UnregisteredEngineError);
  assert.throws(() => requireRedisOperations({ engine: "mongodb" } as DatabaseAdapter), UnsupportedEngineOperationError);
  assert.throws(() => requireRedisOperations({ engine: "redis" } as DatabaseAdapter), UnsupportedEngineOperationError);
});

test("Redis adapter base rejects table operations instead of treating keys as tables", async () => {
  class Stub extends RedisDatabaseAdapter {
    readonly redis = {} as import("@nosql-studio/shared-types").RedisOperations;
    async connect() {}
    async disconnect() {}
  }
  const adapter = new Stub();
  assert.equal(requireRedisOperations(adapter), adapter.redis);
  await assert.rejects(adapter.listTables(), UnsupportedEngineOperationError);
  await assert.rejects(adapter.executeStatement({ statement: "SELECT * FROM x" }), UnsupportedEngineOperationError);
  await assert.rejects(adapter.listBackups("x"), UnsupportedEngineOperationError);
});

test("Redis profiles and transfer records retain database, bytes and TTL independently", () => {
  const config: RedisConnectionConfig = {
    id: "local", name: "Local Redis", engine: "redis", auth: "uri", region: "local",
    host: "127.0.0.1", port: 6379, redis: { database: 2, topology: "standalone" },
  };
  const record: RedisTransferRecord = {
    version: 1, snapshot: {
      key: { encoding: "base64", data: "AP8=" },
      value: { type: "string", value: { encoding: "utf8", data: "hello" } },
      expiration: { kind: "expires", ttlMs: 1500 },
    },
  };
  assert.equal(config.redis.database, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(record)), record);
});
