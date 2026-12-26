import { createClient } from "redis";
import { RedisDatabaseAdapter } from "@nosql-studio/database-core";
import type { ConnectionConfig } from "@nosql-studio/shared-types";

/** The selected logical database takes precedence over a URI path. */
export function redisConnectionUrl(config: ConnectionConfig): string {
  if (config.engine !== "redis" || !config.redis || config.redis.topology !== "standalone" ||
      !Number.isSafeInteger(config.redis.database) || config.redis.database < 0) {
    throw new Error("Choose a valid standalone Redis database number.");
  }
  let url: URL;
  try {
    if (config.connectionString?.trim()) url = new URL(config.connectionString.trim());
    else {
      if (!config.host?.trim()) throw new Error("Host required");
      const host = config.host.includes(":") && !config.host.startsWith("[") ? `[${config.host}]` : config.host;
      url = new URL(`redis://${host}:${config.port ?? 6379}`);
    }
    if ((url.protocol !== "redis:" && url.protocol !== "rediss:") || !url.hostname ||
        (url.pathname !== "" && url.pathname !== "/" && !/^\/\d+$/.test(url.pathname))) throw new Error("Invalid URI");
  } catch { throw new Error("Enter a valid redis:// or rediss:// URI, or a host and port."); }
  url.pathname = `/${config.redis.database}`;
  return url.toString();
}

/** Connection lifecycle for the standalone Redis profile. Key operations follow in later tickets. */
export class RedisDbAdapter extends RedisDatabaseAdapter {
  private client: ReturnType<typeof createClient> | null = null;
  constructor(private readonly makeClient: typeof createClient = createClient) { super(); }

  async connect(config: ConnectionConfig): Promise<void> {
    await this.disconnect();
    const client = this.makeClient({
      url: redisConnectionUrl(config),
      socket: { connectTimeout: 5000, reconnectStrategy: false },
    });
    client.on("error", () => { /* Connection failures are returned to the caller. */ });
    try {
      await client.connect();
      await client.ping();
      this.client = client;
    } catch (error) {
      if (client.isOpen) client.destroy();
      const message = error instanceof Error ? error.message : "Connection failed";
      throw new Error(`Could not connect to Redis: ${message}`);
    }
  }

  async disconnect(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (client?.isOpen) client.destroy();
  }
}
