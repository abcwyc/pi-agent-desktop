import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { createJiti } from "jiti";

// auth.json lives in a temporary agent dir with made-up tokens: nothing here touches ~/.pi
// or the network.
const agentDir = await mkdtemp(path.join(os.tmpdir(), "pi-web-logout-route-"));
const authPath = path.join(agentDir, "auth.json");
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
const originalOffline = process.env.PI_OFFLINE;
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = "1";
after(async () => {
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  if (originalOffline === undefined) delete process.env.PI_OFFLINE;
  else process.env.PI_OFFLINE = originalOffline;
  await rm(agentDir, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, interopDefault: true, moduleCache: false });
const logoutRoute = await jiti.import("./route.ts");

const SECRET = "sk-ant-test-ab12cd34ef56gh78ij90kl12mn34";
const params = (provider) => ({ params: Promise.resolve({ provider }) });
const logout = (provider) => logoutRoute.POST(new Request("http://localhost/", { method: "POST" }), params(provider));
const readAuth = async () => JSON.parse(await readFile(authPath, "utf8"));

beforeEach(async () => {
  // anthropic offers both an API key and OAuth; auth.json holds one credential per provider.
  await writeFile(authPath, JSON.stringify({
    anthropic: { type: "api_key", key: SECRET },
    "github-copilot": { type: "oauth", access: "oauth-access", refresh: "oauth-refresh", expires: Date.now() + 3_600_000 },
  }));
});

test("signing out never deletes an API key stored for the same provider", async () => {
  // ModelRuntime.logout() deletes whatever credential the provider holds, so a
  // stale Sign out on a dual-auth provider would take its API key with it.
  const response = await logout("anthropic");
  assert.equal(response.status, 409);
  assert.deepEqual((await readAuth()).anthropic, { type: "api_key", key: SECRET });
});

test("signing out removes the OAuth login and leaves other providers alone", async () => {
  const response = await logout("github-copilot");
  assert.equal(response.status, 200);
  const auth = await readAuth();
  assert.equal("github-copilot" in auth, false);
  assert.deepEqual(auth.anthropic, { type: "api_key", key: SECRET });
});
