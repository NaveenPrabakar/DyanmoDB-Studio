import { randomUUID } from "node:crypto";
import { BSON, type Document, type Sort } from "mongodb";
import type { MongoFindPage } from "@nosql-studio/shared-types";
const { EJSON } = BSON;

export function parseFindDocument(text: string | undefined, label: string): Document {
  if (!text?.trim()) return {};
  let value: unknown;
  try { value = EJSON.parse(text); }
  catch { throw new Error(`${label} must be valid JSON or Extended JSON.`); }
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error(`${label} must be a JSON document.`);
  }
  return value as Document;
}

export function parseFindSort(text?: string): Sort {
  const sort = parseFindDocument(text, "Sort");
  for (const direction of Object.values(sort)) {
    if (direction !== 1 && direction !== -1) throw new Error("Sort directions must be 1 or -1.");
  }
  if (!Object.hasOwn(sort, "_id")) sort._id = 1;
  return sort as Sort;
}

export interface DocumentCursor {
  next(): Promise<Document | null>;
  hasNext(): Promise<boolean>;
  close(): Promise<void>;
}

interface PageState {
  cursor: DocumentCursor;
  remaining: number;
  pageSize: number;
  total: number;
}

/** Keep native cursors on the server so BSON identifiers never become paging keys. */
export class MongoFindPages {
  private pages = new Map<string, { state: PageState; timer: ReturnType<typeof setTimeout> }>();
  constructor(private ttlMs = 60_000, private capacity = 16) {}

  async start(cursor: DocumentCursor, limit: number, pageSize: number): Promise<MongoFindPage> {
    return this.read({ cursor, remaining: limit, pageSize, total: 0 });
  }

  async next(token: string): Promise<MongoFindPage> {
    const entry = this.pages.get(token);
    if (!entry) throw new Error("This result cursor has expired. Run the query again.");
    clearTimeout(entry.timer);
    this.pages.delete(token);
    return this.read(entry.state);
  }

  async close(token: string): Promise<void> {
    const entry = this.pages.get(token);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pages.delete(token);
    await entry.state.cursor.close();
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.pages.keys()].map((token) => this.close(token).catch(() => undefined)));
  }

  private async read(state: PageState): Promise<MongoFindPage> {
    const started = Date.now();
    const items: MongoFindPage["items"] = [];
    try {
      for (let i = 0; i < Math.min(state.remaining, state.pageSize); i++) {
        const doc = await state.cursor.next();
        if (doc === null) break;
        const item = EJSON.serialize(doc, { relaxed: true }) as MongoFindPage["items"][number];
        // Identifiers must round-trip exactly when a document is opened for editing.
        if (Object.hasOwn(doc, "_id")) item._id = EJSON.serialize(doc._id, { relaxed: false });
        items.push(item);
      }
      state.remaining -= items.length;
      state.total += items.length;
      const more = await state.cursor.hasNext();
      let nextToken: string | null = null;
      const truncated = more && state.remaining === 0;
      if (more && !truncated) {
        if (this.pages.size >= this.capacity) await this.close(this.pages.keys().next().value!);
        nextToken = randomUUID();
        const token = nextToken;
        const timer = setTimeout(() => { void this.close(token).catch(() => undefined); }, this.ttlMs);
        timer.unref();
        this.pages.set(token, { state, timer });
      } else {
        await state.cursor.close();
      }
      return { items, nextToken, truncated, totalShown: state.total, ms: Date.now() - started };
    } catch (error) {
      await state.cursor.close().catch(() => undefined);
      throw error;
    }
  }
}
