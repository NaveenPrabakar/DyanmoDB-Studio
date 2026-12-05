import http from "node:http";
import fs from "node:fs";
const log = (o) => fs.appendFileSync("/tmp/mock3.log", JSON.stringify(o) + "\n");
const tables = new Map();
tables.set("Users", { name: "Users", keySchema: [{ AttributeName: "userId", KeyType: "HASH" }], defs: [{ AttributeName: "userId", AttributeType: "S" }], billing: { mode: "PAY_PER_REQUEST" }, gsis: [], status: "ACTIVE", protect: false, ttl: { TimeToLiveStatus: "DISABLED" } });
const desc = (t) => ({ TableName: t.name, TableStatus: t.status, KeySchema: t.keySchema, AttributeDefinitions: t.defs, ItemCount: 0, TableSizeBytes: 0, TableArn: `arn:aws:dynamodb:local:0:table/${t.name}`, DeletionProtectionEnabled: t.protect,
  BillingModeSummary: { BillingMode: t.billing.mode }, ProvisionedThroughput: { ReadCapacityUnits: t.billing.read || 0, WriteCapacityUnits: t.billing.write || 0 },
  GlobalSecondaryIndexes: t.gsis.length ? t.gsis.map((g) => ({ IndexName: g.IndexName, KeySchema: g.KeySchema, Projection: g.Projection, IndexStatus: g.status, Backfilling: g.status === "CREATING" })) : undefined });
const settle = (t, ms) => setTimeout(() => { t.status = "ACTIVE"; t.gsis.forEach((g) => (g.status = "ACTIVE")); }, ms);
const fail = (res, type, message) => { res.writeHead(400, { "content-type": "application/x-amz-json-1.0" }); res.end(JSON.stringify({ __type: `com.amazonaws.dynamodb.v20120810#${type}`, message })); };
http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    const op = (req.headers["x-amz-target"] || "").split(".")[1]; const b = body ? JSON.parse(body) : {};
    const t = b.TableName ? tables.get(b.TableName) : undefined; let out = {};
    if (["CreateTable", "UpdateTable", "DeleteTable", "UpdateTimeToLive"].includes(op)) log({ op, body: b });
    if (op === "ListTables") out = { TableNames: [...tables.keys()] };
    else if (op === "CreateTable") {
      const nt = { name: b.TableName, keySchema: b.KeySchema, defs: b.AttributeDefinitions, billing: { mode: b.BillingMode, read: b.ProvisionedThroughput?.ReadCapacityUnits, write: b.ProvisionedThroughput?.WriteCapacityUnits },
        gsis: (b.GlobalSecondaryIndexes || []).map((g) => ({ ...g, status: "CREATING" })), status: "CREATING", protect: !!b.DeletionProtectionEnabled, ttl: { TimeToLiveStatus: "DISABLED" } };
      tables.set(nt.name, nt); settle(nt, 1200); out = { TableDescription: desc(nt) };
    } else if (!t && op !== "ListTables") return fail(res, "ResourceNotFoundException", "Requested resource not found");
    else if (op === "DescribeTable") out = { Table: desc(t) };
    else if (op === "DescribeTimeToLive") out = { TimeToLiveDescription: t.ttl };
    else if (op === "UpdateTimeToLive") { t.ttl = { TimeToLiveStatus: b.TimeToLiveSpecification.Enabled ? "ENABLED" : "DISABLED", AttributeName: b.TimeToLiveSpecification.AttributeName }; out = { TimeToLiveSpecification: b.TimeToLiveSpecification }; }
    else if (op === "UpdateTable") {
      if (b.AttributeDefinitions) for (const d of b.AttributeDefinitions) if (!t.defs.find((x) => x.AttributeName === d.AttributeName)) t.defs.push(d);
      for (const u of b.GlobalSecondaryIndexUpdates || []) {
        if (u.Create) { t.gsis.push({ ...u.Create, status: "CREATING" }); t.status = "UPDATING"; settle(t, 2500); }
        if (u.Delete) t.gsis = t.gsis.filter((g) => g.IndexName !== u.Delete.IndexName);
      }
      if (b.DeletionProtectionEnabled !== undefined) t.protect = b.DeletionProtectionEnabled;
      if (b.BillingMode) t.billing = b.BillingMode === "PROVISIONED" ? { mode: "PROVISIONED", read: b.ProvisionedThroughput.ReadCapacityUnits, write: b.ProvisionedThroughput.WriteCapacityUnits } : { mode: "PAY_PER_REQUEST" };
      out = { TableDescription: desc(t) };
    } else if (op === "DeleteTable") {
      if (t.protect) return fail(res, "ValidationException", "Resource cannot be deleted as it is currently protected against deletion. Disable deletion protection first.");
      tables.delete(t.name); out = { TableDescription: desc(t) };
    } else if (op === "Scan") out = { Items: [], Count: 0, ScannedCount: 0 };
    res.writeHead(200, { "content-type": "application/x-amz-json-1.0" }); res.end(JSON.stringify(out));
  });
}).listen(8003, "127.0.0.1");
