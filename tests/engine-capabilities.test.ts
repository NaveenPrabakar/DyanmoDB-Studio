import assert from "node:assert/strict";
import { getEngineCapabilities } from "../packages/shared-types/src/index.ts";
import { UnsupportedCapabilityError, assertCapability } from "../packages/database-core/src/index.ts";

const mongodb = getEngineCapabilities("mongodb");
assert.equal(mongodb.partiql.status, "unsupported");
assert.equal(mongodb.tableKeys.status, "unsupported");
assert.equal(mongodb.pitr.status, "unsupported");
assert.equal(mongodb.backups.status, "unsupported");
assert.equal(mongodb.aggregation.status, "supported");

const adapter = {
  engine: "mongodb" as const,
  capabilities: mongodb,
};
assert.throws(
  () => assertCapability(adapter, "partiql"),
  (error) => error instanceof UnsupportedCapabilityError
    && error.message.includes("MongoDB")
    && error.message.includes("PartiQL"),
);
