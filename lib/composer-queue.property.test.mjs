// Property tests for the composer outbox (lib/composer-queue.ts): whatever the user, other windows
// and the agent do in whatever order, a queued message is delivered at most once, and until it is
// delivered or taken back it stays in the queue — nothing is lost while the process lives.
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { createJiti } from "jiti";

const { ComposerQueue } = await createJiti(import.meta.url).import("./composer-queue.ts");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0)).then(() => new Promise((resolve) => setImmediate(resolve)));

const op = fc.oneof(
  fc.record({ kind: fc.constant("enqueue") }),
  // Index into the ids enqueued so far (modulo), or past them for an id nobody holds.
  fc.record({ kind: fc.constant("take"), pick: fc.nat() }),
  fc.record({ kind: fc.constant("sendNow"), pick: fc.nat(), fail: fc.boolean() }),
  fc.record({ kind: fc.constant("runEnds"), fail: fc.boolean() }),
  fc.record({ kind: fc.constant("runStarts") }),
);

test("every queued message is delivered at most once and never lost", async () => {
  await fc.assert(fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 60 }), async (ops) => {
    let idle = false;
    let failNext = false;
    const delivered = [];
    const takenBack = [];
    const enqueued = [];
    const deliveredWhileBusy = [];
    const queue = new ComposerQueue(randomUUID(), {
      canDeliver: () => idle,
      deliver: async (item, steer) => {
        await Promise.resolve();
        if (failNext) { failNext = false; throw new Error("model refused"); }
        if (!steer && !idle) deliveredWhileBusy.push(item.id);
        delivered.push(item.id);
        idle = false; // a delivered prompt starts a run
      },
      changed: () => {},
      failed: () => {},
    });
    try {
      for (const step of ops) {
        const pickId = (pick) => enqueued[pick % (enqueued.length + 1)] ?? randomUUID();
        if (step.kind === "enqueue") {
          enqueued.push(queue.enqueue(`m${enqueued.length}`).id);
        } else if (step.kind === "take") {
          const item = queue.take(pickId(step.pick));
          if (item) takenBack.push(item.id);
        } else if (step.kind === "sendNow") {
          failNext = step.fail;
          await queue.sendNow(pickId(step.pick)).catch(() => {});
          failNext = false;
        } else if (step.kind === "runEnds") {
          failNext = step.fail;
          idle = true;
          queue.wake();
        } else {
          idle = false;
        }
        await flush();
        failNext = false;

        const pending = queue.snapshot().map((item) => item.id);
        const accounted = [...delivered, ...takenBack, ...pending];
        assert.equal(new Set(accounted).size, accounted.length, `an id is in two places: ${JSON.stringify({ delivered, takenBack, pending })}`);
        assert.deepEqual([...accounted].sort(), [...enqueued].sort(), "a queued message was lost or invented");
      }
      assert.deepEqual(deliveredWhileBusy, [], "the outbox delivered on its own while a run was going");
    } finally {
      queue.dispose();
    }
  }), { numRuns: 300 });
});

test("the outbox drains in queue order when nothing else touches it", async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 12 }), async (count) => {
    let idle = false;
    const delivered = [];
    const queue = new ComposerQueue(randomUUID(), {
      canDeliver: () => idle,
      deliver: async (item) => { delivered.push(item.message); idle = false; },
      changed: () => {},
      failed: () => {},
    });
    try {
      const messages = Array.from({ length: count }, (_, i) => `m${i}`);
      for (const message of messages) queue.enqueue(message);
      for (let i = 0; i < count; i += 1) {
        idle = true;
        queue.wake();
        await flush();
      }
      assert.deepEqual(delivered, messages);
    } finally {
      queue.dispose();
    }
  }), { numRuns: 50 });
});
