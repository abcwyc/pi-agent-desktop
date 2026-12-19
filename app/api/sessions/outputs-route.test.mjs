import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { GET } = await jiti.import("./[id]/outputs/route.ts");

test("only current, successful local outputs reach the workspace", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "turn-outputs-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const id = "live-output-test";
  const entries = [];
  const sessionManager = {
    getBranch: () => entries,
    getLeafId: () => entries.at(-1)?.id,
    getHeader: () => ({ cwd }),
  };
  globalThis.__piSessions ??= new Map();
  globalThis.__piSessions.set(id, { isAlive: () => true, inner: { sessionManager } });
  t.after(() => globalThis.__piSessions.delete(id));
  const outputs = async () => (await GET(null, { params: Promise.resolve({ id }) })).json();
  const add = (message) => entries.push({
    type: "message", id: String(entries.length), parentId: entries.at(-1)?.id ?? null,
    timestamp: new Date().toISOString(), message,
  });
  const timestamp = Date.now() - 1000;
  add({ role: "user", content: "Make report.md, failed.md and absent.md", timestamp });
  for (const path of ["report.md", "failed.md", "absent.md", "build.ts", "report.md"]) {
    if (path !== "absent.md") await writeFile(join(cwd, path), "file");
    const toolCallId = String(entries.length);
    add({ role: "assistant", content: [{ type: "toolCall", id: toolCallId, name: "write", arguments: { path } }] });
    add({ role: "toolResult", toolCallId, toolName: "write", isError: path === "failed.md", content: [] });
  }
  await writeFile(join(cwd, "图 表.pdf"), "file");
  await writeFile(join(cwd, "report.html"), "<!doctype html><html><body><svg></svg></body></html>");
  add({ role: "assistant", content: [{ type: "text", text: "[下载](图%20表.pdf), [网页](report.html), failed.md failed" }] });
  assert.deepEqual(await outputs(), ["report.md", "图 表.pdf", "report.html"].map((name) => join(cwd, name).replaceAll("\\", "/")));

  const report = join(cwd, "report.html");
  const original = await stat(report);
  const started = Math.ceil(original.birthtimeMs) + 1;
  await new Promise((resolve) => setTimeout(resolve, 30));
  add({ role: "user", content: "Regenerate it", timestamp: started });
  await writeFile(report, "<!doctype html><html><body>Revised</body></html>");
  add({ role: "assistant", content: [{ type: "text", text: "Updated `" + report.replaceAll("\\", "/") + "`" }] });
  assert.deepEqual(await outputs(), [report.replaceAll("\\", "/")]);

  add({ role: "user", content: "Explain the report", timestamp: Date.now() + 1000 });
  add({ role: "assistant", content: [{ type: "text", text: "See report.md and report.html" }] });
  assert.deepEqual(await outputs(), []);

  add({ role: "user", content: "重新展示饼图", timestamp: Date.now() + 1000 });
  add({ role: "assistant", content: [{ type: "text", text: "饼图 [报告](report.html)" }] });
  assert.deepEqual(await outputs(), [report.replaceAll("\\", "/")]);

  const { HTML_REDIRECT } = await jiti.import("../../../lib/workspace-html.ts");
  add({ role: "user", content: "再来一次", timestamp: Date.now() + 1000 });
  add({ role: "assistant", content: [{ type: "toolCall", id: "launch", name: "bash",
    arguments: { command: 'cd "' + cwd.replaceAll("\\", "/") + '" && cmd //c start "" "report.html" && echo opened' } }] });
  add({ role: "toolResult", toolCallId: "launch", toolName: "bash", isError: true, content: [{ type: "text", text: HTML_REDIRECT }] });
  add({ role: "assistant", content: [{ type: "text", text: "Done" }] });
  assert.deepEqual(await outputs(), [report.replaceAll("\\", "/")]);

  for (const isError of [true, false]) {
    add({ role: "user", content: "Generate", timestamp: Date.now() + 1000 });
    const id = isError ? "failed" : "generated";
    add({ role: "assistant", content: [{ type: "toolCall", id, name: "bash",
      arguments: { command: 'python build.py\ncmd //c start "" "report.html" && echo opened' } }] });
    add({ role: "toolResult", toolCallId: id, toolName: "bash", isError, content: [{ type: "text", text: HTML_REDIRECT }] });
    assert.deepEqual(await outputs(), isError ? [] : [report.replaceAll("\\", "/")]);
  }
});
