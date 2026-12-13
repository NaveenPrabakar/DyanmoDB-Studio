const numericSettings = {
  PORT: { defaultValue: 3000, min: 1, max: 65535 },
  RATE_LIMIT_WINDOW_MS: { defaultValue: 60_000, min: 1, max: 86_400_000 },
  RATE_LIMIT_MAX: { defaultValue: 240, min: 1, max: 1_000_000 },
  AUTH_RATE_LIMIT_WINDOW_MS: { defaultValue: 60_000, min: 1, max: 86_400_000 },
  AUTH_RATE_LIMIT_MAX: { defaultValue: 5, min: 1, max: 1_000 },
  MAX_UPLOAD_MB: { defaultValue: 512, min: 1, max: 10_240 },
  AI_PROVIDER_TIMEOUT_MS: { defaultValue: 30_000, min: 100, max: 600_000 },
} as const;

type NumericSetting = keyof typeof numericSettings;

const parseSetting = (name: NumericSetting, env: Record<string, string | undefined>): number => {
  const { defaultValue, min, max } = numericSettings[name];
  const value = env[name];
  if (value === undefined) return defaultValue;

  const text = value.trim();
  const parsed = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}; received ${JSON.stringify(value)}.`);
  }
  return parsed;
};

export const loadServerConfig = (env: Record<string, string | undefined>) => ({
  port: parseSetting("PORT", env),
  rateLimitWindowMs: parseSetting("RATE_LIMIT_WINDOW_MS", env),
  rateLimitMax: parseSetting("RATE_LIMIT_MAX", env),
  authRateLimitWindowMs: parseSetting("AUTH_RATE_LIMIT_WINDOW_MS", env),
  authRateLimitMax: parseSetting("AUTH_RATE_LIMIT_MAX", env),
  maxUploadMb: parseSetting("MAX_UPLOAD_MB", env),
  aiProviderTimeoutMs: parseSetting("AI_PROVIDER_TIMEOUT_MS", env),
});
