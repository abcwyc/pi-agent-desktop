import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createE2EServerEnv } from "../scripts/e2e-server-env.mjs";

// Real ChatWindow, session hook and Markdown rendering. Only incoming SSE is
// synthetic; no prompts, model calls or user sessions are involved.
const root = fileURLToPath(new URL("../", import.meta.url));
const artifacts = join(root, "test-results/chat-scroll-tail");
await mkdir(artifacts, { recursive: true });
const agent = await mkdtemp(join(artifacts, "agent-"));
const workspace = join(agent, "workspace");
await mkdir(join(agent, "sessions/test"), { recursive: true });
await mkdir(workspace);
const id = "scroll-tail-history";
const timestamp = "2026-12-04T00:00:00.000Z";
const entries = Array.from({ length: 200 }, (_, i) => ({
  type: "message", id: `m${i}`, parentId: i ? `m${i - 1}` : null, timestamp,
  message: { role: i % 2 ? "assistant" : "user", content: i % 2
    ? [{ type: "text", text: `History answer ${i}\n\n` + "History paragraph.\n\n".repeat(12) }]
    : `History question ${i}` },
}));
await writeFile(join(agent, `sessions/test/${id}.jsonl`), [
  { type: "session", version: 3, id, timestamp, cwd: workspace }, ...entries,
].map(row => JSON.stringify(row)).join("\n") + "\n");
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const mode = process.env.E2E_SERVER_MODE || "dev";
const env = createE2EServerEnv(process.env, agent, mode);
for (const key of ["HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_DOWNLOAD_DIR", "APPDATA", "LOCALAPPDATA"]) {
  await mkdir(env[key], { recursive: true });
}
const logs = [];
const server = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), mode, "-H", "127.0.0.1", "-p", String(port)], {
  cwd: root, env, stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", data => logs.push(String(data)));
server.stderr.on("data", data => logs.push(String(data)));
const exited = once(server, "exit");
let browser;
let page;
const results = [];
try {
  let ready = false;
  for (let i = 0; i < 240; i++) {
    try { ready = (await fetch(`${origin}/api/sessions`, { signal: AbortSignal.timeout(3000) })).ok; } catch {}
    if (ready) break;
    if (server.exitCode !== null) throw new Error(logs.join(""));
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(ready, logs.join(""));
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  for (const width of [1280, 390]) {
    page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "no-preference" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("pi-locale", "en");
      const NativeEventSource = window.EventSource;
      window.EventSource = class extends NativeEventSource {
        constructor(url, options) {
          super(url, options);
          if (/\/api\/agent\/[^/]+\/events$/.test(String(url))) {
            // Wait for the real handshake: an idle connected frame arriving
            // after our synthetic start would reset the streaming bubble.
            this.addEventListener("message", event => {
              if (JSON.parse(event.data).type === "connected") {
                window.emitAgentEvent = event => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(event) }));
              }
            });
          }
        }
      };
    });
    await page.goto(`${origin}/?session=${id}`);
    await page.locator('[data-entry-id="m199"] .message-assistant').waitFor();
    await page.waitForFunction(() => window.emitAgentEvent);
    const geometry = () => page.evaluate(() => {
      const scroll = document.querySelector(".chat-scroll-container");
      const composer = document.querySelector(".chat-composer-overlay");
      const last = [...scroll.querySelectorAll(".message-assistant")].at(-1);
      return { gap: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight,
        lastBottom: last.getBoundingClientRect().bottom, composerTop: composer.getBoundingClientRect().top,
        scrollTop: scroll.scrollTop };
    });
    const expectTail = async label => {
      await page.waitForFunction(() => {
        const el = document.querySelector(".chat-scroll-container");
        const last = [...el.querySelectorAll(".message-assistant")].at(-1);
        const composer = document.querySelector(".chat-composer-overlay");
        return el.scrollHeight - el.scrollTop - el.clientHeight <= 8
          && last.getBoundingClientRect().bottom <= composer.getBoundingClientRect().top + 1;
      }, null, { timeout: 5000 });
      const value = await geometry();
      assert.ok(value.lastBottom <= value.composerTop + 1, `${label}: ${JSON.stringify(value)}`);
      results.push({ width, label, ...value });
    };
    await expectTail("loaded history");
    const input = page.locator(".chat-input-textarea");
    const originalComposerTop = (await geometry()).composerTop;
    await input.fill("A draft line.\n".repeat(6));
    await page.waitForFunction(top => document.querySelector(".chat-composer-overlay").getBoundingClientRect().top < top - 20, originalComposerTop);
    await expectTail("composer grows at tail");
    await input.fill("");
    await expectTail("composer shrinks at tail");
    // Establish a live reply, then let the Markdown queue finish after the
    // last event's requestAnimationFrame has already scrolled.
    await page.evaluate(() => {
      window.emitAgentEvent({ type: "agent_start" });
      window.emitAgentEvent({ type: "message_start", message: {
        role: "assistant", content: [{ type: "text", text: "Live reply begins." }],
        provider: "test", model: "test", timestamp: Date.now(),
      } });
    });
    await page.waitForTimeout(200);
    for (let i = 0; i < 4; i++) {
      await page.evaluate(i => window.emitAgentEvent({ type: "message_update", assistantMessageEvent: {
        type: "text_delta", contentIndex: 0,
        delta: `\n\nBatch ${i}\n\n` + "A streamed paragraph with several words to reveal.\n\n".repeat(12),
      } }), i);
      await page.waitForTimeout(25);
    }
    await page.waitForFunction(() => [...document.querySelectorAll('.message-assistant')].at(-1)?.textContent?.includes("Batch 3"));
    await page.waitForTimeout(1800);
    await page.screenshot({ path: join(artifacts, `${width}-stream.png`) });
    await expectTail("delayed Markdown growth");
    // Reading older content detaches follow even while more text arrives.
    await page.locator(".chat-scroll-container").evaluate(el => { el.scrollTop -= 500; });
    await page.waitForTimeout(100);
    const before = await geometry();
    await input.fill("A draft line.\n".repeat(6));
    await page.evaluate(() => window.emitAgentEvent({ type: "message_update", assistantMessageEvent: {
      type: "text_delta", contentIndex: 0, delta: "\n\nMore output.\n\n".repeat(12),
    } }));
    await page.waitForTimeout(1500);
    assert.ok(Math.abs((await geometry()).scrollTop - before.scrollTop) <= 1, "history reading must stay put");
    await page.locator(".chat-scroll-to-bottom").click();
    await expectTail("return to latest");
    await page.setViewportSize({ width, height: 650 });
    await expectTail("viewport shrinks at tail");
    assert.deepEqual(errors, []);
    await page.close();
  }
  await writeFile(join(artifacts, "results.json"), JSON.stringify(results, null, 2));
  console.log("PASS: loaded history, composer/viewport resizing, delayed streaming growth, detached history and return to latest at desktop/phone widths");
} catch (error) {
  console.error(await page?.evaluate(() => ({
    assistantCount: document.querySelectorAll(".message-assistant").length,
    lastReply: [...document.querySelectorAll(".message-assistant")].at(-1)?.textContent,
    scrollGap: (() => { const el = document.querySelector(".chat-scroll-container"); return el && el.scrollHeight - el.scrollTop - el.clientHeight; })(),
  })).catch(() => null));
  await page?.screenshot({ path: join(artifacts, "failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await exited;
  await writeFile(join(artifacts, "server.log"), logs.join(""));
  await rm(agent, { recursive: true, force: true });
}
