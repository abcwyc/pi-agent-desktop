import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const lease = await jiti.import("./lease.ts");
const { LOCK_STALE_MS } = await jiti.import("./file-lock.ts");

function dir(t) {
  const path = mkdtempSync(join(tmpdir(), "pi-web-sched-lease-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
const T0 = new Date("2026-10-07T10:00:00Z");
const plus = (ms) => new Date(T0.getTime() + ms);
const alive = () => true;
const dead = () => false;

test("the first process takes the lease and keeps it across heartbeats", (t) => {
  const d = dir(t);
  assert.equal(lease.acquireLease(d, { pid: 1, now: T0, alive }), true);
  assert.equal(lease.acquireLease(d, { pid: 1, now: plus(30_000), alive }), true);
  assert.equal(JSON.parse(readFileSync(lease.leasePath(d), "utf8")).startedAt, T0.toISOString());
});

test("a second live process is refused while the heartbeat is fresh", (t) => {
  const d = dir(t);
  lease.acquireLease(d, { pid: 1, now: T0, alive });
  assert.equal(lease.acquireLease(d, { pid: 2, now: plus(30_000), alive }), false);
});

test("a stale heartbeat or a dead owner can be taken over", (t) => {
  const d = dir(t);
  lease.acquireLease(d, { pid: 1, now: T0, alive });
  assert.equal(lease.acquireLease(d, { pid: 2, now: plus(30_000), alive: dead }), true);
  assert.equal(lease.acquireLease(d, { pid: 1, now: plus(31_000), alive }), false);
  // pid 2 stops heartbeating; after the stale window pid 1 takes it back.
  assert.equal(lease.acquireLease(d, { pid: 1, now: plus(30_000 + lease.LEASE_STALE_MS + 1), alive }), true);
});

test("only the owner can release", (t) => {
  const d = dir(t);
  lease.acquireLease(d, { pid: 1, now: T0, alive });
  lease.releaseLease(d, 2);
  assert.equal(existsSync(lease.leasePath(d)), true);
  lease.releaseLease(d, 1);
  assert.equal(existsSync(lease.leasePath(d)), false);
});

test("isPidAlive recognises this process and a long-gone one", () => {
  assert.equal(lease.isPidAlive(process.pid), true);
  assert.equal(lease.isPidAlive(2 ** 22 + 12345), false);
});

test("lease diagnostics report heartbeat freshness and owner liveness", (t) => {
  const d = dir(t);
  lease.acquireLease(d, { pid: 7, now: T0, alive });
  assert.deepEqual(lease.readLeaseInfo(d, { now: plus(30_000), alive }), {
    pid: 7,
    startedAt: T0.toISOString(),
    heartbeatAt: T0.toISOString(),
    fresh: true,
    alive: true,
  });
  const deadOwner = lease.readLeaseInfo(d, { now: plus(30_000), alive: dead });
  assert.equal(deadOwner.alive, false);
  const stale = lease.readLeaseInfo(d, {
    now: plus(lease.LEASE_STALE_MS + 1),
    alive,
  });
  assert.equal(stale.fresh, false);
  assert.equal(lease.readLeaseInfo(join(d, "missing"), { now: T0, alive }), null);
});

test("a takeover waits for the process holding the takeover lock instead of deciding beside it", (t) => {
  const d = dir(t);
  lease.acquireLease(d, { pid: 1, now: T0, alive });
  // Another process is between its read and its write.
  mkdirSync(lease.leaseTakeoverLockPath(d));
  assert.equal(lease.acquireLease(d, { pid: 2, now: plus(30_000), alive: dead }), false);
  assert.equal(JSON.parse(readFileSync(lease.leasePath(d), "utf8")).pid, 1);
});

test("a takeover lock left by a process that died is removed once stale", (t) => {
  const d = dir(t);
  lease.acquireLease(d, { pid: 1, now: T0, alive });
  const lock = lease.leaseTakeoverLockPath(d);
  mkdirSync(lock);
  const old = new Date(Date.now() - LOCK_STALE_MS - 1_000);
  utimesSync(lock, old, old);
  assert.equal(lease.acquireLease(d, { pid: 2, now: plus(30_000), alive: dead }), true);
  assert.equal(existsSync(lock), false, "the lock is released after the takeover");
});
