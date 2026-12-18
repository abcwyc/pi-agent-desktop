import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { createJiti } from "jiti";

test("private saved phrases round-trip with multiline text and reject invalid writes", async t => {
  const before = process.env.PI_CODING_AGENT_DIR;
  const dir = await mkdtemp(join(tmpdir(), "pi-phrases-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = before;
    await rm(dir, { recursive: true, force: true });
  });
  const { GET, PUT } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("./route.ts");
  const url = "http://localhost/api/phrases";
  const read = () => GET(new Request(url, { headers: { Host: "localhost" } }));
  const save = (value, headers = {}) => PUT(new Request(url, {
    method: "PUT", headers: { Host: "localhost", "Content-Type": "application/json", ...headers },
    body: JSON.stringify(value),
  }));
  assert.deepEqual(await (await read()).json(), []);
  const phrases = [{ title: "检查", text: "检查文件。\n列出问题。" }, { title: "继续", text: "请继续" }];
  assert.equal((await save(phrases)).status, 204);
  for (const value of [null, {}, [null], [{ title: " ", text: "ok" }], [{ title: "ok", text: " " }]]) {
    assert.equal((await save(value)).status, 400);
  }
  assert.equal((await save([], { Origin: "https://example.org" })).status, 403);
  assert.equal((await GET(new Request(url, { headers: { Host: "example.org" } }))).status, 403);
  assert.deepEqual(await (await read()).json(), phrases);
  assert.equal((await save([])).status, 204);
  assert.deepEqual(await (await read()).json(), []);
});
