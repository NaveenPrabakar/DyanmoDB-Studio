import { CreateTableCommand, UpdateTableCommand, DeleteTableCommand, DescribeTableCommand, DescribeTimeToLiveCommand, UpdateTimeToLiveCommand, SearchVectorsCommand, DescribeContinuousBackupsCommand, ListBackupsCommand, UpdateContinuousBackupsCommand, CreateBackupCommand, DeleteBackupCommand, RestoreTableFromBackupCommand, RestoreTableToPointInTimeCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDbAdapter } from "../packages/dynamodb-adapter/src/index";
import { registerAdapter } from "../packages/database-core/src/index";
import { studioService } from "../apps/desktop/core/service";

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = "") => { cond ? pass++ : fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  " + extra}`); };
const J = (x: unknown) => JSON.stringify(x);

// ---------- adapter, against a fake client that records commands ----------
const S = (name: string) => ({ name, type: "S" as const });
const N = (name: string) => ({ name, type: "N" as const });
function mk(tableDesc: any = {}, ttl: any = { TimeToLiveStatus: "DISABLED" }) {
  const sent: any[] = [];
  const a: any = new DynamoDbAdapter();
  a.client = { send: async (c: any) => {
    sent.push(c);
    if (c instanceof DescribeTableCommand) return { Table: tableDesc };
    if (c instanceof DescribeTimeToLiveCommand) { if (ttl === "denied") throw Object.assign(new Error("AccessDenied"), { name: "AccessDeniedException" }); return { TimeToLiveDescription: ttl }; }
    return {};
  } };
  const find = <T,>(k: new (...a: any[]) => T) => sent.filter((c) => c instanceof k).map((c: any) => c.input);
  return { a: a as DynamoDbAdapter, sent, find };
}
{
  const { a, sent, find } = mk();
  (a as any).client = { send: async (command: any) => {
    sent.push(command);
    return {
      SearchResults: [{ Item: { paperId: { S: "paper-1" } }, Score: 0.125 }],
      ConsumedCapacity: { VectorSearchRequestBytes: 512 },
    };
  } };
  const result = await a.searchVectors({ table: "Papers", indexName: "VectorIndex", vector: [0.12, 0.85], topK: 5 });
  const request = find(SearchVectorsCommand)[0];
  ok("vector search sends the embedding/index/topK and returns ranked item scores",
    request.TableName === "Papers" && request.IndexName === "VectorIndex" && request.TopK === 5 &&
    J(request.SearchVector) === J([{ N: "0.12" }, { N: "0.85" }]) &&
    result.results[0].item.paperId === "paper-1" && result.results[0].score === 0.125 &&
    result.vectorSearchRequestBytes === 512, J({ request, result }));
}
{
  const { a, find } = mk();
  await a.createTable({ name: "Orders", partitionKey: S("id"), sortKey: N("ts"), billing: { mode: "on-demand" }, gsis: [{ name: "by-email", partitionKey: S("email"), sortKey: N("ts"), projection: "ALL" }] });
  const i = find(CreateTableCommand)[0];
  ok("create (on-demand): billing mode, no capacity anywhere", i.BillingMode === "PAY_PER_REQUEST" && !i.ProvisionedThroughput && !i.GlobalSecondaryIndexes[0].ProvisionedThroughput, J(i));
  ok("create: attribute definitions are deduped (id, ts, email)", i.AttributeDefinitions.length === 3 && i.KeySchema.length === 2 && i.KeySchema[1].KeyType === "RANGE", J(i.AttributeDefinitions));
  ok("create: deletion protection omitted unless asked", i.DeletionProtectionEnabled === undefined);
}
{
  const { a, find } = mk();
  await a.createTable({ name: "Prov", partitionKey: S("id"), billing: { mode: "provisioned", read: 5, write: 3 }, deletionProtection: true, gsis: [{ name: "g1", partitionKey: S("x"), projection: "KEYS_ONLY" }, { name: "g2", partitionKey: S("y"), projection: "ALL", provisioned: { read: 9, write: 9 } }] });
  const i = find(CreateTableCommand)[0];
  ok("create (provisioned): table capacity set", i.BillingMode === "PROVISIONED" && i.ProvisionedThroughput.ReadCapacityUnits === 5 && i.ProvisionedThroughput.WriteCapacityUnits === 3);
  ok("create: GSI defaults to the table's capacity, override respected", i.GlobalSecondaryIndexes[0].ProvisionedThroughput.ReadCapacityUnits === 5 && i.GlobalSecondaryIndexes[1].ProvisionedThroughput.ReadCapacityUnits === 9);
  ok("create: projection + deletion protection passed", i.GlobalSecondaryIndexes[0].Projection.ProjectionType === "KEYS_ONLY" && i.DeletionProtectionEnabled === true);
}
{
  const { a, sent } = mk();
  let msg = ""; try { await a.createTable({ name: "Bad", partitionKey: S("id"), billing: { mode: "on-demand" }, gsis: [{ name: "g", partitionKey: N("id"), projection: "ALL" }] }); } catch (e) { msg = (e as Error).message; }
  ok("create: same attribute with two types is refused before calling AWS", /"id" is used with two different types/.test(msg) && sent.length === 0, msg);
}
{ // addGsi on a provisioned table
  const { a, find } = mk({ BillingModeSummary: { BillingMode: "PROVISIONED" }, ProvisionedThroughput: { ReadCapacityUnits: 7, WriteCapacityUnits: 4 }, AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }] });
  await a.alterTable("T", { kind: "addGsi", gsi: { name: "by-x", partitionKey: S("x"), projection: "ALL" } });
  const u = find(UpdateTableCommand)[0];
  const c = u.GlobalSecondaryIndexUpdates[0].Create;
  ok("addGsi (provisioned): defs include existing + new, capacity defaults to table's", u.AttributeDefinitions.length === 2 && c.ProvisionedThroughput.ReadCapacityUnits === 7 && c.ProvisionedThroughput.WriteCapacityUnits === 4, J(u));
}
{ // addGsi on on-demand
  const { a, find } = mk({ BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" }, ProvisionedThroughput: { ReadCapacityUnits: 0, WriteCapacityUnits: 0 }, AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }] });
  await a.alterTable("T", { kind: "addGsi", gsi: { name: "by-x", partitionKey: S("x"), projection: "KEYS_ONLY" } });
  ok("addGsi (on-demand): no capacity sent", find(UpdateTableCommand)[0].GlobalSecondaryIndexUpdates[0].Create.ProvisionedThroughput === undefined);
}
{ // addGsi conflicting with an existing attribute's type
  const { a, find } = mk({ AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }] });
  let msg = ""; try { await a.alterTable("T", { kind: "addGsi", gsi: { name: "g", partitionKey: N("id"), projection: "ALL" } }); } catch (e) { msg = (e as Error).message; }
  ok("addGsi: type clash with existing attribute is caught, no UpdateTable sent", /two different types/.test(msg) && find(UpdateTableCommand).length === 0, msg);
}
{ // billing: on-demand -> provisioned with existing GSIs
  const { a, find } = mk({ BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" }, GlobalSecondaryIndexes: [{ IndexName: "g1" }, { IndexName: "g2" }] });
  await a.alterTable("T", { kind: "billing", billing: { mode: "provisioned", read: 10, write: 5 } });
  const u = find(UpdateTableCommand)[0];
  ok("billing -> provisioned: every existing GSI gets a capacity update", u.BillingMode === "PROVISIONED" && u.GlobalSecondaryIndexUpdates.length === 2 && u.GlobalSecondaryIndexUpdates[1].Update.ProvisionedThroughput.ReadCapacityUnits === 10, J(u));
}
{ // billing: provisioned -> provisioned (just capacity), and -> on-demand
  const { a, find } = mk({ BillingModeSummary: { BillingMode: "PROVISIONED" }, ProvisionedThroughput: { ReadCapacityUnits: 1, WriteCapacityUnits: 1 }, GlobalSecondaryIndexes: [{ IndexName: "g1" }] });
  await a.alterTable("T", { kind: "billing", billing: { mode: "provisioned", read: 20, write: 20 } });
  await a.alterTable("T", { kind: "billing", billing: { mode: "on-demand" } });
  const [u1, u2] = find(UpdateTableCommand);
  ok("billing: capacity-only change leaves GSIs alone; on-demand just flips mode", u1.GlobalSecondaryIndexUpdates === undefined && u2.BillingMode === "PAY_PER_REQUEST" && u2.ProvisionedThroughput === undefined, J([u1, u2]));
}
{
  const { a, find } = mk({}, { TimeToLiveStatus: "ENABLED", AttributeName: "expiresAt" });
  await a.alterTable("T", { kind: "ttl", enabled: false });
  const t = find(UpdateTimeToLiveCommand)[0].TimeToLiveSpecification;
  ok("ttl off: reuses the current attribute name", t.Enabled === false && t.AttributeName === "expiresAt", J(t));
  const m = mk({}, { TimeToLiveStatus: "DISABLED" });
  let msg = ""; try { await m.a.alterTable("T", { kind: "ttl", enabled: true }); } catch (e) { msg = (e as Error).message; }
  ok("ttl on with no attribute anywhere -> clear error", /expiry time/.test(msg) && m.find(UpdateTimeToLiveCommand).length === 0, msg);
  await m.a.alterTable("T", { kind: "ttl", enabled: true, attribute: "exp" });
  ok("ttl on with attribute", m.find(UpdateTimeToLiveCommand)[0].TimeToLiveSpecification.AttributeName === "exp");
}
{
  const { a, find } = mk();
  await a.alterTable("T", { kind: "deleteGsi", indexName: "g1", confirmName: "g1" });
  await a.alterTable("T", { kind: "deletionProtection", enabled: true });
  await a.deleteTable("T");
  const [u1, u2] = find(UpdateTableCommand);
  ok("deleteGsi / deletionProtection / deleteTable send the right commands", u1.GlobalSecondaryIndexUpdates[0].Delete.IndexName === "g1" && u2.DeletionProtectionEnabled === true && find(DeleteTableCommand)[0].TableName === "T");
}
{
  const { a, sent, find } = mk();
  (a as any).client = { send: async (command: any) => {
    sent.push(command);
    if (command instanceof DescribeContinuousBackupsCommand) return { ContinuousBackupsDescription: {
      ContinuousBackupsStatus: "ENABLED",
      PointInTimeRecoveryDescription: {
        PointInTimeRecoveryStatus: "ENABLED",
        EarliestRestorableDateTime: new Date("2026-01-01T00:00:00.000Z"),
        LatestRestorableDateTime: new Date("2026-01-02T00:00:00.000Z"),
      },
    } };
    if (command instanceof ListBackupsCommand) return command.input.ExclusiveStartBackupArn ? { BackupSummaries: [] } : {
      BackupSummaries: [{ BackupArn: "arn:backup:one", BackupName: "snapshot", BackupStatus: "AVAILABLE", BackupCreationDateTime: new Date("2026-01-01T12:00:00.000Z"), BackupSizeBytes: 1234 }],
      LastEvaluatedBackupArn: "arn:backup:cursor",
    };
    return {};
  } };
  const status = await a.getRecoveryStatus("T");
  const backups = await a.listBackups("T");
  await a.updatePointInTimeRecovery("T", true);
  await a.createBackup("T", "snapshot");
  await a.deleteBackup("arn:backup:one");
  await a.restoreBackup("arn:backup:one", "T-restored");
  await a.restorePointInTime("T", "T-pitr", new Date("2026-01-01T15:00:00.000Z"));
  const update = find(UpdateContinuousBackupsCommand)[0];
  const backup = find(CreateBackupCommand)[0];
  const deleteBackup = find(DeleteBackupCommand)[0];
  const restore = find(RestoreTableFromBackupCommand)[0];
  const pitrRestore = find(RestoreTableToPointInTimeCommand)[0];
  ok("recovery status and backups map AWS metadata to serializable values",
    status.pointInTimeRecoveryStatus === "ENABLED" && status.latestRestorableDateTime === "2026-01-02T00:00:00.000Z" &&
    backups[0].backupName === "snapshot" && backups[0].sizeBytes === 1234 && find(ListBackupsCommand).length === 2, J({ status, backups }));
  ok("PITR and backup commands use expected table/backup and target values",
    update.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled === true &&
    backup.TableName === "T" && backup.BackupName === "snapshot" &&
    deleteBackup.BackupArn === "arn:backup:one" &&
    restore.BackupArn === "arn:backup:one" && restore.TargetTableName === "T-restored" &&
    pitrRestore.SourceTableName === "T" && pitrRestore.TargetTableName === "T-pitr" &&
    pitrRestore.RestoreDateTime.toISOString() === "2026-01-01T15:00:00.000Z", J({ update, backup, restore, pitrRestore }));
}
{
  const desc = { TableArn: "arn:x", TableStatus: "ACTIVE", ItemCount: 5, TableSizeBytes: 9, BillingModeSummary: { BillingMode: "PROVISIONED" }, ProvisionedThroughput: { ReadCapacityUnits: 3, WriteCapacityUnits: 2 },
    DeletionProtectionEnabled: true, StreamSpecification: { StreamEnabled: true, StreamViewType: "NEW_IMAGE" },
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }], AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }, { AttributeName: "e", AttributeType: "S" }],
    GlobalSecondaryIndexes: [{ IndexName: "g", KeySchema: [{ AttributeName: "e", KeyType: "HASH" }], Projection: { ProjectionType: "ALL" }, IndexStatus: "CREATING", Backfilling: true }],
    VectorIndexes: [{ IndexName: "by-embedding", Dimensions: 1536, DistanceFunction: "COSINE", IndexStatus: "ACTIVE", VectorAttribute: { AttributeName: "embedding" } }] };
  const d = await mk(desc, { TimeToLiveStatus: "ENABLED", AttributeName: "exp" }).a.describeTable("T");
  ok("describe: capacity, protection, streams, ttl, attributes", d.provisioned?.read === 3 && d.deletionProtection === true && d.streams?.viewType === "NEW_IMAGE" && d.ttl?.enabled === true && d.ttl.attribute === "exp" && d.attributes.length === 2, J(d));
  ok("describe: GSI status + backfilling", d.indexes[0].status === "CREATING" && d.indexes[0].backfilling === true);
  ok("describe: vector index name, dimensions, metric and attribute", d.vectorIndexes[0].name === "by-embedding" && d.vectorIndexes[0].dimensions === 1536 && d.vectorIndexes[0].distanceFunction === "COSINE" && d.vectorIndexes[0].vectorAttribute === "embedding");
  const d2 = await mk(desc, "denied").a.describeTable("T");
  ok("describe: survives missing DescribeTimeToLive permission", d2.ttl === undefined && d2.name === "T");
}

