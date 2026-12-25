import { BSON, MongoClient, MongoBulkWriteError, type Collection, type Db, type Document } from "mongodb";
import type { DatabaseAdapter } from "@nosql-studio/database-core";
import type { MongoFindRequest, MongoFindPage } from "@nosql-studio/shared-types";
import { MongoFindPages, parseFindDocument, parseFindSort } from "./find";
import { documentText, originalFilter, parseDocument, parseIdentifier, sameIdentifier } from "./documents";
import type { MongoDocumentChange } from "@nosql-studio/shared-types";
import type { MongoAggregateRequest, MongoAggregateResult } from "@nosql-studio/shared-types";
import { parsePipeline } from "./aggregation";
import type { MongoIndex, MongoIndexSpec, ExportSource } from "@nosql-studio/shared-types";
import type { ConnectionConfig, MongoCatalog, Item, ItemsPage, ItemsRequest, CreateTableSpec, PointInTimeRecoveryInfo, TableBackup, TableChange, StatementRequest, StatementResult, TableDetails, VectorSearchRequest, VectorSearchResponse } from "@nosql-studio/shared-types";

const unsupported = (operation: string): never => { throw new Error(`MongoDB does not support ${operation} through the shared database interface.`); };
const asDocument = (value: Item): Document => value as Document;
const fromDocument = (value: Document): Item => value as Item;
const safeMessage = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  const message = error.message.replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, "MongoDB connection URI");
  return `MongoDB operation failed: ${message}`;
};

export class MongoDbAdapter implements DatabaseAdapter {
  readonly engine = "mongodb" as const;
  private client: MongoClient | null = null;
  private database: Db | null = null;
  private pages = new MongoFindPages();
  private aggregations = new Map<string, AbortController>();

  async *mongoExportDocuments(source: Extract<ExportSource, { kind: "mongo" }>, limit: number, signal: AbortSignal): AsyncGenerator<Item> {
    const cursor = this.collection(source.collection).find(parseFindDocument(source.filter, "Filter"), {
      projection: parseFindDocument(source.projection, "Projection"), promoteValues: false, signal,
    }).sort(parseFindSort(source.sort)).limit(limit);
    try { for await (const doc of cursor) yield doc as Item; }
    finally { await cursor.close().catch(() => undefined); }
  }

  async mongoImportBatch(collection: string, items: Item[]): Promise<{ written: number; skipped: number; failed: number; firstError?: string }> {
    if (!items.length) return { written: 0, skipped: 0, failed: 0 };
    try {
      const result = await this.collection(collection).insertMany(items as never[], { ordered: false });
      return { written: result.insertedCount, skipped: 0, failed: 0 };
    } catch (error) {
      if (!(error instanceof MongoBulkWriteError)) throw error;
      const errors = Array.isArray(error.writeErrors) ? error.writeErrors : [error.writeErrors];
      const skipped = errors.filter((e) => e.code === 11000).length;
      const written = error.result.insertedCount;
      return { written, skipped, failed: Math.max(0, items.length - written - skipped),
        firstError: errors.find((e) => e.code !== 11000)?.errmsg ?? error.message };
    }
  }

  async mongoIndexes(collection: string): Promise<MongoIndex[]> {
    return (await this.collection(collection).listIndexes().toArray()).map(({ name, key, ...options }) => {
      const keys = Object.entries(key).flatMap(([field, direction]) => {
        if (field === "_ftsx" && key._fts === "text") return [];
        if (field === "_fts" && direction === "text" && options.weights) {
          return Object.keys(options.weights).map((textField) => ({ field: textField, direction: "text" }));
        }
        return [{ field, direction: direction as number | string }];
      });
      return {
        name: name ?? "unnamed", keys,
        options: BSON.EJSON.serialize(options, { relaxed: true }) as Record<string, unknown>,
      };
    });
  }

