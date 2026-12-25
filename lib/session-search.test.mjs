import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { searchSessionContents } from "./session-search.ts";

function fixture(t, entries, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pi-web-search-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "session.jsonl");
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  return { id: "session", path, cwd: dir, created: "2026-01-01", modified: "2026-01-01", firstMessage: "first", messageCount: entries.length, ...overrides };
}

function message(role, content) {
  return { type: "message", message: { role, content } };
}

test("finds one literal, case-insensitive snippet per session, newest first", async (t) => {
  const older = fixture(t, [{ ...message("user", "before NEEDLE after"), id: "matched-entry" }, message("user", "needle again")], { id: "older" });
  const newer = fixture(t, [message("assistant", [{ type: "text", text: "another needle" }])], { id: "newer", modified: "2026-02-01" });
  const result = await searchSessionContents([older, newer], " needle ");
  assert.deepEqual(result.results.map(({ session }) => session.id), ["newer", "older"]);
  assert.deepEqual(result.results[1], { session: older, entryId: "matched-entry", blockIndex: 0, before: "before ", match: "NEEDLE", after: " after" });
  assert.equal(result.truncated, false);

  const literal = fixture(t, [message("user", "a".repeat(40) + "!"), message("user", "literal (a+)+$ and [test].*")]);
  assert.equal((await searchSessionContents([literal], "(a+)+$")).results[0].match, "(a+)+$");
  assert.equal((await searchSessionContents([literal], "[test].*")).results[0].match, "[test].*");
});

test("preserves the server's chat workspace classification on search hits", async (t) => {
  const session = fixture(t, [message("user", "needle")], { workspaceKind: "chat" });
  const result = await searchSessionContents([session], "needle");

  assert.equal(result.results[0].session.workspaceKind, "chat");
});

test("falls back to the displayed session title when no message matches", async (t) => {
  const renamed = fixture(t, [message("user", "unrelated body")], { id: "renamed", name: "Weekly Planning" });
  const generated = fixture(t, [message("user", "unrelated body")], { id: "generated", name: "Generated Project Summary" });
  const unnamed = fixture(t, [message("user", "unrelated body")], { id: "unnamed", firstMessage: "First Prompt Title" });

  const renamedResult = (await searchSessionContents([renamed], "planning")).results[0];
  assert.deepEqual(renamedResult, {
    session: renamed, blockIndex: 0, titleMatch: true,
    before: "Weekly ", match: "Planning", after: "", // no entryId: opening the session must not jump to a message
  });
  assert.equal((await searchSessionContents([generated], "project summary")).results[0].titleMatch, true);
  assert.equal((await searchSessionContents([unnamed], "prompt title")).results[0].titleMatch, true);
  assert.deepEqual((await searchSessionContents([renamed], "first prompt title")).results, []);
  const both = fixture(t, [{ ...message("user", "Weekly Planning in the body"), id: "body-entry" }], { name: "Weekly Planning" });
  const bodyResult = (await searchSessionContents([both], "planning")).results;
  assert.equal(bodyResult.length, 1);
  assert.equal(bodyResult[0].entryId, "body-entry");
  assert.equal(bodyResult[0].titleMatch, undefined);
  assert.equal((await searchSessionContents([both], "body")).results[0].entryId, "body-entry");
});

test("identifies the matching text block across thinking, tools and multiple text blocks", async (t) => {
  const session = fixture(t, [message("assistant", [
    { type: "thinking", thinking: "pi-cwd-spark" },
    { type: "text", text: "earlier text" },
    { type: "toolCall", name: "read", arguments: {} },
    { type: "text", text: "正文 pi-cwd-spark" },
    { type: "text", text: "later text" },
  ])]);
  assert.equal((await searchSessionContents([session], "pi-cwd-spark")).results[0].blockIndex, 3);
  assert.equal((await searchSessionContents([session], "earlier text")).results[0].blockIndex, 1);
  assert.equal((await searchSessionContents([session], "later text")).results[0].blockIndex, 4);
  assert.equal((await searchSessionContents([session], "spark\nlater")).results[0].blockIndex, 3);
});

