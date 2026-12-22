import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { linkDirectory } from "../scripts/test-platform.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";
import { SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { behaviorScope, effectiveBehavior, saveBehavior, SessionBehavior } = await jiti.import("./agent-behavior-settings.ts");
const { PATCH, GET } = await jiti.import("../app/api/agent-behavior/route.ts");
const patch = change => PATCH(new Request("http://localhost/api/agent-behavior", {
  method: "PATCH", headers: { host: "localhost", "content-type": "application/json" },
  body: JSON.stringify(change),
}));

test("Agent behavior inherits per field, isolates chats and preserves SDK settings", async t => {
  const home = await mkdtemp(join(tmpdir(), "pi-behavior-"));
  const agent = join(home, ".pi", "agent");
  const cwd = join(home, "project");
  const previous = { PI_AGENT_HOME: process.env.PI_AGENT_HOME, PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR };
  process.env.PI_AGENT_HOME = home;
  process.env.PI_CODING_AGENT_DIR = agent;
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(home, { recursive: true, force: true });
  });
  await mkdir(agent, { recursive: true });
  await mkdir(join(cwd, ".pi"), { recursive: true });
  const project = await behaviorScope(cwd, false, "p", agent);
  const first = await behaviorScope(cwd, true, "a", agent);
  const second = await behaviorScope(cwd, true, "b", agent);
  assert.notEqual(first, second);
  assert.equal(project, await behaviorScope(cwd, false, "p2", agent));
  assert.notEqual(await behaviorScope(home, false, "h", agent), join(home, ".pi", "settings.json"));
  const sdk = join(agent, "settings.json");
  const global = join(home, ".pi", "settings.json");
  await writeFile(sdk, '{"followUpMode":"all"}');
  await writeFile(global, '{"retry":{"maxRetries":6},"extra":1}');
  await writeFile(project, '{"compaction":{"enabled":false,"reserveTokens":3000},"other":true}');
  assert.equal(effectiveBehavior(project).customBehaviorEnabled, false);
  assert.equal(effectiveBehavior(project).autoCompaction, true);
  assert.equal(effectiveBehavior(first).customBehaviorEnabled, false);
  await assert.rejects(saveBehavior(project, { autoRetry: false }), /Enable custom/);
  assert.equal((await patch({ customBehaviorEnabled: true })).status, 400);
  await saveBehavior(project, { customBehaviorEnabled: true });
  assert.equal(effectiveBehavior(project).autoCompaction, false);
  await saveBehavior(first, { customBehaviorEnabled: true });
  assert.equal((await patch({ autoRetry: false })).status, 200);
  assert.equal((await patch({ steeringMode: "all" })).status, 200);
  assert.equal((await patch({ followUpMode: "bad" })).status, 400);
  assert.equal((await patch({ autoRetry: true, cwd })).status, 400);
  assert.equal((await GET().json()).followUpMode, "all");
  await Promise.all([saveBehavior(project, { autoCompaction: false }), saveBehavior(project, { followUpMode: "one-at-a-time" })]);
  await saveBehavior(first, { autoRetry: true });
  assert.deepEqual(JSON.parse(await readFile(global, "utf8")), { retry: { enabled: false, maxRetries: 6 }, extra: 1, steeringMode: "all" });
  assert.deepEqual(JSON.parse(await readFile(join(cwd, ".pi", "settings.json"), "utf8")), {
    customBehaviorEnabled: true, compaction: { enabled: false, reserveTokens: 3000 }, other: true, followUpMode: "one-at-a-time",
  });
  const manager = SettingsManager.create(cwd, agent);
  const behavior = new SessionBehavior(project, manager);
  await manager.reload();
  assert.equal(manager.getCompactionSettings().enabled, false);
  assert.equal(manager.getRetrySettings().enabled, false);
  assert.equal(manager.getSteeringMode(), "all");
  assert.equal(manager.getFollowUpMode(), "one-at-a-time");
  const open = file => new SessionBehavior(file, SettingsManager.create(home, agent)).current;
  assert.equal(open(first).autoRetry, true);
  assert.equal(open(second).autoRetry, false);
  assert.equal(open(first).autoCompaction, true);
  const { GET: state } = await jiti.import("../app/api/sessions/[id]/state/route.ts");
  const { cacheSessionPath } = await jiti.import("./session-reader.ts");
  const id = "idle-agent-behavior";
  const path = join(agent, "sessions", "test", id + ".jsonl");
  await mkdir(join(agent, "sessions", "test"), { recursive: true });
  await writeFile(path, JSON.stringify({ type: "session", version: 3, id, cwd, timestamp: new Date().toISOString() }) + "\n");
  cacheSessionPath(id, path);
  const idle = await (await state(new Request("http://localhost/"), { params: Promise.resolve({ id }) })).json();
  assert.equal(idle.running, false);
  assert.deepEqual(idle.automation, {
    customBehaviorEnabled: true, autoCompactionEnabled: false, autoRetryEnabled: false, steeringMode: "all", followUpMode: "one-at-a-time",
  });
  const { AgentSessionWrapper } = await jiti.import("./rpc-manager.ts");
  const registry = globalThis.__piSessions;
  const wrappers = [project, project, first].map((file, i) => {
    const settingsManager = SettingsManager.create(cwd, agent);
    const inner = {
      sessionId: String(i), sessionManager: SessionManager.inMemory(cwd), settingsManager,
      agent: { state: {} }, extensionRunner: {}, dispose() {},
    };
    return new AgentSessionWrapper(inner, { behavior: new SessionBehavior(file, settingsManager) });
  });
  globalThis.__piSessions = new Map(wrappers.map(w => [w.sessionId, w]));
  try {
    await wrappers[0].send({ type: "set_steering_mode", mode: "one-at-a-time" });
    assert.equal(wrappers[1].inner.agent.steeringMode, "one-at-a-time");
    assert.equal(wrappers[2].inner.settingsManager.getSteeringMode(), "all");
    await wrappers[0].send({ type: "set_follow_up_mode", mode: "all" });
    assert.equal(wrappers[1].inner.agent.followUpMode, "all");
    await wrappers[0].send({ type: "set_auto_retry", enabled: true });
    assert.equal(wrappers[1].inner.settingsManager.getRetryEnabled(), true);
    assert.equal((await GET().json()).autoRetry, false);
    await wrappers[2].send({ type: "set_auto_compaction", enabled: false });
    assert.equal(open(first).autoCompaction, false);
    assert.equal(open(second).autoCompaction, true);
    await patch({ steeringMode: "one-at-a-time" });
    assert.equal(wrappers[2].inner.agent.steeringMode, "one-at-a-time");
    await patch({ steeringMode: "all" });
    assert.equal(wrappers[1].inner.agent.steeringMode, "one-at-a-time");
    assert.equal(wrappers[2].inner.agent.steeringMode, "all");
    const off = await wrappers[0].send({ type: "set_custom_behavior", enabled: false });
    assert.equal(off.customBehaviorEnabled, false);
    assert.equal(off.autoRetryEnabled, false);
    assert.equal(wrappers[1].inner.agent.steeringMode, "all");
    assert.equal(open(project).autoCompaction, true);
    assert.equal(open(first).autoCompaction, false);
    await wrappers[1].send({ type: "set_custom_behavior", enabled: true });
    assert.equal(wrappers[0].inner.agent.steeringMode, "one-at-a-time");
    assert.equal(open(project).autoCompaction, false);
    await wrappers[2].send({ type: "set_custom_behavior", enabled: false });
    assert.equal(open(first).autoCompaction, true);
    assert.equal(open(project).customBehaviorEnabled, true);
  } finally {
    globalThis.__piSessions = registry;
    for (const wrapper of wrappers) wrapper.destroy();
  }
  await patch({ autoCompaction: true });
  behavior.reload();
  assert.equal(behavior.current.autoCompaction, false);
  assert.equal(await readFile(sdk, "utf8"), '{"followUpMode":"all"}');
  await writeFile(project, "{invalid");
  await assert.rejects(saveBehavior(project, { autoRetry: true }));
  assert.equal(await readFile(project, "utf8"), "{invalid");
  const linked = join(home, "linked");
  await mkdir(linked);
  await linkDirectory(join(home, ".pi"), join(linked, ".pi"));
  await assert.rejects(saveBehavior(join(linked, ".pi", "settings.json"), { autoRetry: true }));
});
