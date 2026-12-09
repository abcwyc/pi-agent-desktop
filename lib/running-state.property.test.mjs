// Model-based tests for what "this session is running" means on the server.
//
// The running state reaches the page through several channels (the session's own SSE stream,
// the running-events stream, get_state reconciliation), and most fixes to the core chain since
// 2026-09 were one of them disagreeing with the others: a spinner that never stops, a page that
// shows idle during a retry back-off. These properties drive a fake pi AgentSession through
// random but SDK-valid event sequences and check that every channel tells the same story.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { AgentSessionWrapper, subscribeRunningSessions, getRunningRpcSessionIds } = await jiti.import("./rpc-manager.ts");
const { createAgentEventStream } = await jiti.import("./agent-event-stream.ts");
const { readAgentRunActivity, readConnectedRunActivity } = await jiti.import("./agent-run-state.ts");

const SID = "running-state-property";

/**
 * A pi AgentSession reduced to the flags the wrapper reads, as pi 1.8 defines them
 * (agent-session.js): `isStreaming` is `_isAgentRunActive`, set from the run's start to its
 * `agent_settled`, so it stays true across the auto-retry back-off and the post-run pipeline;
 * `isIdle` is `!_isAgentRunActive && !isCompacting`. `model.streaming` is only the agent loop's
 * turn, which the actions use to stay SDK-valid (a turn ends before a retry or a settle).
 */
function makeInner() {
  const listeners = new Set();
  const model = { runActive: false, streaming: false, compacting: false };
  const inner = {
    sessionId: SID,
    sessionFile: "",
    get isStreaming() { return model.runActive; },
    get isIdle() { return !model.runActive && !model.compacting; },
    get isCompacting() { return model.compacting; },
    isBashRunning: false,
    // persistBashOnlySession() reads these after a `!command`.
    sessionManager: { getCwd: () => process.cwd(), getSessionFile: () => undefined, getEntries: () => [] },
    agent: { state: {} },
    settingsManager: { getDefaultTools: () => [], getShellPath: () => undefined },
    subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    dispose() {},
    // get_state reads these.
    getContextUsage: () => undefined,
    getSteeringMessages: () => [],
    getFollowUpMessages: () => [],
    executeBash: async () => ({ output: "", exitCode: 0, cancelled: false, truncated: false }),
    abortBash() {},
    emit(event) { for (const listener of [...listeners]) listener(event); },
  };
  return { inner, model };
}

/** Each action applies only where pi could emit it; otherwise it is skipped. */
const ACTIONS = {
  start({ inner, model }) {
    if (model.runActive || model.compacting) return false;
    model.runActive = true; model.streaming = true;
    inner.emit({ type: "agent_start" });
    return true;
  },
  endTurn({ inner, model }) {
    if (!model.streaming) return false;
    model.streaming = false;
    inner.emit({ type: "agent_end", messages: [] });
    return true;
  },
  retry({ inner, model }) {
    if (!model.runActive || model.streaming) return false;
    inner.emit({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 1, errorMessage: "overloaded" });
    model.streaming = true;
    inner.emit({ type: "agent_start" });
    return true;
  },
  settle({ inner, model }) {
    if (!model.runActive || model.streaming || model.compacting) return false;
    model.runActive = false;
    inner.emit({ type: "agent_settled" });
    return true;
  },
  compactStart({ inner, model }) {
    if (model.compacting || model.streaming) return false;
    model.compacting = true;
    inner.emit({ type: "compaction_start", reason: "threshold" });
    return true;
  },
  compactEnd({ inner, model }) {
    if (!model.compacting) return false;
    model.compacting = false;
    inner.emit({ type: "compaction_end", reason: "threshold", aborted: false, willRetry: false });
    return true;
  },
};
const actionSequence = fc.array(fc.constantFrom(...Object.keys(ACTIONS)), { minLength: 1, maxLength: 40 });

const expectedRunning = ({ model }) => model.runActive || model.streaming || model.compacting;

function withWrapper(run) {
  const session = makeInner();
  const wrapper = new AgentSessionWrapper(session.inner);
  const previous = globalThis.__piSessions;
  globalThis.__piSessions = new Map([[SID, wrapper]]);
  wrapper.start();
  return Promise.resolve()
    .then(() => run(session, wrapper))
    .finally(() => {
      wrapper.destroy();
      globalThis.__piSessions = previous;
    });
}

test("isRunning() is true exactly while pi has a run, a turn or a compaction in flight", async () => {
  await fc.assert(fc.asyncProperty(actionSequence, (actions) => withWrapper((session, wrapper) => {
    for (const action of actions) {
      ACTIONS[action](session);
      assert.equal(wrapper.isRunning(), expectedRunning(session), `after ${action} (${JSON.stringify(session.model)})`);
    }
  })), { numRuns: 300 });
});

test("the running-events stream's last frame always agrees with isRunning()", async () => {
  await fc.assert(fc.asyncProperty(actionSequence, (actions) => withWrapper((session, wrapper) => {
    let lastFrame = null;
    const unsubscribe = subscribeRunningSessions((ids) => { lastFrame = [...ids]; });
    try {
      for (const action of actions) {
        if (!ACTIONS[action](session)) continue;
        const running = wrapper.isRunning();
        assert.deepEqual(getRunningRpcSessionIds(), running ? [SID] : [], `registry after ${action}`);
        // A frame goes out only on a change, so no frame yet means "never ran".
        assert.equal((lastFrame ?? []).includes(SID), running,
          `last frame after ${action} (${JSON.stringify(session.model)})`);
      }
    } finally {
      unsubscribe();
    }
  })), { numRuns: 300 });
});

