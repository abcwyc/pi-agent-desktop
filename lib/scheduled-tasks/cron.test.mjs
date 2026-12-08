import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const cron = await createJiti(import.meta.url).import("./cron.ts");

const at = (iso) => new Date(iso);

test("nextCronRuns honours the timezone", () => {
  const runs = cron.nextCronRuns("0 9 * * 1-5", "Asia/Shanghai", 2, at("2026-10-07T00:00:00Z"));
  assert.deepEqual(runs.map((d) => d.toISOString()), ["2026-10-07T01:00:00.000Z", "2026-10-08T01:00:00.000Z"]);
});

test("weekday expressions skip the weekend", () => {
  // 2026-10-09 is a Friday.
  const [first, second] = cron.nextCronRuns("0 9 * * 1-5", "UTC", 2, at("2026-10-09T10:00:00Z"));
  assert.equal(first.toISOString(), "2026-10-12T09:00:00.000Z");
  assert.equal(second.toISOString(), "2026-10-13T09:00:00.000Z");
});

test("previousCronRun includes a slot that is exactly now", () => {
  const exact = cron.previousCronRun("0 9 * * *", "UTC", at("2026-10-07T09:00:00Z"));
  assert.equal(exact.toISOString(), "2026-10-07T09:00:00.000Z");
  const fractional = cron.previousCronRun("0 9 * * *", "UTC", at("2026-10-07T09:00:00.500Z"));
  assert.equal(fractional.toISOString(), "2026-10-07T09:00:00.000Z");
  const before = cron.previousCronRun("0 9 * * *", "UTC", at("2026-10-07T08:59:59.500Z"));
  assert.equal(before.toISOString(), "2026-10-06T09:00:00.000Z");
});

test("previousCronRun survives croner's backward search failing on short months", () => {
  // croner 10.0.1 throws stepping into April/June/February under a `*` day field.
  assert.equal(cron.previousCronRun("0 9 * 4 *", "UTC", at("2025-06-01T00:00:00Z")).toISOString(), "2025-04-30T09:00:00.000Z");
  assert.equal(cron.previousCronRun("0 9 * 2 *", "UTC", at("2025-03-15T00:00:00Z")).toISOString(), "2025-02-28T09:00:00.000Z");
  assert.equal(cron.previousCronRun("*/5 * * 4 *", "UTC", at("2026-01-10T00:00:00Z")).toISOString(), "2025-04-30T23:55:00.000Z");
});

test("validateCron rejects bad expressions, wrong field counts and unknown timezones", () => {
  assert.throws(() => cron.validateCron("nonsense", "UTC"), /exactly five fields|invalid cron/);
  assert.throws(() => cron.validateCron("0 0 9 * * *", "UTC"), /exactly five fields/);
  assert.throws(() => cron.validateCron("0 9 * * *", "Nope/Zone"), /invalid timezone/);
  assert.doesNotThrow(() => cron.validateCron("0 9 * * *", "UTC"));
});

test("validateCron enforces the minimum interval", () => {
  assert.throws(() => cron.validateCron("* * * * *", "UTC"), /at least 5 minutes/);
  assert.throws(() => cron.validateCron("*/4 * * * *", "UTC"), /at least 5 minutes/);
  assert.throws(() => cron.validateCron("0,3 * * * *", "UTC"), /at least 5 minutes/);
  assert.doesNotThrow(() => cron.validateCron("*/5 * * * *", "UTC"));
  assert.doesNotThrow(() => cron.validateCron("0 * * * *", "UTC"));
});

test("countCronSlotsBetween counts slots strictly between the bounds", () => {
  // Hourly: 10:00 and 11:00 sit strictly between 09:00 and 12:00.
  assert.equal(cron.countCronSlotsBetween("0 * * * *", "UTC", at("2026-10-07T09:00:00Z"), at("2026-10-07T12:00:00Z")), 2);
  assert.equal(cron.countCronSlotsBetween("0 * * * *", "UTC", at("2026-10-07T09:30:00Z"), at("2026-10-07T10:00:00Z")), 0);
});

const iso = (dates) => dates.map((d) => d.toISOString());

test("a spring-forward gap never yields the same instant twice", () => {
  // fast-check's counterexample: in London 01:00 does not exist on 2026-03-29, and its
  // shifted instant (02:00 BST = 01:00Z) is also the 02:00 slot.
  const expr = "0 * * 3 */2";
  const since = at("2026-03-26T16:21:15.414Z");
  const until = new Date(since.getTime() + 203_924_587);
  const runs = cron.nextCronRuns(expr, "Europe/London", 200, since).filter((d) => d < until);
  assert.equal(runs.length, 33);
  assert.deepEqual(iso(runs.slice(-3)), ["2026-03-28T23:00:00.000Z", "2026-03-29T00:00:00.000Z", "2026-03-29T01:00:00.000Z"]);
  assert.equal(cron.countCronSlotsBetween(expr, "Europe/London", since, until, 200), 33);

  assert.deepEqual(iso(cron.nextCronRuns("0 * * * *", "America/New_York", 4, at("2026-03-08T05:30:00Z"))), [
    "2026-03-08T06:00:00.000Z", // 01:00 EST
    "2026-03-08T07:00:00.000Z", // 03:00 EDT, which is also where 02:00 lands
    "2026-03-08T08:00:00.000Z",
    "2026-03-08T09:00:00.000Z",
  ]);
  assert.equal(cron.nextCronRun("0 * * * *", "Europe/London", at("2026-03-29T01:00:00Z")).toISOString(), "2026-03-29T02:00:00.000Z");
});

