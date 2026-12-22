import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { summarizeTurn, summarizeTurns, nextUnseen } = await jiti.import("./turn-summary.ts");
const user = { role: "user", timestamp: 1000 };
const call = (id, path, toolName = "edit") => ({ type: "toolCall", toolName, toolCallId: id, input: { path } });
const result = (toolCallId, isError = false) => ({ role: "toolResult", toolCallId, isError, content: [] });
const assistant = (...content) => ({ role: "assistant", content, usage: { cost: { total: 0.125 } } });
const final = { ...assistant({ type: "text", text: "Also see other.ts" }), stopReason: "stop", timestamp: 4000, durationMs: 200 };
const summarize = (messages, ids = messages.map((_, i) => String(i))) =>
  summarizeTurn(messages, messages.map(m => m.role === "user"), ids, "/work");

test("the last turn alone owns cost, time, results and distinct paths", () => {
  const summary = summarize([
    user, assistant(call("old", "old.ts")), result("old"), final,
    user, assistant(call("1", "a.ts"), call("2", "a.ts", "write"), call("3", "failed.ts"),
      call("4", "not-run.ts"), call("5", "read.ts", "read"), call("old", "missing.ts")),
    result("1"), result("2"), result("3", true), result("5"), final,
  ]);
  assert.deepEqual(summary, { id: "10", changes: new Map(), reason: "stop", files: [{ filePath: "/work/a.ts" }], elapsed: 3200,
    cost: 0.25, executed: 4, failed: 1, missing: 2, reports: [] });
});

test("no card for streaming, unpersisted, partial or tool-free replies; no guessed timings or prices", () => {
  const turn = [user, assistant(call("a", "test.ts")), result("a"), final];
  assert.equal(summarize(turn.slice(1)), null);
  assert.equal(summarize(turn.slice(0, -1)), null);
  assert.equal(summarize(turn, ["user"]), null);
  assert.equal(summarize([user, final]), null);
  for (const reason of ["aborted", "length", "error"]) {
    const summary = summarize([...turn.slice(0,-1), { ...final, stopReason: reason, usage: undefined, durationMs: undefined }]);
    assert.equal(summary.reason, reason);
    assert.equal(summary.elapsed, null);
    assert.equal(summary.cost, null);
  }
  assert.equal(summarize([...turn.slice(0,-1), { ...final, usage: { cost: { total: 0 } } }]).cost, null);
});

test("test reports require a matched runner and coherent final counts, not command success or prose", () => {
  const bash = (id, command) => ({ ...call(id, "", "bash"), input: { command } });
  const footer = '# tests 4\n# suites 0\n# pass 2\n# fail 1\n# cancelled 0\n# skipped 1\n# todo 0\n# duration_ms 42.5';
  const output = (id, text = footer) => ({ ...result(id, true), toolName: 'bash', content: [{ type: 'text', text }] });
  const { reports } = summarize([user, assistant(bash('a', 'npm test'), bash('b', 'echo test'),
    bash('c', 'node --test'), bash('d', 'npm test && echo ok'), bash('e', 'npm test')),
    output('a', footer + '\n\nCommand exited with code 1'), output('b'), output('c', footer.replace('tests 4', 'tests 40')),
    output('d'), result('e'), final]);
  assert.deepEqual(reports, [{ id:'a', runner:'Node', total:4, passed:2, failed:1, skipped:1, cancelled:0, error:true }]);
});

test("history keeps completed turns through a follow-up without reusing old results or counting a partial page", () => {
  const first = [user, assistant(call("same", "one.ts")), result("same"), final];
  const second = [user, assistant(call("same", "two.ts")), result("same", true), { ...final, stopReason: "error" }];
  const history = [assistant(call("old", "partial.ts")), result("old"), final, ...first, ...second];
  const collect = (messages, busy = false) => summarizeTurns(messages, messages.map(m => m.role === "user"),
    messages.map((_, i) => String(i)), "/work", busy);
  const { byAnchor, latest } = collect(history);
  assert.deepEqual([...byAnchor.keys()], [3, 7]);
  assert.deepEqual(byAnchor.get(3).files, [{ filePath: "/work/one.ts" }]);
  assert.equal(byAnchor.get(3).failed, 0);
  assert.equal(latest, byAnchor.get(7));
  assert.equal(latest.failed, 1);
  assert.deepEqual(latest.files, []);
  assert.deepEqual([...collect(history, true).byAnchor.keys()], [3]);
  assert.equal(collect(history, true).latest, null);
  const followUp = collect([...history, user, final]);
  assert.equal(followUp.latest, null);
  assert.deepEqual(followUp.byAnchor, byAnchor);
  assert.deepEqual(collect([...history, user], true).byAnchor, byAnchor);
});

