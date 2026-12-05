import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { OpEntry } from "@nosql-studio/shared-types";

// An append-only JSON-lines file: one entry per line, newest last. It records every change made through the app.
const MAX_BYTES = 5 * 1024 * 1024; // when the file passes this, keep only the newest KEEP entries
const KEEP = 4000;

let file = "";
let lastError: string | undefined;

export const configureOpLog = (f: string) => { file = f; };
export type NewOp = Omit<OpEntry, "id" | "at">;

/** Never throws: a logging problem must not stop (or hide) the change itself. It is surfaced via listOps().logError. */
export function appendOp(op: NewOp): OpEntry {
  const entry: OpEntry = { id: crypto.randomUUID(), at: Date.now(), ...op };
  if (!file) return entry;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(entry) + "\n", { mode: 0o600 });
    lastError = undefined;
    if (fs.statSync(file).size > MAX_BYTES) rotate();
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
  }
  return entry;
}

const readAll = (): OpEntry[] => {
  try {
    return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line) as OpEntry]; } catch { return []; } // skip a damaged line, keep the rest
    });
  } catch { return []; }
};

function rotate() {
  fs.writeFileSync(file, readAll().slice(-KEEP).map((e) => JSON.stringify(e)).join("\n") + "\n", { mode: 0o600 });
}

export function listOps(limit: number): { entries: OpEntry[]; total: number; logError?: string } {
  const all = readAll();
  return { entries: all.slice(-limit).reverse(), total: all.length, logError: lastError }; // newest first
}
export const getOp = (id: string) => readAll().find((e) => e.id === id);
export const clearOps = () => { if (file) fs.rmSync(file, { force: true }); };
