import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const root = await mkdtemp(path.join(os.tmpdir(), "pi-web-agent-behavior-route-"));
const agentDir = path.join(root, "agent");
const projectDir = path.join(root, "project");
await mkdir(agentDir);
await mkdir(path.join(projectDir, ".pi"), { recursive: true });
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
test.after(async () => {
  globalThis.__piSessions?.clear();
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  await rm(root, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { tsconfigPaths: true, interopDefault: true });
const { GET, PUT } = await jiti.import("./route.ts");
const { readAgentBehavior } = await jiti.import("@/lib/agent-behavior-settings");

const settingsPath = path.join(agentDir, "settings.json");
const DEFAULTS = { autoCompaction: true, autoRetry: true, steeringMode: "one-at-a-time", followUpMode: "one-at-a-time" };
const readSettings = async () => JSON.parse(await readFile(settingsPath, "utf8"));

function put(body, headers = { host: "localhost", "Content-Type": "application/json" }) {
  return PUT(new Request("http://localhost/api/agent-behavior", {
    method: "PUT", headers, body: typeof body === "string" ? body : JSON.stringify(body),
  }));
}

function piValues(manager) {
  return {
    autoCompaction: manager.getCompactionEnabled(),
    autoRetry: manager.getRetryEnabled(),
    steeringMode: manager.getSteeringMode(),
    followUpMode: manager.getFollowUpMode(),
  };
}

/** Only what reloadLiveSessionSettings() touches, around pi's real SettingsManager. */
function liveSession(id, settingsManager) {
  return {
    sessionId: id,
    isAlive: () => true,
    destroy() {},
    inner: {
      settingsManager,
      agent: { steeringMode: settingsManager.getSteeringMode(), followUpMode: settingsManager.getFollowUpMode() },
    },
  };
}

test("reads the same values as pi, defaults and the legacy queueMode included", async () => {
  assert.deepEqual(await (await GET()).json(), DEFAULTS);
  for (const settings of [
    {},
    { compaction: { enabled: false }, retry: { maxRetries: 9 } },
    { queueMode: "all" },
    { queueMode: "all", steeringMode: "one-at-a-time" },
    { steeringMode: "all", followUpMode: "all", retry: { enabled: false } },
  ]) {
    await writeFile(settingsPath, JSON.stringify(settings));
    assert.deepEqual(readAgentBehavior(settings), piValues(SettingsManager.create(projectDir, agentDir)), JSON.stringify(settings));
  }
});

test("writes only the settings named and keeps every other key", async () => {
  await writeFile(settingsPath, JSON.stringify({ defaultModel: "m", compaction: { reserveTokens: 5 }, retry: { maxRetries: 9 } }));
  const response = await put({ autoCompaction: false });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...DEFAULTS, autoCompaction: false });
  assert.deepEqual(await readSettings(), { defaultModel: "m", compaction: { reserveTokens: 5, enabled: false }, retry: { maxRetries: 9 } });

  await put({ autoRetry: false, steeringMode: "all", followUpMode: "all" });
  assert.deepEqual(await readSettings(), {
    defaultModel: "m", compaction: { reserveTokens: 5, enabled: false }, retry: { maxRetries: 9, enabled: false },
    steeringMode: "all", followUpMode: "all",
  });
});

test("a change reaches sessions already open; a project's own setting still wins", async () => {
  await writeFile(settingsPath, "{}");
  const plain = liveSession("plain", SettingsManager.create(root, agentDir));
  await writeFile(path.join(projectDir, ".pi", "settings.json"), JSON.stringify({ steeringMode: "one-at-a-time" }));
  const project = liveSession("project", SettingsManager.create(projectDir, agentDir, { projectTrusted: true }));
  const broken = liveSession("broken", SettingsManager.inMemory());
  broken.inner.settingsManager.reload = async () => { throw new Error("no"); };
  globalThis.__piSessions ??= new Map();
  for (const session of [broken, plain, project]) globalThis.__piSessions.set(session.sessionId, session);

  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args.join(" "));
  try {
    assert.equal((await put({ autoCompaction: false, steeringMode: "all", followUpMode: "all" })).status, 200);
  } finally {
    console.error = originalError;
    globalThis.__piSessions.clear();
  }
  assert.match(logged.join("\n"), /session broken could not reload/);
  assert.equal(plain.inner.settingsManager.getCompactionEnabled(), false);
  assert.deepEqual(plain.inner.agent, { steeringMode: "all", followUpMode: "all" });
  assert.deepEqual(project.inner.agent, { steeringMode: "one-at-a-time", followUpMode: "all" });
});

test("rejects invalid changes and untrusted requests without writing", async () => {
  await writeFile(settingsPath, "{}");
  for (const body of ["{", [], {}, { autoCompaction: "yes" }, { steeringMode: "some" }, { autoRetry: true, other: 1 }]) {
    assert.equal((await put(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await put({ autoRetry: false }, { host: "localhost", "Content-Type": "text/plain" })).status, 415);
  assert.equal((await put({ autoRetry: false }, { host: "localhost", origin: "https://example.org", "Content-Type": "application/json" })).status, 403);
  assert.deepEqual(await readSettings(), {});

  await writeFile(settingsPath, "{ broken");
  assert.equal((await put({ autoRetry: false })).status, 500);
  assert.equal(await readFile(settingsPath, "utf8"), "{ broken");
});