test("searches historical text, excluding tools, thinking, images, summaries and transient sessions", async (t) => {
  const hidden = fixture(t, [
    message("toolResult", "needle"),
    message("assistant", [{ type: "thinking", thinking: "needle" }, { type: "toolCall", arguments: { text: "needle" } }, { type: "image", data: "needle" }]),
    { type: "compaction", summary: "needle" },
    { type: "custom", data: "needle" },
    message("user", null),
    null,
  ]);
  assert.deepEqual((await searchSessionContents([hidden], "needle")).results, []);
  const history = fixture(t, [message("user", "needle before compaction"), { type: "compaction", summary: "summary" }, message("user", "current")]);
  assert.equal((await searchSessionContents([history], "needle")).results.length, 1);
  assert.deepEqual((await searchSessionContents([{ ...history, transient: true }], "needle")).results, []);
});

test("keeps Unicode offsets correct and bounds snippets around the actual match", async (t) => {
  const session = fixture(t, [message("user", `${"x".repeat(200)}\n\u0130 中文 NEEDLE \n${"y".repeat(200)}`)]);
  const result = await searchSessionContents([session], "needle");
  assert.equal(result.results[0].match, "NEEDLE");
  assert.ok(result.results[0].before.startsWith("..."));
  assert.ok(result.results[0].after.endsWith("..."));
  assert.ok(result.results[0].before.length <= 83);
  assert.doesNotMatch(result.results[0].before, /\n/);
  assert.equal((await searchSessionContents([session], "中文")).results[0].match, "中文");
});

test("skips malformed lines and reports unreadable content as incomplete", async (t) => {
  const session = fixture(t, [message("user", "needle")]);
  const missing = { ...session, id: "missing", path: join(session.cwd, "missing.jsonl") };
  const result = await searchSessionContents([missing, session], "needle");
  assert.equal(result.results.length, 1);
  assert.equal(result.truncated, true);
  writeFileSync(session.path, `invalid\n${JSON.stringify(message("user", "needle"))}\n{"type":`);
  assert.equal((await searchSessionContents([session], "needle")).results.length, 1);
});

test("handles empty, oversized and cancelled queries without reading a session", async (t) => {
  const session = fixture(t, [message("user", "needle")]);
  assert.deepEqual(await searchSessionContents([session], "  "), { results: [], truncated: false });
  await assert.rejects(searchSessionContents([session], "x".repeat(201)), RangeError);
  assert.deepEqual(await searchSessionContents([session], "needle", AbortSignal.abort()), { results: [], truncated: true });
});

test("bounds bytes read from a single file and reports the unsearched remainder", async (t) => {
  const session = fixture(t, []);
  writeFileSync(session.path, " ".repeat(64 * 1024 * 1024) + "\n" + JSON.stringify(message("user", "needle")));
  assert.deepEqual(await searchSessionContents([session], "needle"), { results: [], truncated: true });
});

test("checks the deadline inside the final file, before the matching line", async (t) => {
  const session = fixture(t, [message("user", "no match"), message("user", "needle")]);
  let ticks = 0;
  t.mock.method(Date, "now", () => ++ticks <= 3 ? 0 : 11_000);
  assert.deepEqual(await searchSessionContents([session], "needle"), { results: [], truncated: true });
});

test("searches every listed session and reports the result cap", async (t) => {
  const session = fixture(t, [message("user", "needle")]);
  const sessions = Array.from({ length: 501 }, (_, index) => ({ ...session, id: String(index) }));
  assert.deepEqual(await searchSessionContents(sessions, "absent"), { results: [], truncated: false });
  const oldest = fixture(t, [message("user", "only the oldest says haystack")], { id: "oldest", modified: "2020-01-01" });
  const reached = await searchSessionContents([...sessions, oldest], "haystack");
  assert.deepEqual(reached.results.map(({ session: hit }) => hit.id), ["oldest"]);
  assert.equal(reached.truncated, false);
  const capped = await searchSessionContents(sessions, "needle");
  assert.equal(capped.results.length, 30);
  assert.equal(capped.truncated, true);
  assert.equal((await searchSessionContents(sessions.slice(0, 30), "needle")).truncated, false);
});

