import { DynamoDBClient, ListTablesCommand, DescribeTableCommand, ScanCommand, QueryCommand, SearchVectorsCommand, PutItemCommand, DeleteItemCommand, GetItemCommand, ExecuteStatementCommand, BatchWriteItemCommand, CreateTableCommand, UpdateTableCommand, DeleteTableCommand, DescribeTimeToLiveCommand, UpdateTimeToLiveCommand, DescribeContinuousBackupsCommand, ListBackupsCommand, UpdateContinuousBackupsCommand, CreateBackupCommand, DeleteBackupCommand, RestoreTableFromBackupCommand, RestoreTableToPointInTimeCommand, type TableDescription, type UpdateTableCommandInput, type KeySchemaElement, type AttributeDefinition, type AttributeValue } from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { fromIni } from "@aws-sdk/credential-providers";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import type { DatabaseAdapter } from "@nosql-studio/database-core";
import type { ConnectionConfig, EngineConnectionConfig, EngineCapabilities, Item, ItemsPage, ItemsRequest, CreateTableSpec, GsiSpec, KeyDef, KeySchemaEntry, PointInTimeRecoveryInfo, TableBackup, TableChange, StatementRequest, StatementResult, TableDetails, VectorSearchRequest, VectorSearchResponse } from "@nosql-studio/shared-types";
import { getEngineCapabilities } from "@nosql-studio/shared-types";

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

const getAvailablePort = async (): Promise<number> => {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
};

const probePort = (port: number): Promise<boolean> => new Promise((resolve) => {
  const socket = net.connect(port, "127.0.0.1");
  socket.setTimeout(300);
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
  socket.once("timeout", () => { socket.destroy(); resolve(false); });
});

function scanPinnedHostKey(host: string, port: number, expected: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("ssh-keyscan", ["-T", "10", "-p", String(port), host], { timeout: 15000 }, (error, stdout, stderr) => {
      const lines = stdout.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        const keyType = parts[parts.length - 2];
        const key = parts[parts.length - 1];
        if (!keyType || !key) continue;
        const fingerprint = `SHA256:${createHash("sha256").update(Buffer.from(key, "base64")).digest("base64").replace(/=+$/, "")}`;
        if (fingerprint === expected) return resolve(`${port === 22 ? host : `[${host}]:${port}`} ${keyType} ${key}\n`);
      }
      if (error?.code === "ENOENT") return reject(new Error("OpenSSH client tools (ssh and ssh-keyscan) are required for SSH tunnels."));
      reject(new Error(`SSH host fingerprint verification failed${stderr.trim() ? `: ${stderr.trim()}` : ""}.`));
    });
  });
}

interface OpenSshTunnel {
  port: number;
  close: () => Promise<void>;
}

async function openSshTunnel(config: NonNullable<ConnectionConfig["ssh"]>): Promise<OpenSshTunnel> {
  const pinnedKey = await scanPinnedHostKey(config.host, config.port, config.hostFingerprint);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nosql-studio-ssh-"));
  const knownHosts = path.join(directory, "known_hosts");
  await fs.writeFile(knownHosts, pinnedKey, { mode: 0o600 });
  const port = await getAvailablePort();
  const globalKnownHosts = process.platform === "win32" ? "NUL" : "/dev/null";
  const identity = config.auth === "identityFile" && config.identityFile
    ? config.identityFile.replace(/^~(?=[\\/])/, os.homedir())
    : undefined;
  const args = [
    "-N", "-p", String(config.port), "-l", config.username,
    "-L", `127.0.0.1:${port}:${config.targetHost}:${config.targetPort}`,
    "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
    "-o", `UserKnownHostsFile=${knownHosts}`, "-o", `GlobalKnownHostsFile=${globalKnownHosts}`,
    "-o", "UpdateHostKeys=no", "-o", "ExitOnForwardFailure=yes", "-o", "ConnectTimeout=15",
    ...(identity ? ["-i", identity, "-o", "IdentitiesOnly=yes"] : []),
    config.host,
  ];
  const child: ChildProcess = spawn("ssh", args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
  try {
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", (error) => reject(error));
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`SSH tunnel exited before it became ready${stderr.trim() ? `: ${stderr.trim()}` : ""}`);
      if (await probePort(port)) {
        return {
          port,
          close: async () => {
            if (child.exitCode === null && child.signalCode === null) {
              const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
              child.kill();
              await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 2000))]);
            }
            await fs.rm(directory, { recursive: true, force: true });
          },
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`SSH tunnel did not become ready${stderr.trim() ? `: ${stderr.trim()}` : ""}`);
  } catch (error) {
    child.kill();
    await fs.rm(directory, { recursive: true, force: true });
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("OpenSSH client tools (ssh and ssh-keyscan) are required for SSH tunnels.");
    throw error;
  }
}

export class DynamoDbAdapter implements DatabaseAdapter {
  readonly engine = "dynamodb" as const;
  readonly capabilities: EngineCapabilities = getEngineCapabilities("dynamodb");
  private client: DynamoDBClient | null = null;
  private tunnel: OpenSshTunnel | null = null;