// ---------- service guards (the schema switch) ----------
const calls: string[] = [];
const fakeAdapter: any = { engine: "dynamodb", connect: async () => {}, listTables: async () => ["T"], disconnect: async () => {},
  getRecoveryStatus: async () => ({ pointInTimeRecoveryStatus: "ENABLED", earliestRestorableDateTime: "2026-01-01T00:00:00.000Z", latestRestorableDateTime: "2026-01-03T00:00:00.000Z" }),
  listBackups: async () => [{ backupArn: "arn:backup:one", backupName: "backup", backupStatus: "AVAILABLE" }],
  updatePointInTimeRecovery: async (_t: string, enabled: boolean) => { calls.push(`pitr:${enabled}`); },
  createBackup: async (_t: string, name: string) => { calls.push(`backup:${name}`); },
  deleteBackup: async (arn: string) => { calls.push(`backup-delete:${arn}`); },
  restoreBackup: async (arn: string, target: string) => { calls.push(`restore:${arn}:${target}`); },
  restorePointInTime: async (t: string, target: string, date: Date) => { calls.push(`pitr-restore:${t}:${target}:${date.toISOString()}`); },
  createTable: async (s: any) => { calls.push("create:" + s.name); }, alterTable: async (t: string, c: any) => { calls.push(`alter:${t}:${c.kind}`); }, deleteTable: async (t: string) => { calls.push("delete:" + t); } };
