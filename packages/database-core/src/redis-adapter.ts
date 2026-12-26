import type { DatabaseAdapter } from "./index";
import type { ConnectionConfig, RedisOperations } from "@nosql-studio/shared-types";
import { UnsupportedEngineOperationError, type EngineFeature } from "./capabilities";

/** Base for Redis implementations. Table operations are never mapped to Redis keys. */
export abstract class RedisDatabaseAdapter implements DatabaseAdapter {
  readonly engine = "redis" as const;
  abstract readonly redis: RedisOperations;
  abstract connect(config: ConnectionConfig): Promise<void>;
  abstract disconnect(): Promise<void>;

  private unsupported(feature: EngineFeature): never {
    throw new UnsupportedEngineOperationError(this.engine, feature);
  }

  async listTables(): Promise<never> { return this.unsupported("tables"); }
  async describeTable(..._args: Parameters<DatabaseAdapter["describeTable"]>): Promise<never> { return this.unsupported("tables"); }
  async queryItems(..._args: Parameters<DatabaseAdapter["queryItems"]>): Promise<never> { return this.unsupported("tables"); }
  async getItem(..._args: Parameters<DatabaseAdapter["getItem"]>): Promise<never> { return this.unsupported("tables"); }
  async putItem(..._args: Parameters<DatabaseAdapter["putItem"]>): Promise<never> { return this.unsupported("tables"); }
  async deleteItem(..._args: Parameters<DatabaseAdapter["deleteItem"]>): Promise<never> { return this.unsupported("tables"); }
  async batchPut(..._args: Parameters<DatabaseAdapter["batchPut"]>): Promise<never> { return this.unsupported("tables"); }
  async createTable(..._args: Parameters<DatabaseAdapter["createTable"]>): Promise<never> { return this.unsupported("table-schema"); }
  async alterTable(..._args: Parameters<DatabaseAdapter["alterTable"]>): Promise<never> { return this.unsupported("table-schema"); }
  async deleteTable(..._args: Parameters<DatabaseAdapter["deleteTable"]>): Promise<never> { return this.unsupported("table-schema"); }
  async executeStatement(..._args: Parameters<DatabaseAdapter["executeStatement"]>): Promise<never> { return this.unsupported("partiql"); }
  async searchVectors(..._args: Parameters<DatabaseAdapter["searchVectors"]>): Promise<never> { return this.unsupported("vector-search"); }
  async getRecoveryStatus(..._args: Parameters<DatabaseAdapter["getRecoveryStatus"]>): Promise<never> { return this.unsupported("point-in-time-recovery"); }
  async updatePointInTimeRecovery(..._args: Parameters<DatabaseAdapter["updatePointInTimeRecovery"]>): Promise<never> { return this.unsupported("point-in-time-recovery"); }
  async restorePointInTime(..._args: Parameters<DatabaseAdapter["restorePointInTime"]>): Promise<never> { return this.unsupported("point-in-time-recovery"); }
  async listBackups(..._args: Parameters<DatabaseAdapter["listBackups"]>): Promise<never> { return this.unsupported("managed-backups"); }
  async createBackup(..._args: Parameters<DatabaseAdapter["createBackup"]>): Promise<never> { return this.unsupported("managed-backups"); }
  async deleteBackup(..._args: Parameters<DatabaseAdapter["deleteBackup"]>): Promise<never> { return this.unsupported("managed-backups"); }
  async restoreBackup(..._args: Parameters<DatabaseAdapter["restoreBackup"]>): Promise<never> { return this.unsupported("managed-backups"); }
}
