type FailureBucket = { count: number; resetAt: number };

export const createAuthFailureRateLimiter = (
  max: number,
  windowMs: number,
  now: () => number = Date.now,
) => {
  const buckets = new Map<string, FailureBucket>();

  return {
    recordFailure(key: string): number | undefined {
      const timestamp = now();
      for (const [bucketKey, bucket] of buckets) {
        if (timestamp >= bucket.resetAt) buckets.delete(bucketKey);
      }

      const bucket = buckets.get(key);
      if (!bucket) {
        buckets.set(key, { count: 1, resetAt: timestamp + windowMs });
        return undefined;
      }
      if (bucket.count >= max) return Math.max(1, Math.ceil((bucket.resetAt - timestamp) / 1000));

      bucket.count += 1;
      return undefined;
    },
    reset(key: string): void {
      buckets.delete(key);
    },
  };
};