  async connect(c: EngineConnectionConfig) {
    if (c.engine !== "dynamodb") throw new Error("MongoDB connections require a MongoDB adapter.");
    const credentials =
      c.auth === "keys" && c.accessKeyId && c.secretAccessKey
        ? { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken || undefined }
        : c.auth === "profile"
          ? fromIni({ profile: c.profile || "default" })
          : c.auth === "local"
            ? { accessKeyId: "local", secretAccessKey: "local" }
            : undefined; // "default": AWS credential chain (env vars, SSO, IAM role)
    let endpoint = c.endpoint || undefined;
    if (c.ssh) {
      const tunnel = await openSshTunnel(c.ssh);
      this.tunnel = tunnel;
      endpoint = `${c.ssh.tls ? "https" : "http"}://127.0.0.1:${tunnel.port}`;
    }
    let client: DynamoDBClient | null = null;
    try {
      const httpsAgent = c.tlsCaCertificate || c.ssh?.tls
        ? new https.Agent({
            ca: c.tlsCaCertificate || undefined,
            servername: c.ssh?.tls ? c.ssh.tlsServerName : undefined,
            rejectUnauthorized: true,
          })
        : undefined;
      client = new DynamoDBClient({
        region: c.region, endpoint, credentials,
        ...(httpsAgent ? { requestHandler: new NodeHttpHandler({ httpsAgent }) } : {}),
      });
      await client.send(new ListTablesCommand({ Limit: 1 })); // connection test; throws on bad creds/endpoint
      this.client = client;
    } catch (error) {
      client?.destroy();
      await this.tunnel?.close();
      this.tunnel = null;
      throw error;
    }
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
      vectorIndexes: (t.VectorIndexes ?? []).map((i) => ({
        name: i.IndexName!,
        dimensions: i.Dimensions!,
        distanceFunction: i.DistanceFunction!,
        status: i.IndexStatus,
        backfilling: i.Backfilling,
        vectorAttribute: i.VectorAttribute?.AttributeName,
      })),
    };
  }

  async getRecoveryStatus(table: string): Promise<PointInTimeRecoveryInfo> {
    const result = await this.db.send(new DescribeContinuousBackupsCommand({ TableName: table }));
    const continuous = result.ContinuousBackupsDescription;
    const pointInTime = continuous?.PointInTimeRecoveryDescription;
    return {
      continuousBackupsStatus: continuous?.ContinuousBackupsStatus,
      pointInTimeRecoveryStatus: pointInTime?.PointInTimeRecoveryStatus,
      earliestRestorableDateTime: pointInTime?.EarliestRestorableDateTime?.toISOString(),
      latestRestorableDateTime: pointInTime?.LatestRestorableDateTime?.toISOString(),
    };
  }

  async listBackups(table: string): Promise<TableBackup[]> {
    const backups: TableBackup[] = [];
    let start: string | undefined;
    do {
      const result = await this.db.send(new ListBackupsCommand({ TableName: table, ExclusiveStartBackupArn: start }));
      backups.push(...(result.BackupSummaries ?? []).flatMap((backup) => backup.BackupArn ? [{
        backupArn: backup.BackupArn,
        backupName: backup.BackupName,
        backupStatus: backup.BackupStatus,
        creationDateTime: backup.BackupCreationDateTime?.toISOString(),
        sizeBytes: backup.BackupSizeBytes,
      }] : []));
      start = result.LastEvaluatedBackupArn;
    } while (start);
    return backups.sort((a, b) => (b.creationDateTime ?? "").localeCompare(a.creationDateTime ?? ""));
  }

  async updatePointInTimeRecovery(table: string, enabled: boolean) {
    await this.db.send(new UpdateContinuousBackupsCommand({
      TableName: table,
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: enabled },
    }));
  }

  async createBackup(table: string, backupName: string) {
    await this.db.send(new CreateBackupCommand({ TableName: table, BackupName: backupName }));
  }

  async deleteBackup(backupArn: string) {
    await this.db.send(new DeleteBackupCommand({ BackupArn: backupArn }));
  }

  async restoreBackup(backupArn: string, targetTable: string) {
    await this.db.send(new RestoreTableFromBackupCommand({ BackupArn: backupArn, TargetTableName: targetTable }));
  }

  async restorePointInTime(table: string, targetTable: string, restoreDateTime: Date) {
    await this.db.send(new RestoreTableToPointInTimeCommand({
      SourceTableName: table,
      TargetTableName: targetTable,
      RestoreDateTime: restoreDateTime,
    }));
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

  async searchVectors(r: VectorSearchRequest): Promise<VectorSearchResponse> {
    const t0 = Date.now();
    const out = await this.db.send(new SearchVectorsCommand({
      TableName: r.table,
      IndexName: r.indexName,
      SearchVector: r.vector.map((value) => ({ N: String(value) })),
      TopK: r.topK,
      ReturnConsumedCapacity: "TOTAL",
    }));
    const results = (out.SearchResults ?? []).map(({ Item: item, Score: score }) => {
      if (!item || typeof score !== "number") throw new Error("DynamoDB returned a vector-search result without an item or score.");
      return { item: toPlain(item), score };
    });
    return {
      results,
      vectorSearchRequestBytes: out.ConsumedCapacity?.VectorSearchRequestBytes,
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
    await this.tunnel?.close();
    this.tunnel = null;
  }
}
