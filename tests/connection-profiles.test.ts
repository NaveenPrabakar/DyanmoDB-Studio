import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureConnectionStore, listSaved, passphraseBox, saveConnection, withStoredSecrets } from "../apps/desktop/core/connections.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nosql-mongodb-profile-"));
const file = path.join(dir, "connections.json");
const uri = "mongodb://profile-user:do-not-leak@example.test:27017/app?authSource=admin";

try {
  configureConnectionStore({ file, box: passphraseBox("test-only-passphrase") });
  const profile = {
    id: "mongo-profile", name: "Mongo integration", engine: "mongodb" as const,
    region: "mongodb", auth: "uri" as const, connectionString: uri,
    database: "app", host: "example.test", port: 27017, tlsEnabled: true,
    environment: "development" as const, readOnly: true, allowSchemaChanges: false,
  };

  saveConnection(profile);
  const onDisk = fs.readFileSync(file, "utf8");
  assert.equal(onDisk.includes(uri), false, "MongoDB URI must not be stored in plaintext");
  assert.equal(onDisk.includes("do-not-leak"), false, "URI credentials must not be stored in plaintext");

  const saved = listSaved()[0];
  assert.equal(saved.engine, "mongodb");
  assert.equal(saved.database, "app");
  assert.equal(saved.hasSecret, true);
  assert.equal("connectionString" in saved, false, "saved renderer data must not expose the URI");

  const restored = withStoredSecrets({ ...profile, connectionString: undefined });
  assert.equal(restored.connectionString, uri);

  // Changing the engine must discard credentials that are no longer applicable.
  saveConnection({ ...profile, engine: "dynamodb", auth: "default", connectionString: undefined });
  const afterEngineChange = fs.readFileSync(file, "utf8");
  assert.equal(afterEngineChange.includes(uri), false);
  assert.equal(listSaved()[0].hasSecret, false);

  configureConnectionStore({ file, box: passphraseBox() });
  const unavailable = path.join(dir, "without-secret-storage.json");
  configureConnectionStore({ file: unavailable, box: passphraseBox() });
  saveConnection({ ...profile, id: "no-secret-box" });
  assert.equal(fs.readFileSync(unavailable, "utf8").includes(uri), false);
  assert.equal(listSaved()[0].hasSecret, false);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
