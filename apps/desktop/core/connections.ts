import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ConnectionConfig, SavedConnection } from "@nosql-studio/shared-types";

/** Encrypts the access keys at rest. Electron backs it with the OS keychain, the web server with a passphrase. */
export interface SecretBox { readonly available: boolean; encrypt(plain: string): string; decrypt(cipher: string): string }

type SecretFields = "accessKeyId" | "secretAccessKey" | "sessionToken";
type StoredConnection = Omit<ConnectionConfig, SecretFields> & { secrets?: string };

const noBox: SecretBox = { available: false, encrypt: () => { throw new Error("No secret storage"); }, decrypt: () => { throw new Error("No secret storage"); } };
let file = "";
let box: SecretBox = noBox;

export const configureConnectionStore = (o: { file: string; box: SecretBox }) => { file = o.file; box = o.box; };
export const canStoreSecrets = () => box.available;

/** AES-256-GCM with a key derived from a passphrase. Without a passphrase, keys are simply not stored. */
export function passphraseBox(passphrase?: string): SecretBox {
  if (!passphrase) return noBox;
  const key = crypto.scryptSync(passphrase, "nosql-studio.v1", 32);
  return {
    available: true,
    encrypt(plain) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
    },
    decrypt(cipher) {
      const raw = Buffer.from(cipher, "base64");
      const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    },
  };
}

const read = (): StoredConnection[] => {
  try { return JSON.parse(fs.readFileSync(file, "utf8")).connections ?? []; } catch { return []; }
};
const write = (connections: StoredConnection[]) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, connections }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
};

const toSaved = (r: StoredConnection): SavedConnection => ({
  id: r.id, name: r.name, engine: r.engine, region: r.region, auth: r.auth,
  profile: r.profile, endpoint: r.endpoint, readOnly: r.readOnly ?? true, allowSchemaChanges: r.allowSchemaChanges ?? false, hasSecret: !!r.secrets,
});

export const listSaved = (): SavedConnection[] => read().map(toSaved);

/** If the UI sent a saved connection without keys, fill them in from storage. */
export function withStoredSecrets(c: ConnectionConfig): ConnectionConfig {
  if (c.auth !== "keys" || c.accessKeyId) return c;
  const stored = read().find((r) => r.id === c.id);
  if (!stored?.secrets) return c;
  try { return { ...c, ...JSON.parse(box.decrypt(stored.secrets)) }; } catch { return c; }
}

export function saveConnection(c: ConnectionConfig): void {
  const list = read();
  const prev = list.find((r) => r.id === c.id);
  const { accessKeyId, secretAccessKey, sessionToken, ...rest } = c;
  let secrets = c.auth === "keys" ? prev?.secrets : undefined; // blank keys on an edit mean "keep the stored ones"
  if (c.auth === "keys" && accessKeyId && secretAccessKey && box.available) {
    secrets = box.encrypt(JSON.stringify({ accessKeyId, secretAccessKey, sessionToken: sessionToken || undefined }));
  }
  const rec: StoredConnection = { ...rest, ...(secrets ? { secrets } : {}) };
  write(prev ? list.map((r) => (r.id === c.id ? rec : r)) : [...list, rec]);
}

export const deleteSaved = (id: string) => write(read().filter((r) => r.id !== id));
