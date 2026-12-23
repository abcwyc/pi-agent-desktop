// Adapted from @Nuctori's script-style CI/E2E fixtures in PR #617 (issue #599).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { checkFilePanel, filePanelFixture, filePanelStylesheet } from "./file-panel.mjs";
import { checkExtensionDialogs, extensionSource } from "./extension-dialog.mjs";
import { checkChatAppearance } from "./chat-appearance.mjs";
import { checkSidebarBreakpoint } from "./sidebar-breakpoint.mjs";
import { checkMcpManager } from "./mcp-manager.mjs";
import { checkMissingWorkspace, MISSING_WORKSPACE, missingWorkspaceReply } from "./missing-workspace.mjs";
import { checkCodeBackground } from "./code-background.mjs";
import { checkSendReply } from "./send-reply.mjs";
import { checkThemes } from "./themes.mjs";
import { checkKeyboardMenus } from "./keyboard-menus.mjs";
import { checkLoginPage } from "./login-page.mjs";
import { createE2EServerEnv } from "../scripts/e2e-server-env.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const mode = process.env.E2E_SERVER_MODE || "dev";
assert.ok(mode === "dev" || mode === "start", "E2E_SERVER_MODE must be dev or start");
assert.ok(mode !== "dev" || !existsSync(join(root, ".next/dev/lock")), "Use a checkout without an active dev server");
const artifacts = join(root, "test-results/e2e");
mkdirSync(artifacts, { recursive: true });
const agentDir = mkdtempSync(join(tmpdir(), "pi-web-e2e-"));
const project = join(agentDir, "project");
const sessionDir = join(agentDir, "sessions", "e2e");
mkdirSync(project);
const previewFile = join(project, "preview.html");
writeFileSync(previewFile, filePanelFixture);
writeFileSync(join(project, "preview.css"), filePanelStylesheet);
mkdirSync(sessionDir, { recursive: true });
const timestamp = "2026-08-23T00:00:00.000Z";
const LONG = "e2e-long-session";
const BRANCH = "e2e-branch-session";
const RICH = "e2e-rich-session";
const COMPACTED = "e2e-compacted-session";
const APPEND = "e2e-external-append-session";
const CODE_BACKGROUND = "e2e-code-background";
const text = (i) => `E2E message ${String(i).padStart(4, "0")}`;
const ids = (start, end) => Array.from({ length: end - start }, (_, i) => `e${start + i}`);

function message(id, parentId, role, content) {
  return { type: "message", id, parentId, timestamp, message: { role, content } };
}

const missingProject = join(agentDir, "missing-project");
mkdirSync(missingProject);

