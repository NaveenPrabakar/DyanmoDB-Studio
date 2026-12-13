import type { EngineConnectionConfig, CreateTableSpec, PointInTimeRecoveryInfo, TableBackup, TableChange, Engine, EngineCapability, EngineCapabilities, Item, ItemsPage, ItemsRequest, StatementRequest, StatementResult, TableDetails, VectorSearchRequest, VectorSearchResponse } from "@nosql-studio/shared-types";
import { getEngineCapabilities } from "@nosql-studio/shared-types";

/** Every database engine implements this. The UI only ever talks to this shape. */
export interface DatabaseAdapter {
  readonly engine: Engine;
  readonly capabilities: EngineCapabilities;
  connect(config: EngineConnectionConfig): Promise<void>;
  listTables(): Promise<string[]>;
  describeTable(name: string): Promise<TableDetails>;
  getRecoveryStatus(table: string): Promise<PointInTimeRecoveryInfo>;
  listBackups(table: string): Promise<TableBackup[]>;
  updatePointInTimeRecovery(table: string, enabled: boolean): Promise<void>;
  createBackup(table: string, backupName: string): Promise<void>;
  deleteBackup(backupArn: string): Promise<void>;
  restoreBackup(backupArn: string, targetTable: string): Promise<void>;
  restorePointInTime(table: string, targetTable: string, restoreDateTime: Date): Promise<void>;
  queryItems(req: ItemsRequest): Promise<ItemsPage>;
  searchVectors(req: VectorSearchRequest): Promise<VectorSearchResponse>;
  getItem(table: string, key: Item): Promise<Item | null>; // strongly consistent; null if there is no such item
  putItem(table: string, item: Item): Promise<void>;
  deleteItem(table: string, key: Item): Promise<void>;
  createTable(spec: CreateTableSpec): Promise<void>;
  alterTable(table: string, change: TableChange): Promise<void>;
  deleteTable(table: string): Promise<void>;
  executeStatement(req: StatementRequest): Promise<StatementResult>;
  /** Writes items in batches, retrying throttled ones. Never throws for a bad item; it is counted in `failed`. */
  batchPut(table: string, items: Item[], keyNames: string[]): Promise<{ written: number; failed: number; firstError?: string }>;
  disconnect(): Promise<void>;
}

export class UnsupportedCapabilityError extends Error {
  constructor(engine: Engine, capability: EngineCapability) {
    const support = getEngineCapabilities(engine)[capability];
    const engineLabel = engine === "mongodb" ? "MongoDB" : "DynamoDB";
    const capabilityLabel: Record<EngineCapability, string> = {
      documents: "documents",
      partiql: "PartiQL",
      tableKeys: "table keys",
      pitr: "point-in-time recovery",
      backups: "backups",
      vectorSearch: "vector search",
      aggregation: "aggregation pipelines",
      indexes: "indexes",
      importExport: "import/export",
    };
    super(
      support.status === "unsupported"
        ? `${engineLabel} does not support ${capabilityLabel[capability]}: ${support.reason}`
        : `${engineLabel} capability ${capabilityLabel[capability]} is not implemented by this adapter.`,
    );
    this.name = "UnsupportedCapabilityError";
  }
}

export const assertCapability = (
  adapter: Pick<DatabaseAdapter, "engine" | "capabilities">,
  capability: EngineCapability,
): void => {
  const support = adapter.capabilities[capability];
  if (support.status !== "supported") {
    throw new UnsupportedCapabilityError(adapter.engine, capability);
  }
};

const factories = new Map<Engine, () => DatabaseAdapter>();
export const registerAdapter = (engine: Engine, factory: () => DatabaseAdapter) => void factories.set(engine, factory);
export const createAdapter = (engine: Engine): DatabaseAdapter => {
  const f = factories.get(engine);
  if (!f) throw new Error(`No adapter registered for engine "${engine}"`);
  return f();
};
