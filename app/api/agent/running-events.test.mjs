import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const routeSource = readFileSync(new URL("./running/events/route.ts", import.meta.url), "utf8");
const rpcManagerSource = readFileSync(new URL("../../../lib/rpc-manager.ts", import.meta.url), "utf8");

test("local SSE sends only connection phases, even without running session changes", { timeout: 25000 }, async () => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
  const { GET } = await jiti.import("./running/events/route.ts");
  const sessions = globalThis.__piSessions;
  const bridge = globalThis.__piFeishuBridge;
  let state = "connecting";
  let wechat = { phase: "scan", qr: "https://example.org/private" };
  globalThis.__piSessions = new Map([["private-session", {
    isAlive: () => true, isRunning: () => false, isChat: () => false,
    sessionId: "private-session", wechatConnection: () => wechat,
  }]]);
  globalThis.__piFeishuBridge = {
    phase: "connected", transport: { wsClient: { getConnectionStatus: () => ({ state }) } },
  };
  let reader;
  try {
    const request = new Request("http://localhost/api/agent/running/events", { headers: { host: "localhost" } });
    reader = (await GET(request)).body.getReader();
    const read = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
    assert.equal((await read()).type, "running");
    assert.deepEqual(await read(), { type: "connections", phases: { feishu: "connecting", wechat: "scan" } });
    state = "connected";
    wechat = { phase: "connected" };
    assert.deepEqual(await read(), { type: "connections", phases: { feishu: "connected", wechat: "connected" } });
  } finally {
    await reader?.cancel();
    globalThis.__piSessions = sessions;
    globalThis.__piFeishuBridge = bridge;
  }
});

test("sidebar SSE follows the process-wide lx login without disclosing the session", { timeout: 15000 }, async () => {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
  const { GET } = await jiti.import("./running/events/route.ts");
  const { notifyRunningChange } = await jiti.import("../../../lib/rpc-manager.ts");
  const key = Symbol.for("lingxi.pi.login.bridge.v1");
  const previous = process[key];
  const connect = async () => (await GET(new Request("http://localhost/api/agent/running/events"))).body.getReader();
  async function readUsername(reader) {
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    assert.doesNotMatch(text, /cookie|private-value/);
    return JSON.parse(text.slice("data: ".length)).lxUsername;
  }
  delete process[key];
  const reader = await connect();
  try {
    assert.equal(await readUsername(reader), null);
    process[key] = { session: { username: "小林", cookie: "private-value" } };
    notifyRunningChange();
    assert.equal(await readUsername(reader), "小林");

    const reconnected = await connect();
    try {
      assert.equal(await readUsername(reconnected), "小林");
      // No change to running ids or list version, only the account changed.
      process[key].session.username = "Alex";
      notifyRunningChange();
      assert.equal(await readUsername(reader), "Alex");
      assert.equal(await readUsername(reconnected), "Alex");
      process[key].session = undefined;
      notifyRunningChange();
      assert.equal(await readUsername(reader), null);
      assert.equal(await readUsername(reconnected), null);
    } finally {
      await reconnected.cancel();
    }
  } finally {
    await reader.cancel();
    if (previous === undefined) delete process[key];
    else process[key] = previous;
  }
});

test("running SSE frames carry the session-list version and the session UI state revision for cross-window refresh", () => {
  assert.match(routeSource, /import \{ getSessionListVersion \} from "@\/lib\/session-reader"/);
  const frame = routeSource.slice(routeSource.indexOf("const frame = (ids: string[]) => ({"));
  const body = frame.slice(0, frame.indexOf("});"));
  assert.match(body, /type: "running"/);
  assert.match(body, /sessionListVersion: getSessionListVersion\(\)/);
  // Pins and archive changed in another window (#272).
  assert.match(body, /sessionUiStateRevision: getSessionUiStateRevision\(\)/);
  // The initial snapshot and every subscriber frame go through it.
  assert.match(routeSource, /subscribeRunningSessions\(\(ids\) => \{\s*encode\(frame\(ids\)\);/);
  assert.match(routeSource, /encode\(frame\(getRunningRpcSessionIds\(\)\)\);/);
  assert.doesNotMatch(routeSource, /encode\(\{ type: "running"/);
});

test("running-state broadcasts fire on both agent_start and agent_end", () => {
  const start = rpcManagerSource.indexOf('if (event.type === "agent_start")');
  const end = rpcManagerSource.indexOf('if (event.type === "agent_end")');
  assert.ok(start !== -1 && end !== -1);
  const startBlock = rpcManagerSource.slice(start, end);
  assert.match(startBlock, /notifyRunningChange\(\)/);
  assert.match(rpcManagerSource.slice(end, end + 400), /notifyRunningChange\(\)/);
});

test("session_info_changed invalidates the list cache and broadcasts a version frame", () => {
  const idx = rpcManagerSource.indexOf('if (event.type === "session_info_changed")');
  assert.ok(idx !== -1);
  const block = rpcManagerSource.slice(idx, idx + 400);
  assert.match(block, /invalidateSessionListCache\(\)/);
  assert.match(block, /notifyRunningChange\(\)/);
});

test("isRunning consults the SDK's isIdle so retry backoff is not mistaken for idle", () => {
  const idx = rpcManagerSource.indexOf("isRunning(): boolean");
  const block = rpcManagerSource.slice(idx, rpcManagerSource.indexOf("evictIfDiskAhead"));
  assert.match(block, /this\.inner\.isIdle/);
  assert.match(block, /sdkIdle === false/);
});

test("idle-timer resets cover retry backoff events", () => {
  const set = rpcManagerSource.slice(
    rpcManagerSource.indexOf("const IDLE_RESET_EVENT_TYPES"),
    rpcManagerSource.indexOf("]);", rpcManagerSource.indexOf("const IDLE_RESET_EVENT_TYPES")),
  );
  for (const type of ["auto_retry_start", "summarization_retry_scheduled", "summarization_retry_attempt_start"]) {
    assert.match(set, new RegExp(`"${type}"`));
  }
  assert.doesNotMatch(set, /"auto_compaction_end"/);
});