test("review wraps in first-write order and skips checked files and the current file", () => {
  const paths = ["a", "b", "c"];
  assert.equal(nextUnseen(paths, new Set(["b"]), "a"), "c");
  assert.equal(nextUnseen(paths, new Set(), "c"), "a");
  assert.equal(nextUnseen(paths, new Set(["b", "c"]), "a"), undefined);
  assert.equal(nextUnseen(paths, new Set(paths)), undefined);
  assert.equal(nextUnseen(paths, new Set(["a"])), "b");
});

test("review retains successful edits in order and isolates applied patch files", () => {
  const write = { ...call("1", "a.ts", "write"), input: { path: "a.ts", content: "first" } };
  const edit = { ...call("2", "a.ts"), input: { path: "a.ts", oldText: "first", newText: "second" } };
  const patch = { ...call("3", "", "apply_patch"), input: {} };
  const preview = { files: [
    { filePath: "a.ts", diff: "-1 second\n+1 third" },
    { filePath: "b.ts", diff: "+1 unrelated" },
  ] };
  const { changes } = summarize([user, assistant(write, edit, patch, call("4", "bad.ts")), result("1"), result("2"),
    { ...result("3"), details: { preview, result: { appliedFiles: ["/work/a.ts"] } } }, result("4", true), final]);
  assert.deepEqual([...changes.keys()], ["/work/a.ts"]);
  const records = changes.get("/work/a.ts");
  assert.deepEqual(records.slice(0, 2), [{ kind: "write", content: "first" }, { kind: "edit", before: "first", after: "second" }]);
  assert.equal(records[2].file.rows[0].right.text, "third");
  assert.equal(records.length, 3);
});

test("test attempts keep runner labels and reject mixed, truncated or inconsistent results", () => {
  const go = ["start", "run", "pass", "pass"].map((Action, i) => JSON.stringify({
    Action, Package: "pkg", Test: i === 1 || i === 2 ? "TestOne" : undefined,
  })).join("\n");
  const rust = "running 1 test\ntest result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s";
  const cases = [
    ["npx jest", "Tests: 1 failed, 2 passed, 3 total\nSnapshots: 0 total\nTime: 0.3s"],
    ["npx jest", "Tests: 3 passed, 3 total\nSnapshots: 0 total\nTime: 0.3s"],
    ["pnpm test", " Tests  2 passed | 1 skipped (3)\n Start at  10:00:00\n Duration  1s (transform 34ms)"],
    ["python -m pytest", "=== 5 passed, 1 skipped in 0.33s ==="],
    ["go test -json ./...", go], ["cargo test", rust + "\n" + rust],
    ["go test -json ./...", go.slice(0, go.lastIndexOf("\n"))], ["cargo test", rust + "\nrunning 2 tests"],
    ["jest", "Tests: 3 passed, 2 total\nSnapshots: 0 total\nTime: 1s"], ["pytest | cat", "3 passed in 1s"],
  ];
  const calls = cases.map(([command], i) => ({ ...call(String(i), "", "bash"), input: { command } }));
  const results = cases.map(([, text], i) => ({ ...result(String(i)), toolName: "bash", content: [{ type: "text", text }] }));
  const { reports } = summarize([user, assistant(...calls), ...results, final]);
  assert.deepEqual(reports.map(r => [r.runner, r.total, r.error]), [
    ["Jest", 3, true], ["Jest", 3, false], ["Vitest", 3, false], ["pytest", 6, false], ["Go", 1, false], ["Rust", 2, false],
  ]);
});