registerAdapter("dynamodb", () => fakeAdapter);
const conn = (extra: any) => ({ id: "1", name: "c", engine: "dynamodb", region: "us-east-1", auth: "default", ...extra });
const spec = { name: "NewTable", partitionKey: S("id"), billing: { mode: "on-demand" }, gsis: [] };
const tryCreate = async (s: any = spec) => studioService.createTable(s as any);

let r: any = await studioService.openConnection(conn({}) as any);
ok("default connection: read-only, schema off", r.ok && r.data.summary.readOnly === true && r.data.summary.allowSchemaChanges === false);
r = await tryCreate(); ok("schema change refused on a default connection", !r.ok && /switched off/.test(r.error), J(r));

await studioService.openConnection(conn({ readOnly: false }) as any);
r = await tryCreate(); ok("read/write alone does NOT allow schema changes", !r.ok && /switched off/.test(r.error), J(r));
r = await studioService.deleteTable("T", "T"); ok("...nor deleting a table", !r.ok);

r = await studioService.openConnection(conn({ readOnly: true, allowSchemaChanges: true }) as any);
ok("read-only wins: schema flag ignored (summary shows off)", r.ok && r.data.summary.allowSchemaChanges === false);
r = await tryCreate(); ok("...and schema change still refused", !r.ok);

