import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

test("WeChat requires a project, creates a named session and transfers /new within that project", async t => {
  const home = mkdtempSync(join(tmpdir(), "pi-wechat-"));
  const agent = join(home, ".pi", "agent");
  const env = { PI_CODING_AGENT_DIR: agent, PI_AGENT_HOME: home, HOME: home, USERPROFILE: home };
  const previous = { ...process.env };
  Object.assign(process.env, env);
  t.after(async () => {
    for (const session of globalThis.__piSessions?.values() ?? []) await session.shutdown();
    for (const key of Object.keys(env)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    rmSync(home, { recursive: true, force: true });
  });

  // Exercise the SDK package loader and actual session policy without contacting WeChat.
  assert.equal(homedir(), home, "credential tests must use the isolated OS home");
  const storage = join(home, ".wechatbot");
  mkdirSync(storage);
  const credentials = join(storage, "credentials.json");
  const other = join(storage, "cursor.json");
  writeFileSync(other, "cursor");
  const pkg = join(agent, "npm", "node_modules", "@wechatbot", "pi-agent");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(agent, "settings.json"), JSON.stringify({ packages: ["npm:@wechatbot/pi-agent"] }));
  writeFileSync(join(pkg, "package.json"), JSON.stringify({
    name: "@wechatbot/pi-agent", version: "0.3.0", pi: { extensions: ["./index.ts"] },
  }));
  writeFileSync(join(pkg, "index.ts"), `export default function(pi) {
    let connected = false;
    pi.on("session_before_switch", () => globalThis.cancelWechatTest ? { cancel: true } : undefined);
    pi.on("session_start", (_, ctx) => {
      if (!globalThis.autoWechatTest) return;
      connected = true;
      ctx.ui.setStatus("wechat", "✓ WeChat: restored");
    });
    pi.registerCommand("wechat-new", { handler: async (_, ctx) => { await ctx.newSession(); } });
    pi.registerCommand("wechat", { handler: async (_, ctx) => {
      if (connected && await ctx.ui.select("WeChat is connected", ["Disconnect"]) !== "Disconnect") {
        throw new Error("Duplicate login");
      }
      connected = !connected;
      if (connected) ctx.ui.setStatus("wechat", "⏳ Connecting…");
      ctx.ui.setStatus("wechat", connected ? "✓ WeChat: test" : undefined);
    } });
  }`);
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
  const { GET, POST } = await jiti.import("./route.ts");
  t.after(() => {
    delete globalThis.cancelWechatTest;
    delete globalThis.autoWechatTest;
  });
  const { allowFileRoot } = await jiti.import("../../../../lib/file-access.ts");
  const project = join(home, "project");
  const chat = join(agent, "chats", "chat-1");
  mkdirSync(project);
  mkdirSync(chat, { recursive: true });
  allowFileRoot(project);
  allowFileRoot(chat);
  const send = (action, sessionId, projectRoot) => POST(new Request("http://localhost/api/connections/wechat", {
    method: "POST", headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ action, sessionId, projectRoot }),
  }));
  assert.equal((await send("disconnect")).status, 400);
  assert.equal((await send("connect")).status, 400);
  assert.equal((await send("connect", "old-session", project)).status, 400);
  assert.equal((await send("connect", undefined, chat)).status, 403);
  assert.equal((await send("connect", undefined, home)).status, 403);
  const response = await send("connect", undefined, project);
  assert.equal(response.status, 200);
  const { sessionId } = await response.json();
  writeFileSync(credentials, "first login");
  assert.equal((await send("disconnect", "stale")).status, 409);
  assert.equal(readFileSync(credentials, "utf8"), "first login");
  assert.equal((await send("connect", undefined, project)).status, 409);
  assert.equal((await send("disconnect", sessionId)).status, 200);
  assert.equal(existsSync(credentials), false);
  assert.equal(readFileSync(other, "utf8"), "cursor");
  const next = await (await send("connect", undefined, project)).json();
  assert.ok(next.sessionId);
  assert.notEqual(next.sessionId, sessionId);

  const current = async () => {
    const active = await (await GET(new Request("http://localhost/api/connections/wechat", {
      headers: { host: "localhost" },
    }))).json();
    assert.equal(active.length, 1);
    assert.equal(active[0].phase, "connected");
    const session = globalThis.__piSessions.get(active[0].sessionId);
    assert.equal(session.cwd, project);
    assert.equal(session.isChat(), false);
    assert.match(session.inner.sessionManager.getSessionName(), /^【微信】/);
    return session;
  };
  const old = await current();
  writeFileSync(credentials, "second login");
  // The SDK flushes an empty session only on its first message.
  old.inner.sessionManager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
  // This is the command the plugin dispatches for a /new received over WeChat.
  await old.inner.sendUserMessage("/wechat-new", { expandPromptTemplates: true });
  assert.equal(readFileSync(credentials, "utf8"), "second login");
  const replacement = await current();
  assert.equal(old.wechatConnection(), null);
  assert.equal(old.isAlive(), true);
  const { SessionManager } = await import("@earendil-works/pi-coding-agent");
  assert.match(SessionManager.open(old.sessionFile).getSessionName(), /^【微信】/);
  assert.equal(replacement.isChatWorkspace(), false);
  assert.equal(replacement.cwd, old.cwd);
  assert.notEqual(replacement.sessionId, next.sessionId);
  await replacement.inner.prompt("/new", { source: "rpc" });
  assert.equal(readFileSync(credentials, "utf8"), "second login");
  assert.equal(replacement.wechatConnection(), null);
  const source = await current();
  assert.notEqual(source.sessionId, replacement.sessionId);
  globalThis.cancelWechatTest = true;
  await source.inner.sendUserMessage("/wechat-new", { expandPromptTemplates: true });
  assert.equal((await current()).sessionId, source.sessionId);
  globalThis.cancelWechatTest = false;
  globalThis.autoWechatTest = true;
  await source.inner.sendUserMessage("/wechat-new", { expandPromptTemplates: true });
  const restored = await current();
  assert.notEqual(restored.sessionId, source.sessionId);
  assert.equal(restored.cwd, project);
  assert.equal(source.wechatConnection(), null);
  assert.equal(readFileSync(credentials, "utf8"), "second login");
  globalThis.autoWechatTest = false;
  const { restoreConnections } = await jiti.import("../../../../lib/connection-restore.ts");
  await restored.shutdown();
  // Cold starts have neither transient grants nor a stale pre-login catalogue.
  globalThis.__piAdditionalAllowedRoots.clear();
  globalThis.__piAllowedRootsCache = undefined;
  globalThis.__piSessionListCache = undefined;
  globalThis.__piSessionPathCache = undefined;
  await Promise.all([restoreConnections(), restoreConnections()]);
  assert.equal((await current()).sessionId, restored.sessionId);
  assert.equal((await send("disconnect", restored.sessionId)).status, 200);
  assert.equal(existsSync(credentials), false);
  await restoreConnections();
  assert.equal(globalThis.__piSessions.get(restored.sessionId).wechatConnection(), null);

  globalThis.autoWechatTest = false;
  const missing = await (await send("connect", undefined, project)).json();
  assert.equal((await send("disconnect", missing.sessionId)).status, 200);
  const blocked = await (await send("connect", undefined, project)).json();
  mkdirSync(credentials);
  const failure = await send("disconnect", blocked.sessionId);
  assert.equal(failure.status, 500);
  assert.equal((await failure.json()).error, "credentials_not_removed");
  assert.equal(existsSync(credentials), true);
  assert.equal(globalThis.__piSessions.get(blocked.sessionId).wechatMoving, false);
});
