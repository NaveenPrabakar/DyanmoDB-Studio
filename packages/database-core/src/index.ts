import type { ConnectionConfig, CreateTableSpec, TableChange, Engine, Item, ItemsPage, ItemsRequest, StatementRequest, StatementResult, TableDetails, VectorSearchRequest, VectorSearchResponse } from "@nosql-studio/shared-types";

/** Every database engine implements this. The UI only ever talks to this shape. */
export interface DatabaseAdapter {
  readonly engine: Engine;
  connect(config: ConnectionConfig): Promise<void>;
  listTables(): Promise<string[]>;
  describeTable(name: string): Promise<TableDetails>;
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

const factories = new Map<Engine, () => DatabaseAdapter>();
export const registerAdapter = (engine: Engine, factory: () => DatabaseAdapter) => void factories.set(engine, factory);
export const createAdapter = (engine: Engine): DatabaseAdapter => {
  const f = factories.get(engine);
  if (!f) throw new Error(`No adapter registered for engine "${engine}"`);
  return f();
};
