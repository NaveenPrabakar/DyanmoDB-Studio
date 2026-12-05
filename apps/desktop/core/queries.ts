import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { SavedQuery, SaveQueryInput } from "@nosql-studio/shared-types";

let file = "";

export const configureQueryStore = (f: string) => { file = f; };

const read = (): SavedQuery[] => {
  if (!file) return [];
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(value.queries) ? value.queries : [];
  } catch {
    return [];
  }
};

const write = (queries: SavedQuery[]) => {
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, queries }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
};

export const listQueries = (): SavedQuery[] =>
  read().sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));

export const saveQuery = (input: SaveQueryInput): SavedQuery[] => {
  const list = read();
  const now = Date.now();
  const prev = input.id ? list.find((q) => q.id === input.id) : undefined;
  const query: SavedQuery = {
    id: prev?.id ?? crypto.randomUUID(),
    name: input.name.trim(),
    folder: input.folder?.trim() || "Unfiled",
    statement: input.statement,
    parameters: input.parameters,
    favorite: input.favorite ?? prev?.favorite ?? false,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };
  write(prev ? list.map((q) => (q.id === prev.id ? query : q)) : [...list, query]);
  return listQueries();
};

export const deleteQuery = (id: string): SavedQuery[] => {
  write(read().filter((q) => q.id !== id));
  return listQueries();
};