test("finds a message whose text holds U+2028 or U+2029", async (t) => {
  // readline ends a line at these separators, which split the JSON line in two
  // and left the message unsearchable; JSON lines end only at "\n".
  const session = fixture(t, [{ ...message("user", "pasted paragraph needle line"), id: "pasted" }]);
  const result = await searchSessionContents([session], "needle");
  assert.equal(result.results[0]?.entryId, "pasted");
});

test("a changed session file is searched again, not served from the cache", async (t) => {
  const session = fixture(t, [message("user", "first version")]);
  assert.deepEqual((await searchSessionContents([session], "needle")).results, []);
  writeFileSync(session.path, JSON.stringify({ ...message("user", "now a needle"), id: "rewritten" }) + "\n");
  assert.equal((await searchSessionContents([session], "needle")).results[0]?.entryId, "rewritten");
});

test("searches the words beside an image, and image lines leave the search complete", async (t) => {
  // An image makes its line megabytes long, whatever the message says beside it.
  const image = { type: "image", mimeType: "image/png", data: "A".repeat(3 * 1024 * 1024) };
  const session = fixture(t, [
    { ...message("user", [image, { type: "text", text: "what does this screenshot show" }]), id: "with-image" },
    message("toolResult", [{ type: "text", text: "tool output" }, image]),
    message("assistant", "an answer"),
  ]);
  const { results, truncated } = await searchSessionContents([session], "screenshot");
  assert.deepEqual(results.map(({ entryId, blockIndex, match }) => [entryId, blockIndex, match]), [["with-image", 1, "screenshot"]]);
  assert.equal(truncated, false);
  assert.deepEqual(await searchSessionContents([session], "absent"), { results: [], truncated: false });
  assert.deepEqual(await searchSessionContents([session], "tool output"), { results: [], truncated: false });
});

test("past the newest 500 sessions, a full cache ends the search", async (t) => {
  // The newest session leaves room in the cache for less than `late` holds. `late` is
  // still read, since a search has to read a session to know its size; the one after it
  // would be read again on every keystroke, so it is not.
  const big = fixture(t, [message("user", "x".repeat(30 * 1024 * 1024))], { id: "big", modified: "2026-03-01" });
  const small = fixture(t, [message("user", "filler")]);
  const fill = (count) => Array.from({ length: count }, (_, index) => ({ ...small, id: `fill-${index}`, modified: "2026-02-01" }));
  const late = fixture(t, [message("user", "y".repeat(4 * 1024 * 1024))], { id: "late", modified: "2025-02-01" });
  const last = fixture(t, [message("user", "needle")], { id: "last", modified: "2025-01-01" });

  assert.deepEqual(await searchSessionContents([big, ...fill(499), late, last], "needle"), { results: [], truncated: true });
  // Nothing is left out when the session that did not fit is the oldest one.
  assert.equal((await searchSessionContents([big, ...fill(499), late], "absent")).truncated, false);
  // Among the newest 500 a session is searched whether or not the cache keeps it.
  const within = await searchSessionContents([big, ...fill(497), late, last], "needle");
  assert.deepEqual(within.results.map(({ session: hit }) => hit.id), ["last"]);
});

test("a session among the newest 500 that does not fit leaves older ones searched", async (t) => {
  // `wide` cannot sit beside `big`, but it is one of the newest 500, which are read every
  // time anyway: the small sessions past them still fit, so they are searched.
  const big = fixture(t, [message("user", "x".repeat(15 * 1024 * 1024))], { id: "big", modified: "2026-03-01" });
  const wide = fixture(t, [message("user", "y".repeat(20 * 1024 * 1024))], { id: "wide", modified: "2026-02-15" });
  const small = fixture(t, [message("user", "filler")]);
  const fill = Array.from({ length: 510 }, (_, index) => ({ ...small, id: `fill-${index}`, modified: "2026-02-01" }));
  const last = fixture(t, [message("user", "needle")], { id: "last", modified: "2025-01-01" });
  for (let round = 0; round < 2; round++) {
    const reached = await searchSessionContents([big, wide, ...fill, last], "needle");
    assert.deepEqual(reached.results.map(({ session: hit }) => hit.id), ["last"]);
    assert.equal(reached.truncated, false);
  }
});
