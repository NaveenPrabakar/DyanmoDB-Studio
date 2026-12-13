import { createAuthFailureRateLimiter } from "../apps/desktop/server/auth-rate-limit";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean) => {
  condition ? pass++ : fail++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}`);
};

let timestamp = 1_000;
const limiter = createAuthFailureRateLimiter(2, 5_000, () => timestamp);

ok("allows the configured number of failed attempts", limiter.recordFailure("client-a") === undefined
  && limiter.recordFailure("client-a") === undefined);
ok("blocks further failures and reports remaining window", limiter.recordFailure("client-a") === 5);
ok("tracks clients independently", limiter.recordFailure("client-b") === undefined);
limiter.reset("client-a");
ok("clears a client's failure bucket after successful authentication", limiter.recordFailure("client-a") === undefined
  && limiter.recordFailure("client-a") === undefined);
timestamp += 5_000;
ok("expires failure buckets at the window boundary", limiter.recordFailure("client-a") === undefined);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
