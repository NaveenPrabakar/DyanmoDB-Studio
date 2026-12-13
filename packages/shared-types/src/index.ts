export type Engine = "dynamodb" | "mongodb";
export type AuthMethod = "profile" | "keys" | "local" | "default";
export type MongoAuthMethod = "none" | "usernamePassword";
export type Environment = "development" | "staging" | "production";

export type EngineCapability =
  | "documents"
  | "partiql"
  | "tableKeys"
  | "pitr"
  | "backups"
  | "vectorSearch"
  | "aggregation"
  | "indexes"
  | "importExport";

export type CapabilitySupport =
  | { status: "supported" }
  | { status: "unsupported"; reason: string };

export type EngineCapabilities = Record<EngineCapability, CapabilitySupport>;

export const ENGINE_CAPABILITIES: Record<Engine, EngineCapabilities> = {
  dynamodb: {
    documents: { status: "supported" },
    partiql: { status: "supported" },
    tableKeys: { status: "supported" },
    pitr: { status: "supported" },
    backups: { status: "supported" },
    vectorSearch: { status: "supported" },
    aggregation: { status: "unsupported", reason: "Aggregation pipelines are MongoDB-specific." },
    indexes: { status: "supported" },
    importExport: { status: "supported" },
  },
  mongodb: {
    documents: { status: "supported" },
    partiql: { status: "unsupported", reason: "MongoDB uses MongoDB queries and aggregation pipelines instead of PartiQL." },
    tableKeys: { status: "unsupported", reason: "MongoDB collections do not use DynamoDB partition and sort keys." },
    pitr: { status: "unsupported", reason: "Point-in-time recovery is deployment/service-specific and is not a MongoDB collection operation." },
    backups: { status: "unsupported", reason: "MongoDB backups are managed by the deployment or operator rather than a collection adapter." },
    vectorSearch: { status: "unsupported", reason: "MongoDB vector search varies by deployment and is not part of the base adapter contract." },
    aggregation: { status: "supported" },
    indexes: { status: "supported" },
    importExport: { status: "supported" },
  },
};

export const getEngineCapabilities = (engine: Engine): EngineCapabilities =>
  ENGINE_CAPABILITIES[engine];

export interface SshTunnelConfig {
  host: string;
  port: number;
  username: string;
  targetHost: string;
  targetPort: number;
  hostFingerprint: string;
  auth: "agent" | "identityFile";
  identityFile?: string;
  tls?: boolean;
  tlsServerName?: string;
}
export type SavedSshTunnel = SshTunnelConfig;

export interface ConnectionConfig {
  id: string;
  name: string;
  engine: Engine;
  region: string;
  auth: AuthMethod;
  profile?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  endpoint?: string; // e.g. http://localhost:8000 for DynamoDB Local
  environment?: Environment;
  tlsCaCertificate?: string;
  ssh?: SshTunnelConfig;
  allowProductionWrites?: boolean; // session-only; never stored with a saved connection
  readOnly?: boolean; // defaults to true: writes are blocked server-side
  allowSchemaChanges?: boolean; // defaults to false; only honoured when readOnly is off
}

export interface MongoDbConnectionConfig {
  id: string;
  name: string;
  engine: "mongodb";
  host: string;
  port: number;
  database: string;
  auth: MongoAuthMethod;
  username?: string;
  password?: string;
  connectionString?: string;
  tlsCaCertificate?: string;
  environment?: Environment;
  ssh?: SshTunnelConfig;
  allowProductionWrites?: boolean;
  readOnly?: boolean;
  allowSchemaChanges?: boolean;
}

export type EngineConnectionConfig = ConnectionConfig | MongoDbConnectionConfig;

/** What the renderer is allowed to see about a connection (no secrets). */
export type ConnectionSummary = Pick<ConnectionConfig, "id" | "name" | "engine" | "region" | "endpoint" | "environment" | "readOnly" | "allowSchemaChanges"> & { ssh?: SavedSshTunnel };

export type KeyType = "S" | "N" | "B";
export interface KeyDef { name: string; type: KeyType }
export interface GsiSpec { name: string; partitionKey: KeyDef; sortKey?: KeyDef; projection: "ALL" | "KEYS_ONLY"; provisioned?: { read: number; write: number } }
export type Billing = { mode: "on-demand" } | { mode: "provisioned"; read: number; write: number };
export interface CreateTableSpec { name: string; partitionKey: KeyDef; sortKey?: KeyDef; billing: Billing; deletionProtection?: boolean; gsis: GsiSpec[] }
export type TableChange =
  | { kind: "addGsi"; gsi: GsiSpec }
  | { kind: "deleteGsi"; indexName: string; confirmName: string }
  | { kind: "billing"; billing: Billing }
  | { kind: "deletionProtection"; enabled: boolean }
  | { kind: "ttl"; enabled: boolean; attribute?: string };

