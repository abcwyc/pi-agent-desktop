import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const {
  SessionStatusBar,
  buildSessionStatusCells,
  formatCompactNumber,
  formatCost,
  formatElapsed,
} = await jiti.import("./SessionStatusBar.tsx");

const chatWindowSource = await readFile(new URL("./ChatWindow.tsx", import.meta.url), "utf8");

const en = {
  "status.label": "Session status",
  "status.ready": "Ready",
  "status.working": "Working…",
  "status.more": "More status",
  "status.openStats": "Open session stats",
  "status.queued": "{count} queued",
  "status.worktree": "worktree",
  "status.tokensTitle": "Input {input} · Output {output} · Cache read {cacheRead} · Cache write {cacheWrite} · Total {total}",
  "status.costTitle": "Session cost ${cost}",
  "status.branchTitle": "Git branch {branch}",
  "status.worktreeTitle": "Git worktree {branch}",
  "status.queueTitle": "{steering} steering · {followUp} follow-up · {pending} pending",
  "chat.runningNamedTool": "Running {name}...",
  "chat.waitingModel": "Waiting for model...",
  "chat.compacting": "Compacting…",
  "chat.compactingQueued": "Compacting… · {count} queued",
};

function translate(key, params = {}) {
  const message = en[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`));
}

const baseInput = {
  hasSession: true,
  agentPhase: null,
  isCompacting: false,
  sessionBusy: false,
  elapsedMs: 0,
  model: { provider: "anthropic", modelId: "claude-sonnet-4.5" },
  thinkingLevel: "high",
  routedModel: null,
  contextUsage: { percent: 42.34, contextWindow: 200000, tokens: 84680 },
  sessionStats: {
    sessionId: "s1",
    userMessages: 2,
    assistantMessages: 3,
    toolCalls: 5,
    toolResults: 5,
    totalMessages: 5,
    tokens: { input: 12400, output: 3100, cacheRead: 800, cacheWrite: 200, total: 16500 },
    cost: 0.082,
  },
  branch: "main",
  isWorktree: false,
  queuedMessages: { steering: [], followUp: [] },
};

function cellKeys(input) {
  return buildSessionStatusCells(input, translate).map((cell) => cell.key);
}

function render(props) {
  return renderToStaticMarkup(
    React.createElement(I18nProvider, null, React.createElement(SessionStatusBar, props)),
  );
}

test("formats token counts, costs and elapsed time compactly", () => {
  assert.equal(formatCompactNumber(999), "999");
  assert.equal(formatCompactNumber(1000), "1k");
  assert.equal(formatCompactNumber(12400), "12.4k");
  assert.equal(formatCompactNumber(200000), "200k");
  assert.equal(formatCompactNumber(1000000), "1M");
  assert.equal(formatCompactNumber(1500000), "1.5M");

  assert.equal(formatCost(0), null);
  assert.equal(formatCost(0.001), "<$0.01");
  assert.equal(formatCost(0.082), "$0.082");
  assert.equal(formatCost(1.234), "$1.23");

  assert.equal(formatElapsed(0), "0s");
  assert.equal(formatElapsed(12000), "12s");
  assert.equal(formatElapsed(65000), "1m 05s");
  assert.equal(formatElapsed(3600000), "1h 00m");
});

test("builds the chosen segments in order", () => {
  assert.deepEqual(cellKeys(baseInput), ["phase", "model", "context", "tokens", "cost", "branch"]);
});

test("reads the phase, context and usage from live session data", () => {
  const cells = buildSessionStatusCells({
    ...baseInput,
    agentPhase: { kind: "running_tools", tools: [{ id: "t1", name: "write_file" }] },
    sessionBusy: true,
    elapsedMs: 12000,
  }, translate);
  const byKey = Object.fromEntries(cells.map((cell) => [cell.key, cell]));

  assert.match(byKey.phase.text, /Running write_file/);
  assert.match(byKey.phase.text, /12s/);
  assert.equal(byKey.phase.busy, true);
  assert.equal(byKey.phase.tone, "warning");

  assert.equal(byKey.model.text, "anthropic/claude-sonnet-4.5 · high");
  assert.equal(byKey.context.text, "42.3% ctx · 84.7k/200k");
  assert.equal(byKey.tokens.text, "↑12.4k ↓3.1k");
  assert.equal(byKey.cost.text, "$0.082");
  assert.equal(byKey.branch.text, "⎇ main");
});

test("omits segments that have no value", () => {
  assert.deepEqual(cellKeys({
    ...baseInput,
    model: null,
    contextUsage: null,
    sessionStats: null,
    branch: null,
    queuedMessages: null,
  }), ["phase"]);
});

test("turns the context segment red at the high-risk threshold", () => {
  const [phase, , context] = buildSessionStatusCells({
    ...baseInput,
    contextUsage: { percent: 91.2, contextWindow: 200000, tokens: 182400 },
  }, translate);
  assert.equal(phase.key, "phase");
  assert.equal(context.tone, "danger");
  assert.match(context.text, /91\.2% ctx/);
});

test("shows queued work and a worktree branch only when present", () => {
  const cells = buildSessionStatusCells({
    ...baseInput,
    isWorktree: true,
    queuedMessages: { steering: ["one"], followUp: ["two", "three"] },
  }, translate);
  const byKey = Object.fromEntries(cells.map((cell) => [cell.key, cell]));

  assert.equal(byKey.branch.text, "⎇ main (worktree)");
  assert.equal(byKey.queue.text, "3 queued");
  assert.match(byKey.queue.title, /1 steering/);
});

test("shows the routed model when a virtual model answered elsewhere", () => {
  const cells = buildSessionStatusCells({
    ...baseInput,
    routedModel: { provider: "openrouter", id: "google/gemini-3-pro", thinkingLevel: "medium" },
  }, translate);
  const model = cells.find((cell) => cell.key === "model");
  assert.match(model.text, /anthropic\/claude-sonnet-4\.5 · high → openrouter\/google\/gemini-3-pro · medium/);
});

test("renders one clickable group, with extension status and a narrow-screen more button", () => {
  const html = render({
    ...baseInput,
    onOpenStats: () => {},
    extensionStatus: React.createElement("span", null, "Build"),
  });

  assert.match(html, /role="group"/);
  assert.match(html, /aria-label="Session status"/);
  assert.match(html, /<button[^>]*class="session-status-item/);
  assert.match(html, /42\.3% ctx/);
  assert.match(html, /Build/);
  assert.match(html, /session-status-more/);
  assert.match(html, /session-status-extra/);
});

test("renders nothing without a live session or any value", () => {
  assert.equal(render({ ...baseInput, hasSession: false }), "");
  assert.equal(render({
    ...baseInput,
    model: null,
    contextUsage: null,
    sessionStats: null,
    branch: null,
    queuedMessages: null,
  }), "");
});

test("keeps extension statuses visible without a live session", () => {
  const html = render({
    ...baseInput,
    hasSession: false,
    extensionStatus: React.createElement("span", null, "Build"),
  });
  assert.match(html, /Build/);
  assert.doesNotMatch(html, /Ready/);
});

test("ChatWindow mounts the status bar under the composer and keeps the extension line inside it", () => {
  assert.match(chatWindowSource, /import \{ SessionStatusBar \} from "\.\/SessionStatusBar"/);
  assert.match(chatWindowSource, /<SessionStatusBar/);
  assert.match(chatWindowSource, /sessionBusy=\{sessionBusy\}/);
  assert.match(chatWindowSource, /onOpenStats=\{onSessionStatsPanelOpen\}/);
  assert.match(chatWindowSource, /extensionStatus=\{hasExtensionStatus \? <ExtensionStatusLine statuses=\{extensionStatuses\} \/> : null\}/);
  assert.doesNotMatch(chatWindowSource, /^\s*\{hasExtensionStatus && <ExtensionStatusLine statuses=\{extensionStatuses\} \/>\}$/m);
});
