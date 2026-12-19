import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

test("desktop auto-open and the chat artifact prompt persist independently", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-artifact-settings-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const { GET, PUT } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("./route.ts");
  const prompt = "http://localhost/api/artifacts/settings";
  const auto = prompt + "?setting=autoOpen";
  const read = async (url) => (await (await GET(new Request(url))).json()).enabled;
  const save = (url, enabled) => PUT(new Request(url, {
    method: "PUT",
    headers: { Host: "localhost", Origin: "http://localhost", "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  }));
  assert.equal(await read(auto), false);
  assert.equal((await save(auto, "true")).status, 400);
  assert.equal((await save(auto, true)).status, 200);
  assert.equal(await read(prompt), true);
  assert.equal((await save(prompt, false)).status, 200);
  assert.equal(await read(auto), true);
  assert.equal((await save(auto, false)).status, 200);
  assert.equal(await read(auto), false);
  assert.equal(await read(prompt), false);
});
