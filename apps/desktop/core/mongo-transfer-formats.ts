import fs from "node:fs";
import readline from "node:readline";
import { BSON } from "mongodb";
import type { Item } from "@nosql-studio/shared-types";

const MAX_TEXT = 32 * 1024 * 1024;

export function parseMongoRecord(text: string): Item {
  let value: unknown;
  try { value = BSON.EJSON.parse(text, { relaxed: false }); }
  catch { throw new Error("Invalid JSON or Extended JSON."); }
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype)
    throw new Error("Expected a document.");
  return value as Item;
}

export const mongoJson = (item: Item) => BSON.EJSON.stringify(item, { relaxed: false });
export const mongoPreview = (item: Item) => BSON.EJSON.serialize(item, { relaxed: false }) as Item;

async function* jsonValues(file: string): AsyncGenerator<string> {
  let started = false, array = false, ended = false, inString = false, escape = false, depth = 0;
  let value = "", afterComma = false;
  for await (const chunk of fs.createReadStream(file, { encoding: "utf8" }) as AsyncIterable<string>) {
    for (const ch of chunk) {
      if (!started) {
        if (/\s/.test(ch) || ch === "\uFEFF") continue;
        started = true;
        if (ch === "[") { array = true; continue; }
      }
      if (ended) {
        if (!/\s/.test(ch)) throw new Error("Unexpected content after the JSON array.");
        continue;
      }
      if (!inString && depth === 0 && array && (ch === "," || ch === "]")) {
        if (value.trim()) { yield value.trim(); value = ""; afterComma = ch === ","; }
        else if (ch === "," || afterComma) throw new Error("Empty JSON array element.");
        if (ch === "]") ended = true;
        continue;
      }
      value += ch;
      if (value.length > MAX_TEXT) throw new Error("A JSON document exceeds the transfer size limit.");
      if (inString) {
        if (escape) escape = false;
        else if (ch === "\\") escape = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") {
        depth--;
        if (depth < 0) throw new Error("Unexpected JSON closing delimiter.");
      }
    }
  }
  if (array && !ended) throw new Error("The JSON array is incomplete.");
  if (!array && value.trim()) yield value.trim();
}

export async function* readMongoRecords(file: string, format: "json" | "jsonl" | "bson"): AsyncGenerator<{ item: Item } | { error: string }> {
  if (format === "bson") {
    let pending = Buffer.alloc(0);
    for await (const chunk of fs.createReadStream(file)) {
      pending = Buffer.concat([pending, chunk as Buffer]);
      while (pending.length >= 4) {
        const length = pending.readInt32LE(0);
        if (length < 5 || length > 16 * 1024 * 1024) throw new Error("Invalid BSON document length.");
        if (pending.length < length) break;
        const bytes = pending.subarray(0, length);
        try { yield { item: BSON.deserialize(bytes, { promoteValues: false }) as Item }; }
        catch (e) { yield { error: e instanceof Error ? e.message : String(e) }; }
        pending = pending.subarray(length);
      }
    }
    if (pending.length) throw new Error("The BSON file ends in the middle of a document.");
    return;
  }
  const parse = (text: string): { item: Item } | { error: string } => {
    try { return { item: parseMongoRecord(text) }; }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  };
  if (format === "jsonl") {
    const lines = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
    for await (const line of lines) if (line.trim()) yield parse(line.replace(/^\uFEFF/, ""));
  } else {
    for await (const value of jsonValues(file)) yield parse(value);
  }
}
