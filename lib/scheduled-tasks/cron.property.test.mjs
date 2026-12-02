// Property tests for the scheduled-task cron helpers.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const { nextCronRuns, nextCronRun, previousCronRun, countCronSlotsBetween } =
  await createJiti(import.meta.url).import("./cron.ts");

const field = (max, min = 0) => fc.oneof(
  fc.constant("*"),
  fc.integer({ min, max }).map(String),
  fc.integer({ min: 2, max: Math.max(2, Math.floor(max / 2)) }).map((n) => `*/${n}`),
);
const expr = fc.tuple(field(59), field(23), field(28, 1), field(12, 1), field(6))
  .map((parts) => parts.join(" "));
const zone = fc.constantFrom("UTC", "Asia/Shanghai", "America/New_York", "Europe/London", "Australia/Lord_Howe");
const instant = fc.date({ min: new Date("2025-01-01T00:00:00Z"), max: new Date("2030-12-31T00:00:00Z"), noInvalidDate: true });

test("upcoming runs are strictly after `from` and strictly increasing", () => {
  fc.assert(fc.property(expr, zone, instant, (e, tz, from) => {
    const runs = nextCronRuns(e, tz, 5, from);
    let previous = from.getTime();
    for (const run of runs) {
      assert.ok(run.getTime() > previous, `${e} ${tz} ${from.toISOString()}`);
      previous = run.getTime();
    }
  }), { numRuns: 300 });
});

test("previousCronRun is the newest slot at or before `at`", () => {
  fc.assert(fc.property(expr, zone, instant, (e, tz, at) => {
    const prev = previousCronRun(e, tz, at);
    if (!prev) return;
    assert.ok(prev.getTime() <= at.getTime());
    const next = nextCronRun(e, tz, prev);
    // No slot between prev and at.
    assert.ok(!next || next.getTime() > at.getTime(), `${e} ${tz} at=${at.toISOString()} prev=${prev.toISOString()} next=${next?.toISOString()}`);
  }), { numRuns: 300 });
});

test("countCronSlotsBetween agrees with nextCronRuns", () => {
  fc.assert(fc.property(expr, zone, instant, fc.integer({ min: 0, max: 3 * 86_400_000 }), (e, tz, since, span) => {
    const until = new Date(since.getTime() + span);
    const runs = nextCronRuns(e, tz, 200, since).filter((d) => d.getTime() < until.getTime());
    assert.equal(countCronSlotsBetween(e, tz, since, until, 200), runs.length);
  }), { numRuns: 200 });
});
