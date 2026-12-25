import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The one path every other feature hangs off, end to end with nothing mocked but the model:
// a prompt goes in through the real API, pi runs it in this server, the reply streams over SSE
// into the page, a second prompt is typed into the composer, and after a reload the page and the
// session file both hold the two exchanges. The model is pi-ai's faux provider, registered by
// a global extension (`fauxExtensionSource`), so no network or key is involved. It goes in only
// for this check, the last one: the fixture sessions the others open would otherwise all start
// on it, and their hand-written assistant messages carry no `usage`, which pi's context usage
// reads once a model is available.

export const FAUX_PROVIDER = "e2e-faux";
export const FAUX_MODEL = "e2e-faux-model";
const REPLY_PREFIX = "E2E faux reply to:";
/** Starts the reply to a chat message whose document the model read (e2e/chat-documents.mjs). */
export const FULL_TEXT_REPLY = "E2E the full text ends with:";

export const fauxExtensionSource = `
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

const faux = fauxProvider({
  provider: ${JSON.stringify(FAUX_PROVIDER)},
  models: [{ id: ${JSON.stringify(FAUX_MODEL)}, name: "E2E Faux" }],
  // Slow enough that the reply arrives as several SSE deltas, fast enough for CI.
  tokensPerSecond: 200,
});

function lastUserText(context) {
  const user = [...context.messages].reverse().find((message) => message.role === "user");
  if (!user) return "";
  return typeof user.content === "string"
    ? user.content
    : user.content.map((block) => block.type === "text" ? block.text : "").join("");
}

// Every call answers, whatever asked (a session title included), in order.
const answer = (context) => {
  const text = lastUserText(context);
  const fullText = /\\[Full text: ([^;\\]]+)/.exec(text)?.[1];
  const last = context.messages.at(-1);
  // "List folder <base64 path>": encoded, because a path in a user's message may be read anyway.
  const folder = /List folder (\\S+)/.exec(text)?.[1];
  if (folder && last.role === "user") {
    return fauxAssistantMessage([fauxToolCall("ls", { path: Buffer.from(folder, "base64").toString() })], { stopReason: "toolUse" });
  }
  if (folder) return fauxAssistantMessage("E2E listed: " + last.content.map((block) => block.text ?? "").join("").slice(0, 200));
  if (fullText && last.role === "toolResult") {
    const read = last.content.map((block) => block.type === "text" ? block.text : "").join("").trim();
    return fauxAssistantMessage(${JSON.stringify(FULL_TEXT_REPLY)} + " " + read.slice(-200));
  }
  if (fullText && last.role === "user") {
    const offset = text.includes("only the beginning") ? 5990 : 1;
    return fauxAssistantMessage([fauxToolCall("read", { path: fullText, offset })], { stopReason: "toolUse" });
  }
  return fauxAssistantMessage(${JSON.stringify(REPLY_PREFIX)} + " " + text + ". " + "Streaming filler. ".repeat(12));
};
faux.setResponses(Array.from({ length: 200 }, () => answer));

export default function (pi) {
  pi.registerProvider(faux.provider);
}
`;

function sessionFileFor(sessionsRoot, sessionId) {
  for (const dir of readdirSync(sessionsRoot, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = readdirSync(join(sessionsRoot, dir.name)).find((name) => name.endsWith(`_${sessionId}.jsonl`));
    if (file) return join(sessionsRoot, dir.name, file);
  }
  return null;
}

function messagesOnDisk(path) {
  return readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line))
    .filter((entry) => entry.type === "message" && (entry.message.role === "user" || entry.message.role === "assistant"))
    .map((entry) => {
      const { content } = entry.message;
      const text = typeof content === "string" ? content : content.map((block) => block.type === "text" ? block.text : "").join("");
      return `${entry.message.role}: ${text}`;
    });
}

export async function checkSendReply(browser, base, { agentDir, cwd }) {
  const sessionsRoot = join(agentDir, "sessions");
  // Read by every session that starts from now on.
  writeFileSync(join(agentDir, "extensions", "e2e-faux.js"), fauxExtensionSource);
  const first = "E2E first prompt";
  const second = "E2E second prompt";
  const created = await fetch(`${base}/api/agent/new`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ cwd, type: "prompt", message: first, provider: FAUX_PROVIDER, modelId: FAUX_MODEL }),
  });
  const body = await created.json();
  assert.ok(created.ok && body.success, `POST /api/agent/new -> ${created.status} ${JSON.stringify(body)}`);
  const sessionId = body.sessionId;
  assert.deepEqual(body.model, { provider: FAUX_PROVIDER, modelId: FAUX_MODEL }, "the session runs on the faux model");

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (event) => {
      if (event.type() === "error" && !event.text().startsWith("Failed to load resource")) errors.push(event.text());
    });
    const deltas = [];
    page.on("response", (response) => {
      if (response.url().includes(`/api/agent/${sessionId}/events`)) deltas.push(response.url());
    });

    await page.goto(`${base}/?session=${sessionId}`, { waitUntil: "domcontentloaded" });
    const firstReply = page.getByText(`${REPLY_PREFIX} ${first}.`, { exact: false });
    await firstReply.first().waitFor();

    // The composer path: typed, sent with Enter, streamed back into the page.
    const composer = page.locator("textarea").last();
    await composer.fill(second);
    await composer.press("Enter");
    await page.getByText(`${REPLY_PREFIX} ${second}.`, { exact: false }).first().waitFor();
    assert.equal(await composer.inputValue(), "", "a sent prompt leaves the composer");
    // The run is over when the composer's button is Send again (Stop agent / Queue while it runs).
    await page.locator('button[data-action="send"]').waitFor();
    await page.getByText(`${REPLY_PREFIX} ${second}. ${"Streaming filler. ".repeat(12).trim()}`, { exact: false }).first().waitFor();
    assert.ok(deltas.length > 0, "the reply reached the page over the session's event stream");

    const path = sessionFileFor(sessionsRoot, sessionId);
    assert.ok(path, "the session was written to disk");
    // pi appends each message as it ends; give the last one a moment past the page's own idle state.
    let onDisk = messagesOnDisk(path);
    for (let i = 0; i < 50 && onDisk.length < 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      onDisk = messagesOnDisk(path);
    }
    assert.equal(onDisk.length, 4, `two exchanges on disk: ${JSON.stringify(onDisk)}`);
    assert.equal(onDisk[0], `user: ${first}`);
    assert.ok(onDisk[1].startsWith(`assistant: ${REPLY_PREFIX} ${first}.`), onDisk[1]);
    assert.equal(onDisk[2], `user: ${second}`);
    assert.ok(onDisk[3].startsWith(`assistant: ${REPLY_PREFIX} ${second}.`), onDisk[3]);

    // A reload reads the file and shows the same conversation, once each.
    await page.reload({ waitUntil: "domcontentloaded" });
    // Counted in the chat only: the session may be named after its first prompt in the sidebar.
    const chat = page.locator(".chat-scroll-container");
    for (const prompt of [first, second]) {
      await chat.getByText(`${REPLY_PREFIX} ${prompt}.`, { exact: false }).first().waitFor();
      assert.equal(await chat.getByText(`${REPLY_PREFIX} ${prompt}.`, { exact: false }).count(), 1, `one reply to "${prompt}" after reload`);
      assert.equal(await chat.getByText(prompt, { exact: true }).count(), 1, `one "${prompt}" bubble after reload`);
    }
    assert.deepEqual(errors, [], "browser errors on the send path");
    console.log("PASS: prompt -> faux model -> SSE stream -> page -> session file -> reload");
  } finally {
    await context.close();
  }
}
