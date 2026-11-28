import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const agentDir = await mkdtemp(path.join(os.tmpdir(), "pi-web-cache-miss-notices-route-"));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
test.after(async () => {
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  await rm(agentDir, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { GET, PUT } = await jiti.import("./route.ts");

const settingsPath = path.join(agentDir, "settings.json");

function put(body, headers = { host: "localhost", "Content-Type": "application/json" }) {
  return PUT(new Request("http://localhost/api/cache-miss-notices", {
    method: "PUT",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));
}

const ALL_OFF = { cacheMisses: false, cacheWarming: false, compactionCosts: false, reasoningDrops: false };
const ALL_ON = { cacheMisses: true, cacheWarming: true, compactionCosts: true, reasoningDrops: true };

test("switches pi's notices.* in the global settings, keeping other keys", async () => {
  assert.deepEqual(await (await GET()).json(), { enabled: false, notices: ALL_OFF });
  // Off without a settings file is pi's default already: no file appears.
  assert.deepEqual(await (await put({ enabled: false })).json(), { enabled: false, notices: ALL_OFF });
  await assert.rejects(readFile(settingsPath, "utf8"), { code: "ENOENT" });

  await writeFile(settingsPath, JSON.stringify({ defaultModel: "m" }));
  const on = await put({ enabled: true });
  assert.equal(on.status, 200);
  assert.deepEqual(await on.json(), { enabled: true, notices: ALL_ON });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), { defaultModel: "m", notices: ALL_ON });
  assert.deepEqual(await (await GET()).json(), { enabled: true, notices: ALL_ON });

  // One switch at a time; off is pi's default, so its key goes.
  const one = await put({ notices: { cacheWarming: false } });
  assert.deepEqual(await one.json(), { enabled: false, notices: { ...ALL_ON, cacheWarming: false } });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), {
    defaultModel: "m", notices: { cacheMisses: true, compactionCosts: true, reasoningDrops: true },
  });

  const off = await put({ enabled: false });
  assert.deepEqual(await off.json(), { enabled: false, notices: ALL_OFF });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), { defaultModel: "m" });
});

test("reads and replaces the legacy showCacheMissNotices as pi migrates it", async () => {
  await writeFile(settingsPath, JSON.stringify({ defaultModel: "m", showCacheMissNotices: true }));
  assert.deepEqual(await (await GET()).json(), { enabled: true, notices: ALL_ON });
  await put({ notices: { reasoningDrops: false } });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), {
    defaultModel: "m", notices: { cacheMisses: true, cacheWarming: true, compactionCosts: true },
  });
});

test("refuses what is not a boolean, a foreign origin and a non-JSON body", async () => {
  await writeFile(settingsPath, JSON.stringify({ defaultModel: "m" }));
  assert.equal((await put({ enabled: "yes" })).status, 400);
  assert.equal((await put({ notices: { unknown: true } })).status, 400);
  assert.equal((await put({ notices: { cacheMisses: "yes" } })).status, 400);
  assert.equal((await put({ notices: {} })).status, 400);
  assert.equal((await put("{")).status, 400);
  assert.equal((await put({ enabled: true }, { host: "localhost", "Content-Type": "text/plain" })).status, 415);
  assert.equal((await put({ enabled: true }, { host: "localhost", origin: "https://evil.example", "Content-Type": "application/json" })).status, 403);
  assert.deepEqual(JSON.parse(await readFile(settingsPath, "utf8")), { defaultModel: "m" });
});
