import { loadServerConfig } from "../apps/desktop/server/config";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean) => {
  condition ? pass++ : fail++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}`);
};

const rejects = (name: string, env: Record<string, string | undefined>) => {
  let rejected = false;
  try { loadServerConfig(env); } catch (error) {
    rejected = error instanceof Error && error.message.includes(name);
  }
  return rejected;
};

const defaults = loadServerConfig({});
ok("uses defaults for unset server settings", defaults.port === 3000
  && defaults.rateLimitWindowMs === 60_000 && defaults.rateLimitMax === 240
  && defaults.authRateLimitWindowMs === 60_000 && defaults.authRateLimitMax === 5 && defaults.maxUploadMb === 512
  && defaults.aiProviderTimeoutMs === 30_000);

const boundaries = loadServerConfig({
  PORT: "1",
  RATE_LIMIT_WINDOW_MS: "1",
  RATE_LIMIT_MAX: "1",
  AUTH_RATE_LIMIT_WINDOW_MS: "1",
  AUTH_RATE_LIMIT_MAX: "1",
  MAX_UPLOAD_MB: "1",
  AI_PROVIDER_TIMEOUT_MS: "100",
});
ok("accepts minimum values", boundaries.port === 1 && boundaries.rateLimitWindowMs === 1
  && boundaries.rateLimitMax === 1 && boundaries.authRateLimitWindowMs === 1 && boundaries.authRateLimitMax === 1
  && boundaries.maxUploadMb === 1 && boundaries.aiProviderTimeoutMs === 100);

const maximums = loadServerConfig({
  PORT: "65535",
  RATE_LIMIT_WINDOW_MS: "86400000",
  RATE_LIMIT_MAX: "1000000",
  AUTH_RATE_LIMIT_WINDOW_MS: "86400000",
  AUTH_RATE_LIMIT_MAX: "1000",
  MAX_UPLOAD_MB: "10240",
  AI_PROVIDER_TIMEOUT_MS: "600000",
});
ok("accepts maximum values", maximums.port === 65535 && maximums.rateLimitWindowMs === 86_400_000
  && maximums.rateLimitMax === 1_000_000 && maximums.authRateLimitWindowMs === 86_400_000
  && maximums.authRateLimitMax === 1_000 && maximums.maxUploadMb === 10_240
  && maximums.aiProviderTimeoutMs === 600_000);

ok("rejects malformed, fractional, and out-of-range values", [
  rejects("PORT", { PORT: "3000abc" }),
  rejects("RATE_LIMIT_WINDOW_MS", { RATE_LIMIT_WINDOW_MS: "1.5" }),
  rejects("RATE_LIMIT_MAX", { RATE_LIMIT_MAX: "0" }),
  rejects("AUTH_RATE_LIMIT_MAX", { AUTH_RATE_LIMIT_MAX: "1001" }),
  rejects("MAX_UPLOAD_MB", { MAX_UPLOAD_MB: "10241" }),
  rejects("AI_PROVIDER_TIMEOUT_MS", { AI_PROVIDER_TIMEOUT_MS: "99" }),
  rejects("PORT", { PORT: "" }),
].every(Boolean));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
