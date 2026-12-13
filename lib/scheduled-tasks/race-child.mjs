// Test fixture (not a test): one of several processes racing for the same
// thing at the same instants. Rounds start at fixed wall-clock times shared by
// every child, so each round is a real cross-process race. Prints the rounds
// this process won as JSON.
//
//   node race-child.mjs lease <baseDir> <rounds> <startAtMs> <spacingMs>
//   node race-child.mjs claim <agentDir> <rounds> <startAtMs> <spacingMs> <taskIdPrefix> <since> <slot>
import { join } from "node:path";
import { createJiti } from "jiti";

const [mode, base, roundsArg, startArg, spacingArg, ...rest] = process.argv.slice(2);
const rounds = Number(roundsArg);
const startAt = Number(startArg);
const spacing = Number(spacingArg);
const jiti = createJiti(import.meta.url);

let attempt;
if (mode === "lease") {
  const { acquireLease } = await jiti.import("./lease.ts");
  attempt = (round) => acquireLease(join(base, `r${round}`));
} else {
  const { Scheduler } = await jiti.import("./scheduler.ts");
  const [prefix, since, slot] = rest;
  const scheduler = new Scheduler({ runnerDeps: {}, agentDir: base, isPidAlive: () => true });
  attempt = (round) => {
    const id = `${prefix}${String(round).padStart(12, "0")}`;
    try {
      return Boolean(scheduler.claimSlot({ id }, new Date(since), new Date(slot)));
    } catch {
      return false;
    }
  };
}

const won = [];
for (let round = 0; round < rounds; round += 1) {
  const at = startAt + round * spacing;
  while (Date.now() < at) { /* spin: a timer would blur the start */ }
  if (attempt(round)) won.push(round);
}
// Stay alive until every child is done: a winner that exits is a dead owner,
// and taking over a dead owner's lease is allowed.
const allDone = startAt + rounds * spacing + 2_500;
while (Date.now() < allDone) { /* spin */ }
process.stdout.write(JSON.stringify(won));
