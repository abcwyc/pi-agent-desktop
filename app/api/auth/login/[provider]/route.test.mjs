import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

// auth.json lives in a temporary agent dir, and the sign-in is cancelled before any code
// reaches the provider: nothing here touches ~/.pi or the network.
const agentDir = await mkdtemp(path.join(os.tmpdir(), "pi-web-login-route-"));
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
const providersRoute = await jiti.import("../../providers/route.ts");

test("the Google AI Ultra plan is offered as a subscription sign-in", async () => {
  const { oauthProviders, apiKeyProviders } = await (await providersRoute.GET()).json();
  assert.deepEqual(oauthProviders.find(({ id }) => id === "google-ai-ultra"), {
    id: "google-ai-ultra",
    name: "Google AI Ultra plan",
    usesCallbackServer: false,
    loggedIn: false,
    supportsApiKey: false,
  });
  assert.equal(apiKeyProviders.some(({ id }) => id === "google-ai-ultra"), false);
});

test("a sign-in's notice reaches the client with its links, apart from progress", async () => {
  const controller = new AbortController();
  const response = await loginRoute.GET(
    new Request("http://localhost/api/auth/login/google-ai-ultra", { signal: controller.signal }),
    { params: Promise.resolve({ provider: "google-ai-ultra" }) },
  );
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const events = [];
  let buffer = "";
  while (!events.some(({ type }) => type === "prompt_request" || type === "error")) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const frames = buffer.split("\n\n");
    buffer = frames.pop();
    events.push(...frames.map((frame) => JSON.parse(frame.slice("data: ".length))));
  }
  controller.abort();
  await reader.cancel();

  assert.deepEqual(events.map(({ type }) => type), ["auth", "info", "prompt_request"]);
  const [auth, info, prompt] = events;
  assert.equal(new URL(auth.url).hostname, "accounts.google.com");
  assert.match(new URL(auth.url).searchParams.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+\/oauth2callback$/);
  assert.match(info.message, /Unpaid Services/);
  assert.deepEqual(info.links.map(({ url }) => new URL(url).hostname), ["ai.google.dev"]);
  // The pasted address answers the same request the browser callback would.
  assert.equal(prompt.token, auth.token);
});