test("a time skipped by spring-forward runs once, at the shifted instant", () => {
  // 01:30 London does not exist on 2026-03-29; it runs at 02:30 BST.
  assert.deepEqual(iso(cron.nextCronRuns("30 1 * * *", "Europe/London", 3, at("2026-03-28T12:00:00Z"))), [
    "2026-03-29T01:30:00.000Z",
    "2026-03-30T00:30:00.000Z",
    "2026-03-31T00:30:00.000Z",
  ]);
});

test("previousCronRun never returns a slot after `at` across a spring-forward gap", () => {
  // 00:59:59Z is 00:59:59 GMT; the next slot (01:00Z, 02:00 BST) is still ahead.
  assert.equal(cron.previousCronRun("0 * * * *", "Europe/London", at("2026-03-29T00:59:59Z")).toISOString(), "2026-03-29T00:00:00.000Z");
  assert.equal(cron.previousCronRun("0 * * * *", "Europe/London", at("2026-03-29T01:00:00Z")).toISOString(), "2026-03-29T01:00:00.000Z");
  assert.equal(cron.previousCronRun("0 * * * *", "Europe/London", at("2026-03-29T01:59:59Z")).toISOString(), "2026-03-29T01:00:00.000Z");
});

test("a time repeated by fall-back runs once", () => {
  // 01:00-02:00 happens twice in London on 2026-10-25 (BST, then GMT).
  const since = at("2026-10-24T23:30:00Z");
  const runs = cron.nextCronRuns("0 * * * *", "Europe/London", 3, since);
  assert.deepEqual(iso(runs), ["2026-10-25T00:00:00.000Z", "2026-10-25T02:00:00.000Z", "2026-10-25T03:00:00.000Z"]);
  assert.equal(cron.countCronSlotsBetween("0 * * * *", "Europe/London", since, at("2026-10-25T03:00:00Z")), 2);
  assert.equal(cron.previousCronRun("0 * * * *", "Europe/London", at("2026-10-25T01:30:00Z")).toISOString(), "2026-10-25T00:00:00.000Z");
  assert.deepEqual(iso(cron.nextCronRuns("30 1 * * *", "Europe/London", 2, at("2026-10-24T12:00:00Z"))), [
    "2026-10-25T00:30:00.000Z",
    "2026-10-26T01:30:00.000Z",
  ]);
});

test("searching from inside a repeated hour never goes back to its first occurrence", () => {
  // fast-check's counterexample: 06:00Z on 2026-11-01 is 01:00 EST, the second pass of
  // New York's 01:00-02:00. croner's nextRun() answered 05:01Z (01:01 EDT), before `from`.
  const expr = "1 1 */2 */2 */2";
  const from = at("2026-11-01T06:00:00Z");
  assert.equal(cron.nextCronRun(expr, "America/New_York", from).toISOString(), "2026-11-03T06:01:00.000Z");
  assert.equal(cron.nextCronRuns(expr, "America/New_York", 1, from)[0].toISOString(), "2026-11-03T06:01:00.000Z");
  assert.equal(cron.countCronSlotsBetween(expr, "America/New_York", from, at("2026-11-02T00:00:00Z")), 0);
  assert.equal(cron.previousCronRun(expr, "America/New_York", from).toISOString(), "2026-11-01T05:01:00.000Z");
  // A slot right after the repeated range is still found: 02:00 EST = 07:00Z.
  assert.equal(cron.nextCronRun("0 2 * * *", "America/New_York", at("2026-11-01T06:30:00Z")).toISOString(), "2026-11-01T07:00:00.000Z");
  // Lord Howe repeats only 01:30-02:00 (a 30 minute shift). There croner keeps the
  // second occurrence of 01:45 (15:15Z, not 14:45Z); either way it runs once.
  assert.deepEqual(iso(cron.nextCronRuns("0,45 * * * *", "Australia/Lord_Howe", 3, at("2026-04-04T13:50:00Z"))), [
    "2026-04-04T14:00:00.000Z", // 01:00 LHDT
    "2026-04-04T15:15:00.000Z", // 01:45 LHST
    "2026-04-04T15:30:00.000Z", // 02:00 LHST
  ]);
  assert.equal(cron.nextCronRun("0,45 * * * *", "Australia/Lord_Howe", at("2026-04-04T15:05:00Z")).toISOString(), "2026-04-04T15:15:00.000Z");
});

test("validateCron accepts an hourly job across a spring-forward gap", () => {
  assert.doesNotThrow(() => cron.validateCron("0 * * * *", "Europe/London", at("2026-03-27T12:00:00Z")));
  assert.doesNotThrow(() => cron.validateCron("*/5 * * * *", "America/New_York", at("2026-03-08T06:30:00Z")));
});