export interface KeySchemaEntry { name: string; type: "HASH" | "RANGE"; attrType?: string }
export interface IndexInfo { name: string; kind: "GSI" | "LSI"; keys: KeySchemaEntry[]; projection?: string; status?: string; backfilling?: boolean }
export interface VectorIndexInfo { name: string; dimensions: number; distanceFunction: string; status?: string; backfilling?: boolean; vectorAttribute?: string }
export interface TableDetails {
  name: string;
  status?: string;
  itemCount?: number;
  sizeBytes?: number;
  billingMode?: string;
  provisioned?: { read: number; write: number };
  deletionProtection?: boolean;
  ttl?: { enabled: boolean; attribute?: string; status?: string };
  streams?: { enabled: boolean; viewType?: string };
  arn?: string;
  attributes: KeyDef[]; // every key attribute the table or its indexes declare, with its type
  keys: KeySchemaEntry[];
  indexes: IndexInfo[];
  vectorIndexes: VectorIndexInfo[];
}

export interface PointInTimeRecoveryInfo {
  continuousBackupsStatus?: string;
  pointInTimeRecoveryStatus?: string;
  earliestRestorableDateTime?: string;
  latestRestorableDateTime?: string;
}
export interface TableBackup {
  backupArn: string;
  backupName?: string;
  backupStatus?: string;
  creationDateTime?: string;
  sizeBytes?: number;
}

/** A stored connection as the UI sees it. Secrets never leave the main process / server. */
export interface SavedConnection {
  id: string; name: string; engine: Engine; region: string; auth: AuthMethod;
  profile?: string; endpoint?: string; environment: Environment; tlsCaCertificate?: string; ssh?: SavedSshTunnel;
  readOnly: boolean; allowSchemaChanges: boolean; hasSecret: boolean; hasAccessKeySecret: boolean;
}
export interface SavedConnections { connections: SavedConnection[]; canStoreSecrets: boolean }
export interface PortableConnection {
  name: string; engine: Engine; region: string; auth: AuthMethod; environment: Environment;
  profile?: string; endpoint?: string; tlsCaCertificate?: string; ssh?: SavedSshTunnel;
  readOnly: boolean; allowSchemaChanges: boolean;
}
export interface PortableConnections { version: 1; connections: PortableConnection[] }

export interface SavedQuery {
  id: string;
  name: string;
  folder: string;
  statement: string;
  parameters?: unknown[];
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
}
export interface SaveQueryInput {
  id?: string;
  name: string;
  folder?: string;
  statement: string;
  parameters?: unknown[];
  favorite?: boolean;
}
export interface SavedQueries { queries: SavedQuery[] }

export type Item = Record<string, unknown>; // sets are {"$set": [...]}, binary is {"$binary": "<base64>"}

export interface ItemsRequest {
  table: string;
  mode: "scan" | "query";
  indexName?: string;
  keyCondition?: string;
  filter?: string;
  names?: Record<string, string>;
  values?: Record<string, unknown>;
  limit: number;
  startKey?: Item;
  forward?: boolean;
}
export interface ItemsPage { items: Item[]; lastKey: Item | null; count: number; scannedCount: number; consumedCapacity?: number; ms: number }

export interface VectorSearchRequest { table: string; indexName: string; vector: number[]; topK: number }
export interface VectorSearchResult { item: Item; score: number }
export interface VectorSearchResponse { results: VectorSearchResult[]; vectorSearchRequestBytes?: number; ms: number }
export type EmbeddingModel = "text-embedding-3-small" | "text-embedding-3-large" | "text-embedding-ada-002";
export interface EmbeddingRequest { text: string; model: EmbeddingModel; dimensions: number }
export interface EmbeddingResponse { vector: number[] }

export interface StatementRequest { statement: string; parameters?: unknown[]; limit?: number; nextToken?: string }
export interface StatementResult { items: Item[]; nextToken: string | null; ms: number; consumedCapacity?: number }

export type ExportFormat = "json" | "jsonl" | "csv" | "bson" | "sql";
export type ExportSource =
  | { kind: "query"; request: Omit<ItemsRequest, "limit" | "startKey"> }
  | { kind: "statement"; statement: string; parameters?: unknown[] };
export interface ExportRequest { source: ExportSource; format: ExportFormat; name: string; maxRows?: number }

/** Export and import both run as background jobs; the UI polls this. */
export interface JobStatus {
  id: string; kind: "export" | "import"; state: "running" | "done" | "error" | "cancelled";
  rows: number; failed: number; bytes: number; scanned?: number; capacity?: number;
  note?: string; error?: string; fileName?: string; startedAt: number; endedAt?: number;
}
export interface UploadInfo { uploadId: string; name: string; size: number }
export interface ImportPreview { format: "json" | "jsonl" | "bson" | "sql"; sample: Item[]; checked: number; invalid: number; problems: string[]; truncated: boolean }

export type OpKind =
  | "connection.open" | "connection.close" | "log.clear"
  | "item.put" | "item.delete" | "item.restore" | "statement.write" | "import"
  | "schema.createTable" | "schema.alterTable" | "schema.deleteTable"
  | "schema.backup" | "schema.restore" | "schema.pitr";
