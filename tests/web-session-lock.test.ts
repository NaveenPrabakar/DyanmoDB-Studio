import assert from "node:assert/strict";
import { WebSessionLock } from "../apps/desktop/core/web-session-lock";

let expired = 0;
const lock = new WebSessionLock(100, async () => { expired++; });

assert.equal(await lock.acquire("browser-a", 0), true);
assert.equal(await lock.acquire("browser-b", 50), false);
lock.release("browser-a", 50);
assert.equal(await lock.expireIfIdle(149), false);
assert.equal(await lock.expireIfIdle(150), true);
assert.equal(expired, 1);
assert.equal(await lock.acquire("browser-b", 151), true);

let cleanupAttempts = 0;
const failingLock = new WebSessionLock(10, async () => {
  cleanupAttempts++;
  throw new Error("disconnect failed");
});
assert.equal(await failingLock.acquire("browser-a", 0), true);
failingLock.release("browser-a", 0);
await assert.rejects(() => failingLock.expireIfIdle(10), /disconnect failed/);
assert.equal(await failingLock.acquire("browser-b", 10).catch(() => false), false);
assert.equal(cleanupAttempts, 2);
