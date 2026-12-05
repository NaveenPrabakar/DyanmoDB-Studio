import { DynamoDBClient, ListTablesCommand, DescribeTableCommand, ScanCommand, QueryCommand, PutItemCommand, DeleteItemCommand, GetItemCommand, ExecuteStatementCommand, BatchWriteItemCommand, CreateTableCommand, UpdateTableCommand, DeleteTableCommand, DescribeTimeToLiveCommand, UpdateTimeToLiveCommand, type TableDescription, type UpdateTableCommandInput, type KeySchemaElement, type AttributeDefinition, type AttributeValue } from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { fromIni } from "@aws-sdk/credential-providers";
import type { DatabaseAdapter } from "@nosql-studio/database-core";
import type { ConnectionConfig, Item, ItemsPage, ItemsRequest, CreateTableSpec, GsiSpec, KeyDef, KeySchemaEntry, TableChange, StatementRequest, StatementResult, TableDetails } from "@nosql-studio/shared-types";

const mapKeys = (keys: KeySchemaElement[] = [], defs: AttributeDefinition[] = []): KeySchemaEntry[] =>
  keys.map((k) => ({
    name: k.AttributeName!,
    type: k.KeyType as "HASH" | "RANGE",
    attrType: defs.find((d) => d.AttributeName === k.AttributeName)?.AttributeType,
  }));

// Items cross the wire as plain JSON. Sets and binary can't be plain JSON, so they get a tag and round-trip losslessly.
function revive(v: unknown): unknown {
  if (v instanceof Set) return { $set: [...v].map(revive) };
  if (v instanceof Uint8Array) return { $binary: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
  return v;
}
function unrevive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unrevive);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.$set)) return new Set(o.$set.map(unrevive));
    if (typeof o.$binary === "string") return Buffer.from(o.$binary, "base64");
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, unrevive(x)]));
  }
  return v;
}
const toPlain = (av: Record<string, AttributeValue>): Item => revive(unmarshall(av)) as Item;
const toAv = (item: Item) => marshall(unrevive(item) as Record<string, unknown>, { removeUndefinedValues: true });

const keySchema = (pk: KeyDef, sk?: KeyDef): KeySchemaElement[] => [
  { AttributeName: pk.name, KeyType: "HASH" },
  ...(sk ? [{ AttributeName: sk.name, KeyType: "RANGE" as const }] : []),
];
/** Attribute definitions for a set of keys. The same attribute with two different types is an error DynamoDB words badly. */
const attrDefs = (keys: KeyDef[]): AttributeDefinition[] => {
  const seen = new Map<string, KeyDef["type"]>();
  for (const k of keys) {
    const prev = seen.get(k.name);
    if (prev && prev !== k.type) throw new Error(`Attribute "${k.name}" is used with two different types (${prev} and ${k.type}).`);
    seen.set(k.name, k.type);
  }
  return [...seen].map(([AttributeName, AttributeType]) => ({ AttributeName, AttributeType }));
};
const gsiKeys = (g: GsiSpec): KeyDef[] => [g.partitionKey, ...(g.sortKey ? [g.sortKey] : [])];
const gsiCreate = (g: GsiSpec, tp?: { read: number; write: number }) => ({
  IndexName: g.name,
  KeySchema: keySchema(g.partitionKey, g.sortKey),
  Projection: { ProjectionType: g.projection },
  ProvisionedThroughput: tp ? { ReadCapacityUnits: tp.read, WriteCapacityUnits: tp.write } : undefined,
});
const isProvisioned = (t: TableDescription) =>
  t.BillingModeSummary?.BillingMode ? t.BillingModeSummary.BillingMode === "PROVISIONED" : (t.ProvisionedThroughput?.ReadCapacityUnits ?? 0) > 0;

export class DynamoDbAdapter implements DatabaseAdapter {
  readonly engine = "dynamodb" as const;
  private client: DynamoDBClient | null = null;

  async connect(c: ConnectionConfig) {
    const credentials =
      c.auth === "keys" && c.accessKeyId && c.secretAccessKey
        ? { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken || undefined }
        : c.auth === "profile"
          ? fromIni({ profile: c.profile || "default" })
          : c.auth === "local"
            ? { accessKeyId: "local", secretAccessKey: "local" }
            : undefined; // "default": AWS credential chain (env vars, SSO, IAM role)
    const client = new DynamoDBClient({ region: c.region, endpoint: c.endpoint || undefined, credentials });
    await client.send(new ListTablesCommand({ Limit: 1 })); // connection test; throws on bad creds/endpoint
    this.client = client;
  }

  private get db() {
    if (!this.client) throw new Error("Not connected");
    return this.client;
  }

  async listTables() {
    const names: string[] = [];
    let start: string | undefined;
    do {
      const out = await this.db.send(new ListTablesCommand({ ExclusiveStartTableName: start }));
      names.push(...(out.TableNames ?? []));
      start = out.LastEvaluatedTableName;
    } while (start);
    return names.sort();
  }

