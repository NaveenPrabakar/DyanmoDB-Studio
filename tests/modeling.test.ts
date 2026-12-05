import { accessPatternRoutes } from "../apps/desktop/src/features/schema/model";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean) => {
  condition ? pass++ : fail++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}`);
};

const table = { name: "Table", partitionKey: "pk", sortKey: "sk" };
const indexes = [
  { name: "by-email", partitionKey: "email" },
  { name: "by-status-date", partitionKey: "status", sortKey: "createdAt" },
];

ok("matches the table partition key", accessPatternRoutes({ name: "Get item", partitionKey: "pk" }, table, indexes).includes("Table"));
ok("matches a GSI partition key", accessPatternRoutes({ name: "By email", partitionKey: "email" }, table, indexes).includes("by-email"));
ok("matches both GSI keys when a sort key is requested", accessPatternRoutes({ name: "By status/date", partitionKey: "status", sortKey: "createdAt" }, table, indexes).includes("by-status-date"));
ok("does not claim coverage for a mismatched sort key", accessPatternRoutes({ name: "Wrong date", partitionKey: "status", sortKey: "updatedAt" }, table, indexes).length === 0);
ok("attribute names are matched case-sensitively", accessPatternRoutes({ name: "Wrong case", partitionKey: "PK" }, table, indexes).length === 0);
ok("blank partition keys have no route", accessPatternRoutes({ name: "Incomplete", partitionKey: " " }, table, indexes).length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
