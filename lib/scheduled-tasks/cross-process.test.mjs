import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { createJiti } from "jiti";

// Real processes racing at shared wall-clock instants: the lease takeover and
// the slot claim must each have exactly one winner per round.

const run = promisify(execFile);
const CHILD = fileURLToPath(new URL("./race-child.mjs", import.meta.url));
const CHILDREN = 4;
const ROUNDS = 40;
const SPACING_MS = 25;
const store = await createJiti(import.meta.url).import("./store.ts");

function tempDir(t, prefix) {
  const path = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

async function race(args) {
  // Long enough for every child to load jiti and the module before round 0.
  const startAt = Date.now() + 4_000;
  const results = await Promise.all(Array.from({ length: CHILDREN }, () =>
    run(process.execPath, [CHILD, args[0], args[1], String(ROUNDS), String(startAt), String(SPACING_MS), ...args.slice(2)], {
      timeout: 60_000,
    })));
  const winners = Array.from({ length: ROUNDS }, () => 0);
  for (const { stdout } of results) for (const round of JSON.parse(stdout)) winners[round] += 1;
  return winners;
}

test("processes taking over a stale lease at the same instant never both win", { timeout: 90_000 }, async (t) => {
  const base = tempDir(t, "pi-web-sched-lease-race-");
  for (let round = 0; round < ROUNDS; round += 1) {
    const dir = join(base, `r${round}`);
    mkdirSync(dir);
    // A heartbeat from long ago: stale whoever the pid is.
    writeFileSync(join(dir, "scheduler.lock"), JSON.stringify({ pid: 2 ** 22 + 1, startedAt: "2000-01-01T00:00:00Z", heartbeatAt: "2000-01-01T00:00:00Z" }));
  }
  const winners = await race(["lease", base]);
  const doubled = winners.flatMap((count, round) => (count > 1 ? [round] : []));
  assert.deepEqual(doubled, [], `rounds with more than one lease holder: ${doubled.join(", ")}`);
  assert.ok(winners.every((count) => count === 1), `every round has an owner: ${winners.join(",")}`);
});

test("schedulers in different processes claim one slot once", { timeout: 90_000 }, async (t) => {
  const agentDir = tempDir(t, "pi-web-sched-claim-race-");
  const prefix = "00000000-0000-4000-8000-";
  const since = "2026-10-06T09:00:00.000Z";
  const slot = "2026-10-07T09:00:00.000Z";
  store.mutateTasks((tasks) => ({
    tasks: [...tasks, ...Array.from({ length: ROUNDS }, (_, round) => ({
      id: `${prefix}${String(round).padStart(12, "0")}`,
      name: `task ${round}`, prompt: "go", cwd: agentDir,
      schedule: { kind: "cron", expr: "0 9 * * *", timezone: "UTC" },
      toolPreset: "read-only", maxDurationMin: 30, enabled: true,
      createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
      lastScheduledFor: since, consecutiveFailures: 0,
    }))],
    result: undefined,
  }), agentDir);
  const winners = await race(["claim", agentDir, prefix, since, slot]);
  const doubled = winners.flatMap((count, round) => (count > 1 ? [round] : []));
  assert.deepEqual(doubled, [], `slots claimed more than once: ${doubled.join(", ")}`);
  assert.ok(winners.every((count) => count === 1), `every slot is claimed: ${winners.join(",")}`);
  for (const task of store.listTasks(agentDir)) assert.equal(task.lastScheduledFor, slot);
});