function writeSession(id, entries, cwd = project) {
  const header = { type: "session", version: 3, id, timestamp, cwd };
  writeFileSync(join(sessionDir, `2026-08-23T00-00-00-000Z_${id}.jsonl`),
    [header, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
}

let server;
let serverExited;
let browser;
let page;
let context;
let serverError;
const serverLog = createWriteStream(join(artifacts, "server.log"));
const interrupt = () => {
  process.exitCode = 1;
  server?.kill("SIGTERM");
  void browser?.close().catch(() => {});
};
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);

try {
  const serverEnv = createE2EServerEnv(process.env, agentDir, mode);
  for (const key of ["HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_DOWNLOAD_DIR", "APPDATA", "LOCALAPPDATA"]) {
    mkdirSync(serverEnv[key], { recursive: true });
  }

  // Seed before startup so the first catalogue scan sees every fixture.
  mkdirSync(join(agentDir, "extensions"));
  writeFileSync(join(agentDir, "extensions", "e2e-dialog.js"), extensionSource);
  const longEntries = Array.from({ length: 5000 }, (_, i) =>
    message(`e${i}`, i ? `e${i - 1}` : null, i % 2 ? "assistant" : "user", text(i)));
  longEntries.splice(1, 0, message("alternate", "e0", "user", "E2E alternate history branch"));
  writeSession(LONG, longEntries);
  writeSession(BRANCH, [
    message("root", null, "user", "Branch root"),
    message("old", "root", "assistant", "Inactive branch answer"),
    message("new", "root", "assistant", "Active branch answer"),
  ]);
  const toolResult = message("result", "call", "toolResult", [{ type: "text", text: "E2E tool output" }]);
  Object.assign(toolResult.message, { toolCallId: "t1", toolName: "bash", isError: false });
  const richEntries = [
    message("user", null, "user", "Render **E2E markdown**"),
    message("call", "user", "assistant", [
      { type: "thinking", thinking: "" },
      { type: "thinking", thinking: "E2E intermediate reasoning\nIntermediate thinking details." },
      { type: "text", text: "E2E process paragraph.\n\n".repeat(20) },
      { type: "toolCall", id: "t1", name: "bash", arguments: { command: "echo E2E tool output" } },
    ]),
    toolResult,
    message("answer", "result", "assistant", [
      { type: "thinking", thinking: "" },
      { type: "thinking", thinking: "E2E follow-up reasoning\nFollow-up thinking details." },
      { type: "text", text: "E2E process note" },
      { type: "thinking", thinking: "E2E final reasoning\nFinal thinking details." },
      { type: "text", text:
        "E2E final answer\n```js\nconsole.log('E2E code');\n```\n\n"
        + "E2E answer paragraph.\n\n".repeat(20)
        + "## E2E reading position\n\n"
        + "E2E answer paragraph.\n\n".repeat(20),
      },
    ]),
  ];
  Object.assign(richEntries.at(-1).message, { provider: "test", model: "E2E Model" });
  writeSession(RICH, richEntries);
  writeSession(CODE_BACKGROUND, [
    message("user", null, "user", "E2E code background"),
    message("answer", "user", "assistant", [{ type: "text", text:
      "```js\nconst values = [\n  123,\n\n  456,\n];\nconsole.log(values);\n```\n\n```mermaid\ngraph TD\n A --> B\n```",
    }]),
  ]);
  // The default page is 50 *visible* messages (user / assistant / compaction).
  // toolResults ride along free after #810, so 48 tool-call assistants + the
  // final answer + the divider fill that window; the user prompt is the 51st
  // visible entry and must stay outside the first page.
  const compactedEntries = [
    message("user", null, "user", "E2E prompt outside the compacted page"),
    { type: "compaction", id: "compact", parentId: "user", timestamp, summary: "E2E compaction anchor", firstKeptEntryId: "user", tokensBefore: 100 },
  ];
  for (let i = 0; i < 48; i++) {
    compactedEntries.push(message(`call${i}`, compactedEntries.at(-1).id, "assistant", [
      { type: "toolCall", id: `t${i}`, name: "bash", arguments: { command: `echo step${i}` } },
    ]));
    const result = message(`result${i}`, `call${i}`, "toolResult", [{ type: "text", text: `step${i}` }]);
    Object.assign(result.message, { toolCallId: `t${i}`, toolName: "bash", isError: false });
    compactedEntries.push(result);
  }
  compactedEntries.push(message("answer", "result47", "assistant", [{ type: "text", text:
    "E2E compacted answer paragraph.\n\n".repeat(20)
    + "## E2E compacted heading\n\n"
    + "E2E compacted answer paragraph.\n\n".repeat(20),
  }]));
  writeSession(COMPACTED, compactedEntries);
  writeSession(APPEND, [
    message("root", null, "user", "E2E wrapper root"),
    message("reply", "root", "assistant", "E2E wrapper reply"),
  ]);
  writeSession(MISSING_WORKSPACE, [
    message("root", null, "user", "E2E missing workspace prompt"),
    message("reply", "root", "assistant", missingWorkspaceReply),
  ], missingProject);

  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  const base = `http://127.0.0.1:${port}`;
  // E2E_SERVER_DIR runs a staged desktop server (src-tauri/resources/server, as
  // `npm run desktop:prepare` leaves it) instead of `next`: the payload that ships.
  const stagedServer = process.env.E2E_SERVER_DIR;
  server = stagedServer
    ? spawn(process.execPath, ["desktop-server.cjs"], {
      cwd: stagedServer,
      env: { ...serverEnv, HOSTNAME: "127.0.0.1", PORT: String(port), NODE_ENV: "production", PI_WEB_PARENT_PID: String(process.pid) },
      stdio: ["ignore", "pipe", "pipe"],
    })
    : spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), mode, "-H", "127.0.0.1", "-p", String(port)], {
    cwd: root,
    env: serverEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.once("error", (error) => { serverError = error; });
  serverExited = once(server, "exit");
  server.stdout.pipe(serverLog, { end: false });
  server.stderr.pipe(serverLog, { end: false });

  async function api(path, status = 200) {
    const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, status, path);
    return response.json();
  }

  async function post(path, body) {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    assert.ok(response.ok, `POST ${path} -> ${response.status}`);
    return response.json();
  }

  const deadline = Date.now() + 120_000;
  while (true) {
    if (serverError) throw serverError;
    assert.equal(server.exitCode, null, "Server exited before readiness; see server.log");
    const response = await fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (response?.ok) {
      const { sessions } = await response.json();
      assert.deepEqual(sessions.map((session) => session.id).sort(), [LONG, BRANCH, RICH, COMPACTED, APPEND, MISSING_WORKSPACE, CODE_BACKGROUND].sort());
      break;
    }
    assert.ok(Date.now() < deadline, "Server readiness timed out; see server.log");
    await delay(250);
  }

  assert.deepEqual(await api("/api/home"), { home: serverEnv.HOME }, "The app must use the isolated test home");

  const detail = await api(`/api/sessions/${LONG}?deferThinking=1&deferMedia=1`);
  assert.deepEqual(detail.context.entryIds, ids(4950, 5000));
  assert.equal(detail.context.messages.length, 50);
  assert.equal(detail.context.hasMore, true);
  assert.ok(JSON.stringify(detail).length < 100_000, "Detail transferred unbounded history");
  const tail = await api(`/api/sessions/${LONG}/context?tail=50`);
  assert.deepEqual(tail.context.entryIds, ids(4950, 5000));
  assert.equal(tail.context.messages.length, 50);
  const selectedBranch = await api(`/api/sessions/${BRANCH}/context?leafId=old`);
  assert.deepEqual(selectedBranch.context.entryIds, ["root", "old"]);
  const rootPage = await api(`/api/sessions/${BRANCH}/context?before=old&tail=1`);
  assert.deepEqual(rootPage.context.entryIds, ["root"]);
  assert.equal(rootPage.context.hasMore, false);
  const beforeRoot = await api(`/api/sessions/${BRANCH}/context?before=root`);
  assert.deepEqual(beforeRoot.context.entryIds, []);
  assert.equal(beforeRoot.context.hasMore, false);
  await api("/api/sessions/e2e-does-not-exist", 404);
  await api("/api/files/..%2F..%2Fetc%2Fpasswd?type=read", 403);
  const compacted = await api(`/api/sessions/${COMPACTED}`);
  assert.equal(compacted.context.entryIds[0], "compact");
  assert.equal(compacted.context.messages.some((entry) => entry.role === "user"), false);
  console.log("PASS: bounded history, branch context, pagination root, and API errors");

  // #632 regression: a live wrapper shadows the session file. Ordinary reads
  // keep that snapshot (two processes writing one JSONL is unsupported). A
  // mount/refresh GET (?force=1) must see the external append and stay stable.
  {
    const file = join(sessionDir, `2026-08-23T00-00-00-000Z_${APPEND}.jsonl`);
    await post(`/api/agent/${APPEND}`, { type: "get_state" });
    const beforeAppend = await api(`/api/sessions/${APPEND}`);
    assert.deepEqual(beforeAppend.context.entryIds, ["root", "reply"], "the wrapper must serve its own snapshot first");
    appendFileSync(file, `${JSON.stringify(message("external", "reply", "assistant", "E2E external append"))}\n`);
    const ordinaryRead = await api(`/api/sessions/${APPEND}`);
    assert.deepEqual(ordinaryRead.context.entryIds, ["root", "reply"], "post-turn reads must not probe disk");
    assert.equal(ordinaryRead.wrapperRebuilt, undefined);
    const afterForce = await api(`/api/sessions/${APPEND}?force=1`);
    assert.deepEqual(afterForce.context.entryIds, ["root", "reply", "external"], "a mount/refresh read must see the external append");
    assert.equal(afterForce.wrapperRebuilt, true);
    const again = await api(`/api/sessions/${APPEND}`);
    assert.deepEqual(again.context.entryIds, ["root", "reply", "external"], "repeated reads must stay stable");
    const appended = await api(`/api/sessions/${APPEND}/context?tail=1`);
    assert.deepEqual(appended.context.entryIds, ["external"], "the appended entry must be readable on its own");
    console.log("PASS: external session-file appends are visible on force/mount reads");
  }

  browser = await chromium.launch();
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    context = await browser.newContext({ viewport, locale: "en-US" });
    await context.tracing.start({ screenshots: true, snapshots: true });
    page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const errors = [];
    const olderResponses = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (event) => {
      if (event.type() !== "error") return;
      const message = event.text();
      // Both by design: the static HTML preview's sandbox blocks the fixture's
      // inline script, and the opt-in scripted (srcDoc) preview cannot resolve
      // the fixture's relative stylesheet.
      if (/^Blocked script execution in '[^']*\/preview\.html\?type=serve[&']/.test(message)) return;
      if (message.startsWith("Failed to load resource") && event.location().url === `${base}/preview.css`) return;
      errors.push(message);
    });
    page.on("response", (response) => {
      if (response.url().startsWith(base) && response.status() >= 500) errors.push(`${response.status()} ${response.url()}`);
      const url = new URL(response.url());
      if (url.pathname === `/api/sessions/${LONG}/context` && url.searchParams.has("before")) olderResponses.push(response);
    });
    const stateReady = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/sessions/${LONG}/state`);
    await page.goto(`${base}/?session=${LONG}`, { waitUntil: "domcontentloaded" });
    assert.equal((await stateReady).status(), 200);
    await page.getByText(text(4999), { exact: true }).waitFor();
    const latestUser = await page.getByText(text(4998), { exact: true }).elementHandle();
    assert.ok(latestUser, "Latest user message must be mounted before pagination");
    const sentinel = page.getByText("Scroll up to load earlier messages", { exact: true });
    await sentinel.waitFor({ state: "attached" });
    assert.equal(await page.getByText(text(4949), { exact: true }).count(), 0);

    // Exercise the real IntersectionObserver and prepend path, twice.
    for (let turn = 0; turn < 2; turn++) {
      const responsePromise = page.waitForResponse((response) =>
        new URL(response.url()).pathname === `/api/sessions/${LONG}/context`);
      await sentinel.evaluate((element) => element.scrollIntoView({ block: "start", behavior: "instant" }));
      const response = await responsePromise;
      const older = (await response.json()).context;
      const firstMessage = older.messages.find((message) => message.role === "user")?.content;
      assert.equal(typeof firstMessage, "string", "Older page must contain user messages");
      await page.getByText(firstMessage, { exact: true }).waitFor({ state: "attached" });
      await page.getByText(text(4999), { exact: true }).evaluate((element) => element.scrollIntoView({ block: "end", behavior: "instant" }));
    }
    assert.deepEqual(await latestUser.evaluate((element) => ({
      connected: element.isConnected,
      text: element.textContent,
    })), { connected: true, text: text(4998) }, "Prepending history must preserve existing message nodes");
    await latestUser.dispose();
    assert.ok(olderResponses.length >= 2, "Scrolling must fetch consecutive older pages");
    let oldest = Number(new URL(olderResponses[0].url()).searchParams.get("before")?.slice(1));
    assert.ok(Number.isInteger(oldest), "Older page must include a numeric before cursor");
    for (const response of olderResponses) {
      assert.equal(response.status(), 200);
      assert.equal(new URL(response.url()).searchParams.get("before"), `e${oldest}`);
      const older = (await response.json()).context;
      assert.deepEqual(older.entryIds, ids(oldest - 50, oldest));
      assert.equal(older.messages.length, 50);
      oldest -= 50;
      assert.equal(older.oldestEntryId, `e${oldest}`);
      assert.equal(older.hasMore, true);
    }
    const rendered = await page.getByText(/^E2E message \d{4}$/).allTextContents();
    // The sidebar also displays the first message as the session title.
    assert.deepEqual(rendered.filter((value) => value !== text(0)),
      Array.from({ length: 5000 - oldest }, (_, i) => text(oldest + i)), "Missing, reordered, or duplicate chat messages");
    if (viewport.width > 600) {
      const navigator = page.getByRole("slider", { name: "Conversation navigation", exact: true });
      // The 240px sidebar leaves room for navigation at 1280px. Exercise the
      // narrower column explicitly before checking workspace and keyboard jumps.
      await navigator.waitFor();
      await page.setViewportSize({ width: 1200, height: viewport.height });
      assert.ok(await page.locator(".chat-scroll-container").evaluate(element => element.clientWidth) < 1024);
      await navigator.waitFor({ state: "detached" });
      await page.setViewportSize({ width: 2240, height: viewport.height });
      await navigator.waitFor();
      await page.locator('.app-topbar button[aria-label="Show workspace"]').click();
      await navigator.waitFor({ state: "detached" });
      assert.ok(await page.locator(".chat-scroll-container").evaluate((element) => element.clientWidth) > 1024,
        "An open workspace must hide navigation even when the chat column is still wide");
      await page.locator('.app-topbar button[aria-label="Hide workspace"]').click();
      await navigator.waitFor();
      await navigator.focus();
      const { before, maximum } = await navigator.evaluate((element) => ({
        before: Number(element.getAttribute("aria-valuenow")),
        maximum: Number(element.getAttribute("aria-valuemax")),
      }));
      const direction = before > 1 ? "ArrowUp" : "ArrowDown";
      const distanceFromEnd = maximum - before + (direction === "ArrowUp" ? 1 : -1);
      await page.keyboard.press(direction);
      // The preview card is a button since #130 (click jumps to the turn).
      const preview = page.locator(".conversation-navigator-preview");
      await preview.waitFor();
      // A pending history page can prepend turns while the smooth jump runs.
      // Absolute indexes then change, and scroll events report intermediate
      // turns. Check the destination relative to the unchanged history tail.
      const questionIndex = 5000 - (distanceFromEnd + 1) * 2;
      // The card also carries a usage hint line, so compare the question and answer only.
      const previewText = await preview.evaluate((card) => [
        card.querySelector(".conversation-navigator-question")?.innerText,
        card.querySelector(".conversation-navigator-answer")?.innerText,
      ].join("\n"));
      assert.equal(previewText, `${text(questionIndex)}\n${text(questionIndex + 1)}`);
      await navigator.evaluate(async (track, distance) => {
        const scrollport = document.querySelector(".chat-scroll-container");
        let previousTop = scrollport.scrollTop;
        let stableSince = performance.now();
        const deadline = performance.now() + 10_000;
        while (performance.now() < deadline) {
          await new Promise(requestAnimationFrame);
          const atDestination = Number(track.getAttribute("aria-valuemax"))
            - Number(track.getAttribute("aria-valuenow")) === distance;
          if (!atDestination || scrollport.scrollTop !== previousTop) stableSince = performance.now();
          previousTop = scrollport.scrollTop;
          if (performance.now() - stableSince >= 100) return;
        }
        throw new Error("Conversation navigation did not settle on the requested turn");
      }, distanceFromEnd);
      const after = await navigator.evaluate((element) => ({
        value: Number(element.getAttribute("aria-valuenow")),
        maximum: Number(element.getAttribute("aria-valuemax")),
      }));
      assert.equal(after.maximum - after.value, distanceFromEnd);
      assert.ok(after.value >= 1 && after.value <= after.maximum);
      await page.locator("textarea").last().focus();
      await preview.waitFor({ state: "hidden" });
      await page.setViewportSize(viewport);
      await navigator.waitFor();
    } else {
      assert.equal(await page.getByRole("slider", { name: "Conversation navigation", exact: true }).count(), 0,
        "Mobile layouts must leave the transcript free of conversation navigation");
    }
    await page.screenshot({ path: join(artifacts, `history-${viewport.width}.png`) });

    await page.goto(`${base}/?session=${BRANCH}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Active branch answer", { exact: true }).waitFor();
    assert.equal(await page.getByText("Inactive branch answer", { exact: true }).count(), 0);
    const thinkingRequests = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/thinking")) thinkingRequests.push(request.url());
    });
    // Every viewport starts from the default: thinking hidden in tool steps.
    await page.evaluate(() => localStorage.removeItem("pi-web:process-thinking"));
    await page.goto(`${base}/?session=${RICH}`, { waitUntil: "domcontentloaded" });
    await page.locator("strong").filter({ hasText: "E2E markdown" }).waitFor();
    await page.locator("pre").filter({ hasText: "console.log('E2E code');" }).waitFor();
    await page.getByText("E2E final answer", { exact: true }).waitFor();
    const processDetails = page.getByRole("button", { name: /^Process details/ });
    const thinking = page.getByRole("button", { name: /^Thinking/ });
    assert.equal(await processDetails.count(), 1);
    assert.equal(await thinking.count(), 0, "All thinking stays inside process details");
    const finalMessage = page.locator("[data-entry-id='answer']");
    assert.equal(await finalMessage.getByRole("button", { name: /^Thinking/ }).count(), 0);
    assert.equal(await finalMessage.getByText("test/E2E Model", { exact: true }).count(), 1);
    assert.equal(thinkingRequests.length, 0);
    await processDetails.click();
    // The step that calls bash hides its thinking until asked; the answer's two stay.
    assert.equal(await thinking.count(), 2, "A tool step's thinking is hidden by default");
    assert.equal(await page.getByText("E2E intermediate reasoning", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Show thinking", exact: true }).click();
    assert.equal(await thinking.count(), 3);
    assert.equal(await thinking.last().innerText(), "E2E final reasoning");
    assert.equal(thinkingRequests.length, 0);
    for (const [index, text] of ["Intermediate thinking details.", "Follow-up thinking details.", "Final thinking details."].entries()) {
      await thinking.nth(index).click();
      await page.getByText(text, { exact: false }).waitFor();
    }
    assert.equal(thinkingRequests.length, 3);
    // The whole Process details block (its header row now also holds the thinking switch).
    const processText = await page.locator(".process-details").filter({ has: processDetails }).innerText();
    assert.ok(processText.indexOf("E2E intermediate reasoning") < processText.indexOf("echo E2E tool output"));
    assert.ok(processText.indexOf("echo E2E tool output") < processText.indexOf("E2E follow-up reasoning"));
    assert.ok(processText.indexOf("E2E follow-up reasoning") < processText.indexOf("E2E process note"));
    assert.ok(processText.indexOf("E2E process note") < processText.indexOf("E2E final reasoning"));
    assert.equal(processText.split("E2E final reasoning").length - 1, 1);
    assert.ok(!(await finalMessage.last().innerText()).includes("E2E final reasoning"));
    await page.getByText("echo E2E tool output", { exact: true }).waitFor();
    await page.getByRole("button", { name: /bash.*echo E2E tool output/ }).click();
    await page.getByText("E2E tool output", { exact: true }).waitFor();
    await page.goto(`${base}/?session=${COMPACTED}`, { waitUntil: "domcontentloaded" });
    const heading = page.getByRole("heading", { name: "E2E compacted heading", exact: true });
    await heading.waitFor({ state: "attached" });
    if (viewport.width > 600) {
      assert.equal(await page.getByRole("slider", { name: "Conversation navigation", exact: true }).count(), 0,
        "A compacted page with no loaded user turns must not show an empty conversation navigator");

      const selectSession = async (title, entryId) => {
        await page.locator(`[title="${title}"]`).click();
        await page.locator(`[data-entry-id="${entryId}"]:not([data-message-role])`).waitFor({ state: "visible" });
      };
      const readingOffset = (target) => target.evaluate((element) => (
        element.getBoundingClientRect().top - element.closest(".chat-scroll-container").getBoundingClientRect().top
      ));
      const positionForReading = async (target) => {
        await target.evaluate((element) => {
          const scroll = element.closest(".chat-scroll-container");
          scroll.scrollTop += element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 120;
        });
        return readingOffset(target);
      };
      await selectSession(text(0), "e4999");
      // A prepended page keeps the reader anchored, which scrolls the sentinel
      // back out of view; reaching e4850 takes one scroll per page. Whether a
      // second page also chains in on its own is timing-dependent, so loop.
      const pagedMessage = page.locator("[data-entry-id='e4850']");
      for (let turn = 0; turn < 4 && await pagedMessage.count() === 0; turn++) {
        const olderPage = page.waitForResponse((response) => response.url().includes(`/api/sessions/${LONG}/context?`));
        await page.getByText("Scroll up to load earlier messages", { exact: true }).evaluate((element) => element.scrollIntoView({ block: "start", behavior: "instant" }));
        await olderPage;
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      }
      await pagedMessage.waitFor({ state: "attached" });
      const olderMessage = page.locator("[data-entry-id='e4920']");
      await olderMessage.waitFor({ state: "visible" });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const olderOffset = await positionForReading(olderMessage);
      await selectSession("Render **E2E markdown**", "user");
      const process = page.getByRole("button", { name: /process details/i });
      await process.click();
      const answerHeading = page.getByRole("heading", { name: "E2E reading position", exact: true });
      // Expanding the process details grows the transcript over a few frames; a
      // reading position taken before it settles is a transient one, which the
      // tail-follow may or may not have overridden yet.
      for (let attempt = 0; attempt < 100 && await process.getAttribute("aria-expanded") !== "true"; attempt++) await page.waitForTimeout(20);
      assert.equal(await process.getAttribute("aria-expanded"), "true");
      await page.evaluate(() => new Promise((resolve) => {
        const scroll = document.querySelector(".chat-scroll-container");
        let last = -1;
        let stable = 0;
        const check = () => {
          const height = scroll?.scrollHeight ?? 0;
          stable = height === last ? stable + 1 : 0;
          last = height;
          if (stable >= 2) resolve(undefined); else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }));
      const answerOffset = await positionForReading(answerHeading);
      await selectSession(text(0), "e4920");
      await page.waitForFunction(({ entryId, expected }) => {
        const element = document.querySelector(`[data-entry-id="${entryId}"]:not([data-message-role])`);
        const scroll = element?.closest(".chat-scroll-container");
        if (!element || !scroll) return false;
        return Math.abs(element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - expected) < 5;
      }, { entryId: "e4920", expected: olderOffset }, { timeout: 10000 }).catch(async (error) => {
        const details = await page.evaluate(() => {
          const element = document.querySelector('[data-entry-id="e4920"]:not([data-message-role])');
          const scroll = element?.closest(".chat-scroll-container");
          return {
            present: Boolean(element),
            scrollTop: scroll?.scrollTop,
            scrollHeight: scroll?.scrollHeight,
            clientHeight: scroll?.clientHeight,
            actualOffset: element && scroll ? element.getBoundingClientRect().top - scroll.getBoundingClientRect().top : null,
            visibleEntryIds: Array.from(document.querySelectorAll("[data-entry-id]:not([data-message-role])")).slice(0, 3).map((node) => node.getAttribute("data-entry-id")),
          };
        });
        throw new Error(`Older-history scroll restore expected ${olderOffset}: ${JSON.stringify(details)}`, { cause: error });
      });
      const restoredOlderOffset = await readingOffset(olderMessage);
      assert.ok(Math.abs(restoredOlderOffset - olderOffset) < 5, "Returning to older history must restore its reading offset");
      await selectSession("Render **E2E markdown**", "user");
      assert.equal(await process.getAttribute("aria-expanded"), "false");
      await page.waitForFunction((expected) => {
        const element = Array.from(document.querySelectorAll("h2")).find((heading) => heading.textContent === "E2E reading position");
        const scroll = element?.closest(".chat-scroll-container");
        if (!element || !scroll) return false;
        return Math.abs(element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - expected) < 5;
      }, answerOffset);
      assert.ok(Math.abs(await readingOffset(answerHeading) - answerOffset) < 5, "Collapsing process details on remount must not displace the answer");

      // Hold pagination until a different branch has loaded, exercising effect cancellation.
      let releaseHistory;
      const historyGate = new Promise((resolve) => { releaseHistory = resolve; });
      const contextRoute = `**/api/sessions/${LONG}/context?*`;
      await page.route(contextRoute, async (route) => {
        if (new URL(route.request().url()).searchParams.has("before")) await historyGate;
        await route.continue().catch(() => {});
      });
      // Context loading is real; avoid starting an agent just to persist the test branch.
      const agentRoute = `**/api/agent/${LONG}`;
      await page.route(agentRoute, (route) => route.fulfill({ json: {} }));
      try {
        const pendingHistory = page.waitForRequest((request) => request.url().includes(`/api/sessions/${LONG}/context?`) && new URL(request.url()).searchParams.has("before"));
        await page.locator(`[title="${text(0)}"]`).click();
        await pendingHistory;
        await page.locator(".app-topbar-more-trigger").click();
        await page.getByRole("menuitem", { name: /^Branches/ }).click();
        await page.getByText("E2E alternate history branch", { exact: true }).click();
        await page.locator("[data-entry-id='alternate']:not([data-message-role])").waitFor({ state: "visible" });
        await page.screenshot({ path: join(artifacts, "scroll-restore-branch.png") });
      } finally {
        releaseHistory();
        await page.unroute(contextRoute);
        await page.unroute(agentRoute);
      }
      console.log("PASS: session reading offsets, collapsed process details, and cancelled branch restoration");
      await page.goto(`${base}/?session=${COMPACTED}`, { waitUntil: "domcontentloaded" });
      await heading.waitFor({ state: "visible" });
    }
    await page.goto(`${base}/?session=${RICH}`, { waitUntil: "domcontentloaded" });
    await page.locator(".markdown-code-block pre").waitFor();
    await checkFilePanel(page, previewFile);
    await checkExtensionDialogs(page, artifacts, viewport.width);
    await page.goto(`${base}/?session=${CODE_BACKGROUND}`, { waitUntil: "domcontentloaded" });
    await page.locator(".markdown-code-block pre").waitFor();
    await checkCodeBackground(page);
    if (viewport.width > 600) {
      await page.goto(`${base}/?session=${RICH}`, { waitUntil: "domcontentloaded" });
      await page.locator(".markdown-code-block pre").waitFor();
      await checkChatAppearance(page);
      await checkSidebarBreakpoint(page);
      await checkKeyboardMenus(page, artifacts);
      try {
        await checkMcpManager(page, { agentDir, cwd: project });
      } finally {
        // Keep the MCP settings fixtures out of subsequent real agent sessions.
        rmSync(join(agentDir, "mcp.json"), { force: true });
      }
    }
    assert.deepEqual(errors, [], `Browser errors at width ${viewport.width}`);
    console.log(`PASS: ${viewport.width}px browser pagination, branch, markdown, code, tool call, and conversation navigation`);
    await context.tracing.stop();
    await context.close();
    context = undefined;
    page = undefined;
  }
  await checkMissingWorkspace(browser, base, missingProject);
  await checkThemes({ browser, base });
  if (mode === "start" && !stagedServer) await checkLoginPage(browser, { root, env: serverEnv });
  await checkSendReply(browser, base, { agentDir, cwd: project, artifacts });
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  if (page) await page.screenshot({ path: join(artifacts, "failure.png") }).catch(() => {});
  if (context) await context.tracing.stop({ path: join(artifacts, "trace.zip") }).catch(() => {});
} finally {
  await browser?.close().catch(() => {});
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill("SIGTERM");
    const forceKill = setTimeout(() => server.kill("SIGKILL"), 10_000);
    await serverExited;
    clearTimeout(forceKill);
  }
  serverLog.end();
  rmSync(agentDir, { recursive: true, force: true });
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
}
