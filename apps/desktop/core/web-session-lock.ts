interface ActiveSession {
  id: string;
  lastActiveAt: number;
  activeRequests: number;
}

export class WebSessionLock {
  private active: ActiveSession | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly idleTimeoutMs: number,
    private readonly onExpire: () => Promise<void>,
  ) {}

  async acquire(id: string, now = Date.now()): Promise<boolean> {
    return this.exclusive(async () => {
      await this.expireIfIdleLocked(now);
      if (this.active && this.active.id !== id) return false;
      if (!this.active) this.active = { id, lastActiveAt: now, activeRequests: 0 };
      this.active.lastActiveAt = now;
      this.active.activeRequests++;
      return true;
    });
  }

  release(id: string, now = Date.now()): void {
    if (!this.active || this.active.id !== id) return;
    this.active.activeRequests = Math.max(0, this.active.activeRequests - 1);
    this.active.lastActiveAt = now;
  }

  async expireIfIdle(now = Date.now()): Promise<boolean> {
    return this.exclusive(() => this.expireIfIdleLocked(now));
  }

  private async expireIfIdleLocked(now: number): Promise<boolean> {
    if (!this.active || this.active.activeRequests > 0 || now - this.active.lastActiveAt < this.idleTimeoutMs) {
      return false;
    }
    await this.onExpire();
    this.active = undefined;
    return true;
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}
