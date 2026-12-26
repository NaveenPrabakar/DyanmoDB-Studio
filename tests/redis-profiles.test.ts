import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { RedisConnectionConfig } from "@nosql-studio/shared-types";
import { RedisDbAdapter, redisConnectionUrl } from "../packages/redis-adapter/src/index";
import { configureConnectionStore, passphraseBox } from "../apps/desktop/core/connections";
import { studioService } from "../apps/desktop/core/service";

const profile: RedisConnectionConfig = {
  id: "redis-profile", name: "Local Redis", engine: "redis", auth: "uri",
  region: "redis", host: "127.0.0.1", port: 6379,
  redis: { database: 2, topology: "standalone" }, environment: "development",
};

test("Redis profile resolves host and URI with the selected database", () => {
  assert.equal(redisConnectionUrl(profile), "redis://127.0.0.1:6379/2");
  assert.equal(redisConnectionUrl({ ...profile, connectionString: "rediss://example.test:6380/4" }), "rediss://example.test:6380/2");
  assert.equal(redisConnectionUrl({ ...profile, host: "::1" }), "redis://[::1]:6379/2");
  assert.throws(() => redisConnectionUrl({ ...profile, connectionString: "https://example.test" }), /valid redis/);
  assert.throws(() => redisConnectionUrl({ ...profile, redis: { database: -1, topology: "standalone" } }), /database number/);
});

test("Redis connection tests release clients on success and failure", async () => {
  const clients: { isOpen: boolean; connect(): Promise<void>; ping(): Promise<void>; destroy(): void; on(): void }[] = [];
  let fail = false;
  const factory = (() => {
    const client = {
      isOpen: false,
      async connect() { this.isOpen = true; },
      async ping() { if (fail) throw new Error("Unavailable"); },
      destroy() { this.isOpen = false; },
      on() {},
    };
    clients.push(client);
    return client;
  }) as unknown as NonNullable<ConstructorParameters<typeof RedisDbAdapter>[0]>;
  const adapter = new RedisDbAdapter(factory);
  await adapter.connect(profile);
  assert.equal(clients[0].isOpen, true);
  await adapter.disconnect();
  assert.equal(clients[0].isOpen, false);
  fail = true;
  await assert.rejects(adapter.connect(profile), /Unavailable/);
  assert.equal(clients[1].isOpen, false);
});

test("Redis profiles can be saved, edited and duplicated", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-redis-profile-"));
  configureConnectionStore({ file: path.join(dir, "connections.json"), box: passphraseBox() });
  try {
    const saved = await studioService.saveConnection(profile);
    assert.ok(saved.ok, JSON.stringify(saved));
    const edited = await studioService.saveConnection({ ...profile, name: "Edited", redis: { database: 3, topology: "standalone" } });
    assert.ok(edited.ok, JSON.stringify(edited));
    const copied = await studioService.duplicateConnection(profile.id, randomUUID(), "Copy");
    assert.ok(copied.ok, JSON.stringify(copied));
    const list = await studioService.listConnections();
    assert.ok(list.ok);
    if (!list.ok) return;
    assert.deepEqual(list.data.connections.map((c) => [c.name, c.redis?.database]), [["Edited", 3], ["Copy", 3]]);
    const invalid = await studioService.testConnection({ ...profile, connectionString: "http://example.test" });
    assert.equal(invalid.ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