/** One line of the operation log: a record of something that changed data or schema. */
export interface OpEntry {
  id: string; at: number;
  connection: { id: string; name: string; region: string };
  kind: OpKind; table?: string; summary: string; ok: boolean; error?: string; ms?: number;
  details?: Record<string, unknown>;
  restorable?: "put" | "delete"; // "put": write details.before back. "delete": remove details.key (the item was new).
}
export interface OpList { entries: OpEntry[]; total: number; logError?: string }

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export const IPC = {
  openConnection: "connection:open",
  closeConnection: "connection:close",
  describeTable: "table:describe",
  getRecoveryStatus: "table:recovery-status",
  listBackups: "table:backups",
  updatePointInTimeRecovery: "table:pitr",
  createBackup: "table:backup-create",
  deleteBackup: "table:backup-delete",
  restoreBackup: "table:backup-restore",
  restorePointInTime: "table:pitr-restore",
  listTables: "table:list",
  queryItems: "items:query",
  searchVectors: "items:search-vectors",
  createEmbedding: "ai:create-embedding",
  putItem: "items:put",
  deleteItem: "items:delete",
  listOperations: "ops:list",
  restoreOperation: "ops:restore",
  clearOperations: "ops:clear",
  createTable: "table:create",
  alterTable: "table:alter",
  deleteTable: "table:delete",
  executeStatement: "stmt:execute",
  startExport: "export:start",
  saveExport: "export:save",
  jobStatus: "job:status",
  cancelJob: "job:cancel",
  pickImportFile: "import:pick",
  previewImport: "import:preview",
  startImport: "import:start",
  listConnections: "conn:list",
  saveConnection: "conn:save",
  duplicateConnection: "conn:duplicate",
  deleteConnection: "conn:delete",
  listQueries: "queries:list",
  saveQuery: "queries:save",
  deleteQuery: "queries:delete",
} as const;

/** The only surface the renderer gets (exposed as window.studio by the preload script). */
export interface StudioApi {
  openConnection(config: ConnectionConfig): Promise<Result<{ summary: ConnectionSummary; tables: string[] }>>;
  closeConnection(): Promise<Result<null>>;
  describeTable(name: string): Promise<Result<TableDetails>>;
  getRecoveryStatus(table: string): Promise<Result<PointInTimeRecoveryInfo>>;
  listBackups(table: string): Promise<Result<TableBackup[]>>;
  updatePointInTimeRecovery(table: string, enabled: boolean): Promise<Result<null>>;
  createBackup(table: string, backupName: string): Promise<Result<null>>;
  deleteBackup(table: string, backupArn: string): Promise<Result<null>>;
  restoreBackup(table: string, backupArn: string, targetTable: string): Promise<Result<null>>;
  restorePointInTime(table: string, targetTable: string, restoreDateTime: string): Promise<Result<null>>;
  listTables(): Promise<Result<string[]>>;
  queryItems(req: ItemsRequest): Promise<Result<ItemsPage>>;
  searchVectors(req: VectorSearchRequest): Promise<Result<VectorSearchResponse>>;
  createEmbedding(req: EmbeddingRequest): Promise<Result<EmbeddingResponse>>;
  putItem(table: string, item: Item): Promise<Result<null>>;
  deleteItem(table: string, key: Item): Promise<Result<null>>;
  listOperations(limit?: number): Promise<Result<OpList>>;
  restoreOperation(id: string): Promise<Result<null>>;
  clearOperations(): Promise<Result<null>>;
  createTable(spec: CreateTableSpec): Promise<Result<null>>;
  alterTable(table: string, change: TableChange): Promise<Result<null>>;
  deleteTable(table: string, confirmName: string): Promise<Result<null>>;
  executeStatement(req: StatementRequest): Promise<Result<StatementResult>>;
  startExport(req: ExportRequest): Promise<Result<{ jobId: string }>>;
  saveExport(jobId: string): Promise<Result<{ saved: boolean }>>; // desktop: save dialog. Web: browser download.
  jobStatus(jobId: string): Promise<Result<JobStatus>>;
  cancelJob(jobId: string): Promise<Result<null>>;
  pickImportFile(): Promise<Result<UploadInfo | null>>; // desktop: open dialog. Web: file picker + upload.
  previewImport(uploadId: string, table: string): Promise<Result<ImportPreview>>;
  startImport(uploadId: string, table: string): Promise<Result<{ jobId: string }>>;
  listConnections(): Promise<Result<SavedConnections>>;
  saveConnection(config: ConnectionConfig): Promise<Result<SavedConnections>>;
  duplicateConnection(id: string, newId: string, name: string): Promise<Result<SavedConnections>>;
  deleteConnection(id: string): Promise<Result<SavedConnections>>;
  listQueries(): Promise<Result<SavedQueries>>;
  saveQuery(input: SaveQueryInput): Promise<Result<SavedQueries>>;
  deleteQuery(id: string): Promise<Result<SavedQueries>>;
}
