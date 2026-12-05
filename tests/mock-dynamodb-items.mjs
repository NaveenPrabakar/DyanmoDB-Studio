import http from "node:http";
const items = new Map([["u1", { userId: { S: "u1" }, name: { S: "alice" } }], ["u2", { userId: { S: "u2" }, name: { S: "bob" } }]]);
const table = { TableName: "Users", TableStatus: "ACTIVE", KeySchema: [{ AttributeName: "userId", KeyType: "HASH" }], AttributeDefinitions: [{ AttributeName: "userId", AttributeType: "S" }], ItemCount: 2, TableSizeBytes: 100, BillingModeSummary: { BillingMode: "PAY_PER_REQUEST" } };
http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/debug") { res.end(JSON.stringify(Object.fromEntries([...items].map(([k, v]) => [k, v.name?.S])))); return; }
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    const op = (req.headers["x-amz-target"] || "").split(".")[1]; const b = body ? JSON.parse(body) : {}; let out = {};
    if (op === "ListTables") out = { TableNames: ["Users"] };
    else if (op === "DescribeTable") out = { Table: table };
    else if (op === "DescribeTimeToLive") out = { TimeToLiveDescription: { TimeToLiveStatus: "DISABLED" } };
    else if (op === "Scan") { const all = [...items.values()]; out = { Items: all, Count: all.length, ScannedCount: all.length }; }
    else if (op === "GetItem") { const it = items.get(b.Key.userId.S); out = it ? { Item: it } : {}; }
    else if (op === "PutItem") items.set(b.Item.userId.S, b.Item);
    else if (op === "DeleteItem") items.delete(b.Key.userId.S);
    res.writeHead(200, { "content-type": "application/x-amz-json-1.0" }); res.end(JSON.stringify(out));
  });
}).listen(8004, "127.0.0.1");