  async describeTable(name: string): Promise<TableDetails> {
    const t = (await this.db.send(new DescribeTableCommand({ TableName: name }))).Table!;
    const defs = t.AttributeDefinitions;
    let ttl: TableDetails["ttl"];
    try { // needs dynamodb:DescribeTimeToLive; the rest still works without it
      const d = (await this.db.send(new DescribeTimeToLiveCommand({ TableName: name }))).TimeToLiveDescription;
      ttl = { enabled: d?.TimeToLiveStatus === "ENABLED" || d?.TimeToLiveStatus === "ENABLING", status: d?.TimeToLiveStatus, attribute: d?.AttributeName };
    } catch { ttl = undefined; }
    const prov = isProvisioned(t);
    return {
      name,
      arn: t.TableArn,
      status: t.TableStatus,
      itemCount: t.ItemCount,
      sizeBytes: t.TableSizeBytes,
      billingMode: t.BillingModeSummary?.BillingMode ?? (prov ? "PROVISIONED" : undefined),
      provisioned: prov ? { read: t.ProvisionedThroughput?.ReadCapacityUnits ?? 0, write: t.ProvisionedThroughput?.WriteCapacityUnits ?? 0 } : undefined,
      deletionProtection: t.DeletionProtectionEnabled ?? false,
      ttl,
      streams: { enabled: !!t.StreamSpecification?.StreamEnabled, viewType: t.StreamSpecification?.StreamViewType },
      attributes: (defs ?? []).map((d) => ({ name: d.AttributeName!, type: d.AttributeType as KeyDef["type"] })),
      keys: mapKeys(t.KeySchema, defs),
      indexes: [
        ...(t.GlobalSecondaryIndexes ?? []).map((i) => ({ name: i.IndexName!, kind: "GSI" as const, keys: mapKeys(i.KeySchema, defs), projection: i.Projection?.ProjectionType, status: i.IndexStatus, backfilling: i.Backfilling })),
        ...(t.LocalSecondaryIndexes ?? []).map((i) => ({ name: i.IndexName!, kind: "LSI" as const, keys: mapKeys(i.KeySchema, defs), projection: i.Projection?.ProjectionType })),
      ],
    };
  }

  async createTable(spec: CreateTableSpec) {
    const b = spec.billing;
    await this.db.send(new CreateTableCommand({
      TableName: spec.name,
      AttributeDefinitions: attrDefs([spec.partitionKey, ...(spec.sortKey ? [spec.sortKey] : []), ...spec.gsis.flatMap(gsiKeys)]),
      KeySchema: keySchema(spec.partitionKey, spec.sortKey),
      BillingMode: b.mode === "provisioned" ? "PROVISIONED" : "PAY_PER_REQUEST",
      ProvisionedThroughput: b.mode === "provisioned" ? { ReadCapacityUnits: b.read, WriteCapacityUnits: b.write } : undefined,
      // On a provisioned table every index needs its own capacity; default to the table's.
      GlobalSecondaryIndexes: spec.gsis.length ? spec.gsis.map((g) => gsiCreate(g, b.mode === "provisioned" ? (g.provisioned ?? b) : undefined)) : undefined,
      DeletionProtectionEnabled: spec.deletionProtection || undefined,
    }));
  }

  async alterTable(name: string, c: TableChange) {
    const update = (input: Omit<UpdateTableCommandInput, "TableName">) => this.db.send(new UpdateTableCommand({ TableName: name, ...input }));
    const describe = async () => (await this.db.send(new DescribeTableCommand({ TableName: name }))).Table!;
    switch (c.kind) {
      case "addGsi": {
        const t = await describe();
        const tp = isProvisioned(t) ? (c.gsi.provisioned ?? { read: t.ProvisionedThroughput?.ReadCapacityUnits ?? 1, write: t.ProvisionedThroughput?.WriteCapacityUnits ?? 1 }) : undefined;
        const existing = (t.AttributeDefinitions ?? []).map((d) => ({ name: d.AttributeName!, type: d.AttributeType as KeyDef["type"] }));
        await update({ AttributeDefinitions: attrDefs([...existing, ...gsiKeys(c.gsi)]), GlobalSecondaryIndexUpdates: [{ Create: gsiCreate(c.gsi, tp) }] });
        return;
      }
      case "deleteGsi":
        await update({ GlobalSecondaryIndexUpdates: [{ Delete: { IndexName: c.indexName } }] });
        return;
      case "billing": {
        if (c.billing.mode === "on-demand") { await update({ BillingMode: "PAY_PER_REQUEST" }); return; }
        const { read, write } = c.billing;
        const t = await describe();
        const gsis = t.GlobalSecondaryIndexes ?? [];
        // Moving on-demand -> provisioned: DynamoDB wants a capacity for every existing index in the same call.
        await update({
          BillingMode: "PROVISIONED",
          ProvisionedThroughput: { ReadCapacityUnits: read, WriteCapacityUnits: write },
          GlobalSecondaryIndexUpdates: gsis.length && !isProvisioned(t) ? gsis.map((g) => ({ Update: { IndexName: g.IndexName!, ProvisionedThroughput: { ReadCapacityUnits: read, WriteCapacityUnits: write } } })) : undefined,
        });
        return;
      }
      case "deletionProtection":
        await update({ DeletionProtectionEnabled: c.enabled });
        return;
      case "ttl": {
        // DynamoDB wants the attribute name even when switching TTL off, so look up the current one.
        const attribute = c.attribute ?? (await this.db.send(new DescribeTimeToLiveCommand({ TableName: name }))).TimeToLiveDescription?.AttributeName;
        if (!attribute) throw new Error("Enter the attribute that holds each item's expiry time.");
        await this.db.send(new UpdateTimeToLiveCommand({ TableName: name, TimeToLiveSpecification: { Enabled: c.enabled, AttributeName: attribute } }));
        return;
      }
    }
  }