r = await studioService.openConnection(conn({ readOnly: false, allowSchemaChanges: true }) as any);
ok("read/write + allow schema: summary shows on", r.ok && r.data.summary.allowSchemaChanges === true);
r = await tryCreate(); ok("create table allowed", r.ok && calls.includes("create:NewTable"), J(r));
r = await studioService.alterTable("T", { kind: "billing", billing: { mode: "on-demand" } }); ok("alter table allowed", r.ok && calls.includes("alter:T:billing"));
const before = calls.length;
r = await studioService.deleteTable("T", "t"); ok("delete table: wrong confirmation name rejected, nothing called", !r.ok && /Type the table name/.test(r.error) && calls.length === before, J(r));
r = await studioService.deleteTable("T", "T"); ok("delete table: exact confirmation works", r.ok && calls.includes("delete:T"));
r = await studioService.alterTable("T", { kind: "deleteGsi", indexName: "g1", confirmName: "nope" }); ok("delete index: wrong confirmation rejected", !r.ok && /Type the index name/.test(r.error), J(r));
r = await studioService.alterTable("T", { kind: "deleteGsi", indexName: "g1", confirmName: "g1" }); ok("delete index: exact confirmation works", r.ok && calls.includes("alter:T:deleteGsi"));
await studioService.openConnection(conn({ readOnly: false }) as any);
r = await studioService.updatePointInTimeRecovery("T", true); ok("recovery changes still require the schema-management switch", !r.ok && /switched off/.test(r.error));
await studioService.openConnection(conn({ readOnly: false, allowSchemaChanges: true }) as any);
r = await studioService.createBackup("T", "daily-1"); ok("on-demand backup is allowed with schema management", r.ok && calls.includes("backup:daily-1"));
r = await studioService.deleteBackup("T", "arn:backup:one"); ok("available backup can be deleted through the service", r.ok && calls.includes("backup-delete:arn:backup:one"));
r = await studioService.restoreBackup("T", "arn:backup:one", "T-copy"); ok("available backup restores to a distinct table", r.ok && calls.includes("restore:arn:backup:one:T-copy"));
r = await studioService.restoreBackup("T", "arn:backup:one", "T"); ok("restore refuses to overwrite the source table", !r.ok && /new table/.test(r.error));
r = await studioService.restorePointInTime("T", "T-copy", "2026-01-02T00:00:00.000Z"); ok("PITR restore accepts a valid time and separate target", r.ok && calls.some((c) => c.startsWith("pitr-restore:T:T-copy:")));
r = await studioService.restorePointInTime("T", "T-copy", "2025-12-31T23:59:59.000Z"); ok("PITR restore rejects a time outside the restorable window", !r.ok && /earlier/.test(r.error));

const n0 = calls.length;
for (const [label, bad] of [
  ["name too short", { ...spec, name: "ab" }], ["name with spaces", { ...spec, name: "my table" }],
  ["sort key == partition key", { ...spec, sortKey: S("id") }],
  ["duplicate index names", { ...spec, gsis: [{ name: "gg1", partitionKey: S("a"), projection: "ALL" }, { name: "gg1", partitionKey: S("b"), projection: "ALL" }] }],
  ["bad capacity", { ...spec, billing: { mode: "provisioned", read: 0, write: 5 } }],
  ["unknown key type", { ...spec, partitionKey: { name: "id", type: "X" } }],
  ["too many indexes", { ...spec, gsis: Array.from({ length: 21 }, (_, i) => ({ name: `gsi${i}x`, partitionKey: S("a"), projection: "ALL" })) }],
] as [string, any][]) { const x: any = await tryCreate(bad); ok(`validation: ${label}`, !x.ok, J(x)); }
ok("validation failures never reached the adapter", calls.length === n0);

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
