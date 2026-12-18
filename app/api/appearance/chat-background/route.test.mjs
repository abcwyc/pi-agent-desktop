import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { createJiti } from "jiti";

test("local chat background persists across modes and rejects external or malformed inputs", async t => {
  const before = process.env.PI_CODING_AGENT_DIR;
  const dir = await mkdtemp(join(tmpdir(), "pi-background-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = before;
    await rm(dir, { recursive: true, force: true });
  });
  const { GET, PUT } = await createJiti(import.meta.url, { tsconfigPaths: true }).import("./route.ts");
  const url = "http://localhost/api/appearance/chat-background";
  const read = () => GET(new Request(url, { headers: { Host: "localhost" } }));
  const save = (value, headers = {}) => PUT(new Request(url, {
    method: "PUT", headers: { Host: "localhost", "Content-Type": "application/json", ...headers },
    body: JSON.stringify(value),
  }));
  const defaults = await (await read()).json();
  assert.equal(defaults.mode, "default");
  for (const mode of ["solid", "gradient", "image"]) {
    const bg = { ...defaults, mode, angle: 180, image: mode === "image" ? "data:image/webp;base64,AAAA" : "" };
    assert.equal((await save(bg)).status, 204);
    assert.deepEqual(await (await read()).json(), bg);
  }
  assert.equal((await save(defaults)).status, 204);
  for (const patch of [{ mode: "image" }, { angle: -1 }, { strength: 101 }, { start: "url(bad)" },
    { image: "https://example.com/a.jpg" }, { image: "data:image/svg+xml;base64,AAAA" }]) {
    assert.equal((await save({ ...defaults, ...patch })).status, 400);
  }
  assert.equal((await save(defaults, { Origin: "https://example.org" })).status, 403);
  assert.equal((await GET(new Request(url, { headers: { Host: "example.org" } }))).status, 403);
  assert.deepEqual(await (await read()).json(), defaults);
});
