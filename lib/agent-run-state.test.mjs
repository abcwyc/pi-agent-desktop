import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { readAgentRunActivity, readConnectedRunActivity } = await jiti.import("./agent-run-state.ts");

test("a session the server has not loaded, or a failed read, is idle", () => {
  for (const reply of [null, undefined, {}, { running: false }, { running: false, state: { isStreaming: true, isRunning: true } }, { running: true }]) {
    assert.equal(readAgentRunActivity(reply).busy, false, JSON.stringify(reply));
    assert.equal(readAgentRunActivity(reply).promptActive, false, JSON.stringify(reply));
  }
});

test("the server's isRunning decides busy, even where the flags say nothing", () => {
  // A `!` command or a manual compaction's queued work: no run, no prompt, still busy.
  assert.deepEqual(readAgentRunActivity({ running: true, state: { isRunning: true, isAgentRunActive: false, isStreaming: false } }), {
    busy: true, runActive: false, promptActive: false, streaming: false, promptPending: false, compacting: false, bash: false,
  });
  assert.equal(readAgentRunActivity({ running: true, state: { isRunning: false, isStreaming: false } }).busy, false);
});

test("pi's run counts as a run whether or not this SDK reports it as streaming", () => {
  const activity = readAgentRunActivity({ running: true, state: { isRunning: true, isAgentRunActive: true, isStreaming: false } });
  assert.equal(activity.runActive, true);
  assert.equal(activity.promptActive, true);
  assert.equal(activity.streaming, false);
});

test("a server older than isRunning / isAgentRunActive is read with the old flags", () => {
  assert.equal(readAgentRunActivity({ running: true, state: { isStreaming: true } }).runActive, true);
  assert.equal(readAgentRunActivity({ running: true, state: { isPromptRunning: true } }).promptActive, true);
  assert.equal(readAgentRunActivity({ running: true, state: { isCompacting: true } }).busy, true);
  assert.equal(readAgentRunActivity({ running: true, state: { isBashRunning: true } }).busy, true);
  assert.equal(readAgentRunActivity({ running: true, state: {} }).busy, false);
});

test("connected: a manual compaction outside a run is a compaction, not a run", () => {
  const activity = readConnectedRunActivity({
    running: true,
    isStreaming: false,
    runState: { isRunning: true, isAgentRunActive: false, isStreaming: false, isPromptRunning: false, isCompacting: true, isBashRunning: false },
  });
  assert.equal(activity.known, true);
  assert.equal(activity.promptActive, false);
  assert.equal(activity.compacting, true);
  assert.equal(activity.busy, true);
});

test("connected: a prompt still being admitted counts as a run starting", () => {
  const activity = readConnectedRunActivity({ runState: { isRunning: true, isAgentRunActive: false, isStreaming: false, isPromptRunning: true } });
  assert.equal(activity.promptActive, true);
  assert.equal(activity.runActive, false);
  assert.equal(activity.promptPending, true);
});

test("connected from an older server is read as before: running or isStreaming means a run", () => {
  assert.deepEqual(
    [readConnectedRunActivity({ running: true }), readConnectedRunActivity({ isStreaming: true }), readConnectedRunActivity({ running: false, isStreaming: true }), readConnectedRunActivity({})]
      .map(({ promptActive, known }) => ({ promptActive, known })),
    [{ promptActive: true, known: false }, { promptActive: true, known: false }, { promptActive: false, known: false }, { promptActive: false, known: false }],
  );
});

