import { explainSelect, hasPartitionKeyEquality, statementTable } from "../apps/desktop/src/features/query/safety";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean) => {
  condition ? pass++ : fail++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}`);
};

ok("extracts a quoted table name", statementTable('SELECT * FROM "Orders" WHERE id = ?') === "Orders");
ok("extracts an unquoted table name", statementTable("SELECT * FROM Orders") === "Orders");
ok("ignores FROM text inside a string literal", statementTable("SELECT 'FROM Fake' FROM Orders") === "Orders");
ok("treats a SELECT without WHERE as missing a partition-key condition", !hasPartitionKeyEquality("SELECT * FROM Orders", "customerId"));
ok("recognizes a direct partition-key equality", hasPartitionKeyEquality('SELECT * FROM "Orders" WHERE "customerId" = ?', "customerId"));
ok("matches partition key names case-sensitively", !hasPartitionKeyEquality("SELECT * FROM Orders WHERE CustomerId = ?", "customerId"));
ok("recognizes a qualified partition-key equality", hasPartitionKeyEquality("SELECT * FROM Orders o WHERE o.customerId = 'c1'", "customerId"));
ok("ignores a key-like equality inside a string", !hasPartitionKeyEquality("SELECT * FROM Orders WHERE note = 'customerId = ?'", "customerId"));
ok("does not treat an OR condition as a constrained read", !hasPartitionKeyEquality("SELECT * FROM Orders WHERE customerId = ? OR status = ?", "customerId"));
ok("does not treat a sort-key-only condition as a partition-key condition", !hasPartitionKeyEquality("SELECT * FROM Orders WHERE createdAt = ?", "customerId"));
const hint = explainSelect("SELECT * FROM Orders WHERE tenantId = ?", "Orders", [
  { source: "table partition key", partitionKey: "customerId" },
  { source: "GSI by tenant", partitionKey: "tenantId" },
]);
ok("best-effort explain identifies a likely keyed access path", hint.accessPath === "GSI by tenant" && !hint.likelyScan);
ok("best-effort explain labels unrecognized predicates as a likely scan", explainSelect("SELECT * FROM Orders", "Orders", [{ source: "table", partitionKey: "customerId" }]).likelyScan);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
