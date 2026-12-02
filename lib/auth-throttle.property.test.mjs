// Property tests for the global password backoff (20ad98bc).
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const {
  AUTH_THROTTLE_MAX_DELAY_MS,
  AUTH_THROTTLE_RESET_AFTER_MS,
  backoffDelayMs,
  createAuthThrottleState,
  getAuthRetryAfterMs,
  recordAuthFailure,
  recordAuthSuccess,
  retryAfterSeconds,
} = await createJiti(import.meta.url).import("./auth-throttle.ts");

test("backoff is non-decreasing and capped", () => {
  fc.assert(fc.property(fc.integer({ min: -5, max: 10_000 }), (n) => {
    const delay = backoffDelayMs(n);
    assert.ok(delay >= 0 && delay <= AUTH_THROTTLE_MAX_DELAY_MS);
    assert.ok(backoffDelayMs(n + 1) >= delay);
  }));
});

test("the reset window outlasts the longest block", () => {
  assert.ok(AUTH_THROTTLE_RESET_AFTER_MS > AUTH_THROTTLE_MAX_DELAY_MS);
});

// A random session: attackers who always wait out the block, sometimes longer.
const step = fc.oneof(
  fc.record({ kind: fc.constant("fail"), extraWait: fc.integer({ min: 0, max: 2 * AUTH_THROTTLE_RESET_AFTER_MS }) }),
  fc.record({ kind: fc.constant("success"), extraWait: fc.integer({ min: 0, max: 1000 }) }),
);

test("waiting out a block never resets the backoff; only success or the idle window does", () => {
  fc.assert(fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
    const state = createAuthThrottleState();
    let now = 1_000_000;
    let lastDelay = 0;
    let lastFailureAt = null;
    for (const s of steps) {
      now += getAuthRetryAfterMs(now, state) + s.extraWait;
      assert.equal(getAuthRetryAfterMs(now, state), 0, "attempt accepted once the block is over");
      if (s.kind === "success") {
        recordAuthSuccess(state);
        lastDelay = 0;
        lastFailureAt = null;
        continue;
      }
      const idleExpired = lastFailureAt !== null && now - lastFailureAt >= AUTH_THROTTLE_RESET_AFTER_MS;
      const delay = recordAuthFailure(now, state);
      if (lastFailureAt === null || idleExpired) assert.equal(delay, backoffDelayMs(1));
      else assert.ok(delay >= lastDelay, `delay dropped from ${lastDelay} to ${delay}`);
      assert.equal(getAuthRetryAfterMs(now, state), delay);
      lastDelay = delay;
      lastFailureAt = now;
    }
  }), { numRuns: 2000 });
});

test("Retry-After is at least one second and covers the wait", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: AUTH_THROTTLE_MAX_DELAY_MS }), (ms) => {
    const seconds = retryAfterSeconds(ms);
    assert.ok(seconds >= 1 && seconds * 1000 >= ms);
  }));
});