async function readConnectedEvent(wrapper) {
  const controller = new AbortController();
  const stream = createAgentEventStream(new Request("http://localhost/", { signal: controller.signal }), SID, Promise.resolve(wrapper));
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    // The first frame is an SSE comment (":"); read until the `connected` data line.
    while (!text.includes('"type":"connected"') || !text.trimEnd().endsWith("}")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
  const line = text.split("\n").find((l) => l.startsWith("data: ") && l.includes('"connected"'));
  return JSON.parse(line.slice("data: ".length));
}

// Audit 2026-12-09, I3: `connected` once carried only `isStreaming`, which pi 1.8 keeps true for
// a whole run but not for a compaction outside one (a manual /compact): a page that reconnected
// then showed idle. Minimal counterexample against the old code: [compactStart].
test("a stream opened mid-run says the session is running", async () => {
  await fc.assert(fc.asyncProperty(actionSequence, (actions) => withWrapper(async (session, wrapper) => {
    for (const action of actions) ACTIONS[action](session);
    const connected = await readConnectedEvent(wrapper);
    assert.equal(connected.type, "connected");
    assert.equal(connected.running, wrapper.isRunning(), JSON.stringify(session.model));
  })), { numRuns: 100 });
});

// Audit 2026-12-09, I2: `!command` checked its own four flags. Against pi 1.8 they agree with
// isRunning() (isStreaming spans the run, back-off included), so this pins the check to the one
// definition of busy rather than fixing an observed failure.
test("a shell command is refused exactly while the session is running", async () => {
  await fc.assert(fc.asyncProperty(actionSequence, (actions) => withWrapper(async (session, wrapper) => {
    for (const action of actions) ACTIONS[action](session);
    const running = wrapper.isRunning();
    const refused = await wrapper.send({ type: "bash", command: "true" }).then(() => false, () => true);
    assert.equal(refused, running, JSON.stringify(session.model));
  })), { numRuns: 100 });
});

// A page whose stream drops mid-run reconnects with `?resume=<epoch>:<seq>` (lib/agent-event-log.ts).
// Whatever the session did meanwhile, the resumed stream hands it exactly the events a page that
// never dropped would have received and could not rebuild, in order, with their numbers.
test("a resumed stream replays exactly the events a page missed while it was away", async () => {
  await fc.assert(fc.asyncProperty(actionSequence, actionSequence, (before, away) => withWrapper(async (session, wrapper) => {
    const live = [];
    const stop = wrapper.onEvent((event, seq) => { if (seq !== undefined) live.push({ seq, type: event.type }); });
    try {
      for (const action of before) ACTIONS[action](session);
      const point = { epoch: wrapper.eventEpoch, seq: wrapper.lastEventSeq };
      for (const action of away) ACTIONS[action](session);

      const controller = new AbortController();
      const stream = createAgentEventStream(new Request("http://localhost/", { signal: controller.signal }), SID, Promise.resolve(wrapper), undefined, point);
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      const missed = live.filter((entry) => entry.seq > point.seq);
      const frames = [];
      let text = "";
      try {
        while (frames.length < missed.length + 1) {
          const { value, done } = await reader.read();
          if (done) break;
          text += decoder.decode(value);
          const parts = text.split("\n\n");
          text = parts.pop();
          for (const part of parts) if (part.startsWith("data: ")) frames.push(JSON.parse(part.slice("data: ".length)));
        }
      } finally {
        controller.abort();
        await reader.cancel().catch(() => {});
      }
      const [connected, ...replayed] = frames;
      assert.equal(connected.resumed, true);
      assert.equal(connected.running, wrapper.isRunning());
      assert.equal(connected.seq, wrapper.lastEventSeq);
      assert.deepEqual(replayed.map(({ seq, type }) => ({ seq, type })), missed);
    } finally {
      stop();
    }
  })), { numRuns: 150 });
});

// Stage 3 (2026-12-09): the page once combined isStreaming / isPromptRunning / isCompacting
// itself, in four places. Whatever pi is doing, what it reads from GET /api/agent/[id] must say
// what isRunning() says, and keep pi's run active from its start to agent_settled.
test("a state read tells the page exactly what isRunning() and pi's run say", async () => {
  await fc.assert(fc.asyncProperty(actionSequence, (actions) => withWrapper(async (session, wrapper) => {
    for (const action of actions) {
      ACTIONS[action](session);
      const state = await wrapper.send({ type: "get_state" });
      const activity = readAgentRunActivity({ running: true, state });
      const where = `after ${action} (${JSON.stringify(session.model)})`;
      assert.equal(activity.busy, wrapper.isRunning(), `busy ${where}`);
      assert.equal(activity.runActive, session.model.runActive || session.model.streaming, `runActive ${where}`);
    }
  })), { numRuns: 300 });
});

// A page that (re)connects reads `connected` with readConnectedRunActivity(). Marking every busy
// session as running made one reconnecting during a manual /compact show a run that nothing would
// settle: the spinner stayed after compaction_end and a "run finished" notice followed
// (counterexample: [compactStart]). It must show a run exactly while pi has one, and a
// compaction exactly while pi is compacting.
test("a reconnecting page shows a run only while pi has one, and a compaction as a compaction", async () => {
  await fc.assert(fc.asyncProperty(actionSequence, (actions) => withWrapper(async (session, wrapper) => {
    for (const action of actions) ACTIONS[action](session);
    const connected = await readConnectedEvent(wrapper);
    const activity = readConnectedRunActivity(connected);
    const where = JSON.stringify(session.model);
    assert.equal(activity.known, true);
    assert.equal(activity.promptActive, session.model.runActive || session.model.streaming, `run ${where}`);
    assert.equal(activity.compacting, session.model.compacting, `compacting ${where}`);
    assert.equal(activity.busy, wrapper.isRunning(), `busy ${where}`);
  })), { numRuns: 200 });
});