  async mongoCreateIndex(collection: string, spec: MongoIndexSpec): Promise<void> {
    const keys = new Map<string, 1 | -1 | "text" | "hashed">(spec.keys.map((k) => [k.field, k.direction]));
    if (keys.size !== spec.keys.length || !keys.size) throw new Error("Index fields must be unique and nonempty.");
    await this.collection(collection).createIndex(keys, {
      name: spec.name,
      ...(spec.unique !== undefined ? { unique: spec.unique } : {}),
      ...(spec.sparse !== undefined ? { sparse: spec.sparse } : {}),
      ...(spec.expireAfterSeconds !== undefined ? { expireAfterSeconds: spec.expireAfterSeconds } : {}),
      ...(spec.partialFilter?.trim() ? { partialFilterExpression: parseFindDocument(spec.partialFilter, "Partial filter") } : {}),
    });
  }

  async mongoDropIndex(collection: string, name: string): Promise<void> {
    if (name === "_id_" || name === "*") throw new Error("The _id index and wildcard deletion are unavailable.");
    await this.collection(collection).dropIndex(name);
  }

  async mongoAggregate(request: MongoAggregateRequest): Promise<MongoAggregateResult> {
    if (this.aggregations.has(request.requestId)) throw new Error("This aggregation is already running.");
    const pipeline = parsePipeline(request.pipeline);
    const controller = new AbortController();
    this.aggregations.set(request.requestId, controller);
    const started = Date.now();
    try {
      const cursor = this.collection(request.collection).aggregate(pipeline, {
        signal: controller.signal, maxTimeMS: 30_000,
      }).limit(request.limit + 1);
      try {
        const docs = await cursor.toArray();
        const items = docs.slice(0, request.limit).map((doc) =>
          BSON.EJSON.serialize(doc, { relaxed: true }) as MongoAggregateResult["items"][number]);
        return { items, truncated: docs.length > request.limit, ms: Date.now() - started };
      } finally { await cursor.close().catch(() => undefined); }
    } catch (error) {
      if (controller.signal.aborted) throw new Error("Aggregation cancelled.");
      throw error;
    } finally { this.aggregations.delete(request.requestId); }
  }

  async mongoCancelAggregate(requestId: string): Promise<void> {
    this.aggregations.get(requestId)?.abort();
  }

  async mongoGetDocument(collection: string, id: string): Promise<string> {
    const doc = await this.collection(collection).findOne(
      { _id: { $eq: parseIdentifier(id) } } as never, { promoteValues: false });
    if (!doc) throw new Error("This document no longer exists.");
    return documentText(doc);
  }

  async mongoChangeDocument(change: MongoDocumentChange): Promise<void> {
    const collection = this.collection(change.collection);
    if (change.kind === "create") {
      await collection.insertOne(parseDocument(change.document, "Document") as never);
      return;
    }
    const original = parseDocument(change.original, "Original document");
    const filter = originalFilter(original);
    if (change.kind === "replace") {
      const replacement = parseDocument(change.document, "Document");
      if (!Object.hasOwn(replacement, "_id") || !sameIdentifier(original._id, replacement._id)) {
        throw new Error("The _id of an existing document cannot be changed.");
      }
      const result = await collection.replaceOne(filter as never, replacement as never);
      if (result.matchedCount) return;
    } else {
      const result = await collection.deleteOne(filter as never);
      if (result.deletedCount) return;
    }
    const exists = await collection.findOne({ _id: { $eq: original._id } } as never, { projection: { _id: 1 } });
    throw new Error(exists ? "This document changed since it was opened. Reload it and try again." : "This document no longer exists.");
  }

  async mongoFind(request: MongoFindRequest): Promise<MongoFindPage> {
    if ("token" in request) return this.pages.next(request.token);
    const filter = parseFindDocument(request.filter, "Filter");
    const projection = parseFindDocument(request.projection, "Projection");
    const sort = parseFindSort(request.sort);
    const cursor = this.collection(request.collection).find(filter, { projection })
      .sort(sort).limit(request.limit + 1);
    return this.pages.start(cursor, request.limit, request.pageSize);
  }

  async mongoCloseCursor(token: string): Promise<void> { await this.pages.close(token); }