  async deleteTable(name: string) {
    await this.db.send(new DeleteTableCommand({ TableName: name }));
  }

  async queryItems(r: ItemsRequest): Promise<ItemsPage> {
    const t0 = Date.now();
    const base = {
      TableName: r.table,
      IndexName: r.indexName || undefined,
      Limit: r.limit,
      FilterExpression: r.filter || undefined,
      ExpressionAttributeNames: r.names && Object.keys(r.names).length ? r.names : undefined,
      ExpressionAttributeValues: r.values && Object.keys(r.values).length ? toAv(r.values) : undefined,
      ExclusiveStartKey: r.startKey ? toAv(r.startKey) : undefined,
      ReturnConsumedCapacity: "TOTAL" as const,
    };
    const out =
      r.mode === "query"
        ? await this.db.send(new QueryCommand({ ...base, KeyConditionExpression: r.keyCondition, ScanIndexForward: r.forward ?? true }))
        : await this.db.send(new ScanCommand(base));
    return {
      items: (out.Items ?? []).map(toPlain),
      lastKey: out.LastEvaluatedKey ? toPlain(out.LastEvaluatedKey) : null,
      count: out.Count ?? 0,
      scannedCount: out.ScannedCount ?? 0,
      consumedCapacity: out.ConsumedCapacity?.CapacityUnits,
      ms: Date.now() - t0,
    };
  }

  async getItem(table: string, key: Item) {
    const out = await this.db.send(new GetItemCommand({ TableName: table, Key: toAv(key), ConsistentRead: true }));
    return out.Item ? toPlain(out.Item) : null;
  }

  async putItem(table: string, item: Item) {
    await this.db.send(new PutItemCommand({ TableName: table, Item: toAv(item) }));
  }

  async deleteItem(table: string, key: Item) {
    await this.db.send(new DeleteItemCommand({ TableName: table, Key: toAv(key) }));
  }

  async batchPut(table: string, items: Item[], keyNames: string[]) {
    // The same key twice in one batch is a DynamoDB error. Last one wins, exactly like sequential puts would.
    const unique = new Map<string, Item>();
    for (const it of items) unique.set(JSON.stringify(keyNames.map((k) => it[k])), it);
    let failed = 0;
    let firstError: string | undefined;
    const fail = (e: unknown) => { failed++; firstError ??= e instanceof Error ? e.message : String(e); };

    type Req = { PutRequest: { Item: Record<string, AttributeValue> } };
    let pending: Req[] = [];
    for (const it of unique.values()) {
      try { pending.push({ PutRequest: { Item: toAv(it) } }); } catch (e) { fail(e); }
    }
    for (let attempt = 0; pending.length; ) {
      try {
        const out = await this.db.send(new BatchWriteItemCommand({ RequestItems: { [table]: pending } }));
        pending = (out.UnprocessedItems?.[table] ?? []) as Req[];
        if (pending.length && ++attempt > 8) { pending.forEach(() => fail(new Error("Throttled: gave up after 8 retries"))); break; }
        if (pending.length) await new Promise((r) => setTimeout(r, Math.min(5000, 50 * 2 ** attempt)));
      } catch (e) {
        if ((e as Error).name === "ResourceNotFoundException") throw e; // wrong table: stop everything
        // One bad item (too large, empty key...) fails the whole batch call, so go one by one to find it.
        for (const p of pending) {
          try { await this.db.send(new PutItemCommand({ TableName: table, Item: p.PutRequest.Item })); } catch (err) { fail(err); }
        }
        break;
      }
    }
    return { written: items.length - failed, failed, firstError };
  }

  async executeStatement(r: StatementRequest): Promise<StatementResult> {
    const t0 = Date.now();
    const out = await this.db.send(new ExecuteStatementCommand({
      Statement: r.statement,
      Parameters: r.parameters?.length ? r.parameters.map((p) => toAv({ p }).p) : undefined, // values for ? placeholders
      Limit: r.limit,
      NextToken: r.nextToken,
      ReturnConsumedCapacity: "TOTAL",
    }));
    return { items: (out.Items ?? []).map(toPlain), nextToken: out.NextToken ?? null, ms: Date.now() - t0, consumedCapacity: out.ConsumedCapacity?.CapacityUnits };
  }

  async disconnect() {
    this.client?.destroy();
    this.client = null;
  }
}
