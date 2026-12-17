import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
  add({ role: "assistant", content: [{ type: "text", text: "[下载](图%20表.pdf), failed.md failed" }] });
  assert.deepEqual(await outputs(), ["report.md", "图 表.pdf"].map((name) => join(cwd, name).replaceAll("\\", "/")));

  add({ role: "user", content: "Explain the report", timestamp: Date.now() + 1000 });
  add({ role: "assistant", content: [{ type: "text", text: "See report.md" }] });
  assert.deepEqual(await outputs(), []);
});