  async connect(config: ConnectionConfig): Promise<void> {
    if (this.client) await this.disconnect();
    const uri = config.connectionString?.trim() ||
      (config.host && config.database ? `mongodb://${config.host}:${config.port ?? 27017}/${encodeURIComponent(config.database)}` : "");
    if (!uri) throw new Error("A MongoDB connection URI, or host and database, is required.");
    let client: MongoClient | null = null;
    try {
      client = new MongoClient(uri, {
        ...(config.tlsEnabled === false ? { tls: false } : {}),
        ...(config.tlsCaCertificate ? {} : {}),
        serverSelectionTimeoutMS: 10000,
      });
      await client.connect();
      const db = config.database ? client.db(config.database) : client.db();
      await db.command({ ping: 1 });
      this.client = client;
      this.database = db;
    } catch (error) {
      await client?.close().catch(() => undefined);
      throw new Error(safeMessage(error), { cause: error });
    }
  }

  private get db(): Db {
    if (!this.client || !this.database) throw new Error("Not connected to MongoDB.");
    return this.database;
  }
  private collection(name: string): Collection<Document> {
    if (!name?.trim()) throw new Error("A collection name is required.");
    return this.db.collection(name);
  }

  async mongoCatalog(database?: string): Promise<MongoCatalog> {
    const current = this.db;
    if (database !== undefined && (!database.trim() || /[./\\\s"$*<>:|?\x00]/.test(database))) {
      throw new Error("Enter a valid MongoDB database name.");
    }
    const db = database ? this.client!.db(database) : current;
    let databases: string[] = [];
    let databaseListWarning: string | undefined;
    try {
      const result = await db.admin().listDatabases({ nameOnly: true });
      databases = result.databases.map((entry) => entry.name).sort();
    } catch {
      databaseListWarning = "Database listing is unavailable for this connection. The selected database can still be browsed.";
    }
    const collections = (await db.listCollections().toArray()).map((entry) => ({
      name: entry.name,
      type: entry.type ?? "collection",
      options: "options" in entry ? entry.options as Record<string, unknown> : undefined,
    })).sort((a, b) => a.name.localeCompare(b.name));
    if (!databases.includes(db.databaseName)) databases.push(db.databaseName);
    // Counts are optional and may be unavailable for views or restricted accounts.
    for (let offset = 0; offset < collections.length; offset += 8) {
      await Promise.all(collections.slice(offset, offset + 8).map(async (entry) => {
        try {
          const count = await db.collection(entry.name).estimatedDocumentCount({ maxTimeMS: 2000 });
          Object.assign(entry, { estimatedCount: count });
        } catch { /* Collection metadata remains available without a count. */ }
      }));
    }
    if (db !== current) {
      for (const controller of this.aggregations.values()) controller.abort();
      await this.pages.closeAll();
    }
    this.database = db;
    return { database: db.databaseName, databases, collections, databaseListWarning };
  }

  async listTables(): Promise<string[]> {
    return (await this.db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name).sort();
  }

  async describeTable(name: string): Promise<TableDetails> {
    const collection = this.collection(name);
    const [indexes, stats] = await Promise.all([
      collection.listIndexes().toArray(),
      this.db.command({ collStats: name }).catch(() => ({} as Document)),
    ]);
    const keys = indexes.filter((index) => index.name !== "_id_").flatMap((index) =>
      Object.keys(index.key ?? {}).map((key) => ({ name: key, type: "HASH" as const, attrType: "MIXED" })));
    return {
      name, status: "READY", itemCount: typeof stats.count === "number" ? stats.count : undefined,
      sizeBytes: typeof stats.storageSize === "number" ? stats.storageSize : undefined,
      attributes: [...new Map(keys.map((key) => [key.name, { name: key.name, type: "S" as const }])).values()],
      keys: indexes.find((index) => index.name === "_id_") ? [{ name: "_id", type: "HASH", attrType: "MIXED" }] : [],
      indexes: indexes.filter((index) => index.name !== "_id_").map((index) => ({
        name: index.name ?? "unnamed", kind: "GSI" as const,
        keys: Object.entries(index.key ?? {}).map(([key, direction]) => ({ name: key, type: "HASH" as const, attrType: String(direction) })),
        projection: index.expireAfterSeconds === undefined ? "ALL" : "TTL",
      })),
      vectorIndexes: [],
    };
  }

  async queryItems(request: ItemsRequest): Promise<ItemsPage> {
    const started = Date.now();
    let filter: Document = {};
    if (request.filter?.trim()) {
      try { filter = JSON.parse(request.filter) as Document; }
      catch { throw new Error("MongoDB filters must be valid JSON documents."); }
    }
    if (request.mode === "query" && request.keyCondition?.trim()) {
      try { filter = { ...filter, ...(JSON.parse(request.keyCondition) as Document) }; }
      catch { throw new Error("MongoDB query conditions must be valid JSON documents."); }
    }
    const cursor = this.collection(request.table).find(filter)
      .sort(request.forward === false ? { _id: -1 } : { _id: 1 })
      .limit(Math.max(1, Math.min(request.limit || 100, 1000)));
    if (request.startKey?._id !== undefined) cursor.filter({ _id: { $gt: request.startKey._id } });
    const items = (await cursor.toArray()).map(fromDocument);
    const last = items.at(-1);
    return { items, lastKey: last?._id !== undefined ? { _id: last._id } : null, count: items.length, scannedCount: items.length, ms: Date.now() - started };
  }

  async searchVectors(_request: VectorSearchRequest): Promise<VectorSearchResponse> {
    return unsupported("vector search");
  }
  async getItem(table: string, key: Item): Promise<Item | null> {
    const item = await this.collection(table).findOne(asDocument(key) as never);
    return item ? fromDocument(item) : null;
  }
  async putItem(table: string, item: Item): Promise<void> {
    if (item._id === undefined) await this.collection(table).insertOne(asDocument(item));
    else await this.collection(table).replaceOne({ _id: item._id } as never, asDocument(item), { upsert: true });
  }
  async deleteItem(table: string, key: Item): Promise<void> {
    const result = await this.collection(table).deleteOne(asDocument(key));
    if (!result.deletedCount) throw new Error("No matching MongoDB document was found.");
  }
  async createTable(spec: CreateTableSpec): Promise<void> {
    await this.db.createCollection(spec.name);
    await this.collection(spec.name).createIndex({ [spec.partitionKey.name]: 1 }, { name: `idx_${spec.partitionKey.name}` });
  }
  async alterTable(_table: string, _change: TableChange): Promise<void> {
    return unsupported("DynamoDB table schema changes, billing, TTL, and deletion protection");
  }
  async deleteTable(table: string): Promise<void> { await this.collection(table).drop(); }
  async executeStatement(_request: StatementRequest): Promise<StatementResult> {
    return unsupported("DynamoDB PartiQL statements; use the MongoDB JSON filter mode");
  }
  async batchPut(table: string, items: Item[], _keyNames: string[]): Promise<{ written: number; failed: number; firstError?: string }> {
    try {
      if (!items.length) return { written: 0, failed: 0 };
      const result = await this.collection(table).bulkWrite(items.map((item) => ({
        replaceOne: { filter: item._id === undefined ? { _id: { $exists: false } } : { _id: item._id }, replacement: asDocument(item), upsert: true },
      })) as never, { ordered: false });
      return { written: result.upsertedCount + result.modifiedCount, failed: 0 };
    } catch (error) {
      return { written: 0, failed: items.length, firstError: safeMessage(error) };
    }
  }
  async getRecoveryStatus(_table: string): Promise<PointInTimeRecoveryInfo> { return unsupported("point-in-time recovery"); }
  async listBackups(_table: string): Promise<TableBackup[]> { return unsupported("managed backup discovery"); }
  async updatePointInTimeRecovery(_table: string, _enabled: boolean): Promise<void> { return unsupported("point-in-time recovery configuration"); }
  async createBackup(_table: string, _backupName: string): Promise<void> { return unsupported("managed backups"); }
  async deleteBackup(_backupArn: string): Promise<void> { return unsupported("managed backup deletion"); }
  async restoreBackup(_backupArn: string, _targetTable: string): Promise<void> { return unsupported("managed backup restore"); }
  async restorePointInTime(_table: string, _targetTable: string, _restoreDateTime: Date): Promise<void> { return unsupported("point-in-time restore"); }
  async disconnect(): Promise<void> {
    for (const controller of this.aggregations.values()) controller.abort();
    await this.pages.closeAll();
    const client = this.client;
    this.client = null;
    this.database = null;
    await client?.close();
  }
}
