import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

// auth.json lives in a temporary agent dir with made-up tokens: nothing here touches ~/.pi
// or the network.
const agentDir = await mkdtemp(path.join(os.tmpdir(), "pi-web-login-route-"));
const authPath = path.join(agentDir, "auth.json");
// As the pi CLI leaves it when it shares the agent folder.
const stored = JSON.stringify({
  "google-ai-ultra": { type: "oauth", access: "fake", refresh: "fake", expires: Date.now() + 3_600_000 },
  google: { type: "api_key", key: "fake" },
});
await writeFile(authPath, stored);
await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({
  defaultProvider: "google-ai-ultra",
  defaultModel: "gemini-4-hydrogen",
}));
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
const loginRoute = await jiti.import("./route.ts");
const logoutRoute = await jiti.import("../../logout/[provider]/route.ts");
const providersRoute = await jiti.import("../../providers/route.ts");
const modelsRoute = await jiti.import("../../../models/route.ts");
const params = { params: Promise.resolve({ provider: "google-ai-ultra" }) };

// Why it is excluded: lib/app-model-runtime.ts.
test("Google AI Ultra is in no provider or model list, even with a stored credential", async () => {
  const body = await (await providersRoute.GET()).json();
  assert.doesNotMatch(JSON.stringify(body), /google-ai-ultra/);
  assert.ok(body.oauthProviders.some(({ id }) => id === "anthropic"));
  for (const id of ["google", "google-vertex"]) {
    assert.ok(body.apiKeyProviders.some((provider) => provider.id === id), id);
  }

  const { allowFileRoot } = await jiti.import("@/lib/file-access");
  allowFileRoot(agentDir);
  const models = await (await modelsRoute.GET(
    new Request(`http://localhost/api/models?cwd=${encodeURIComponent(agentDir)}`),
  )).json();
  assert.ok(models.modelList.some(({ provider }) => provider === "google"), JSON.stringify(models).slice(0, 500));
  assert.doesNotMatch(JSON.stringify(models), /google-ai-ultra/);
});

test("the login route refuses Google AI Ultra before any sign-in step", async () => {
  const response = await loginRoute.GET(new Request("http://localhost/api/auth/login/google-ai-ultra"), params);
  const events = (await response.text()).split("\n\n").filter(Boolean)
    .map((frame) => JSON.parse(frame.slice("data: ".length)));
  assert.deepEqual(events, [{ type: "error", message: "Unknown provider: google-ai-ultra" }]);
});

test("the logout route refuses it too, and the stored credential stays as it was", async () => {
  const response = await logoutRoute.POST(new Request("http://localhost/", { method: "POST" }), params);
  assert.equal(response.status, 400);
  assert.equal(await readFile(authPath, "utf8"), stored);
});
