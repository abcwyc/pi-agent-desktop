import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const agentDir = await mkdtemp(path.join(os.tmpdir(), "pi-web-artifact-open-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.XDG_DOWNLOAD_DIR = agentDir;

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, interopDefault: true, moduleCache: false });
const { POST } = await jiti.import("./route.ts");

test.after(() => rm(agentDir, { recursive: true, force: true }));

const artifact = { action: "browser", sessionId: "s1", identifier: "page", type: "html", lang: "html", content: "<p>x</p>" };

function open(body, headers = {}) {
  return POST(new Request("http://localhost:30141/api/artifacts/open", {
    method: "POST",
    headers: { "Content-Type": "application/json", Host: "localhost:30141", ...headers },
    body: JSON.stringify(body),
  }));
}

// Only refusals: an accepted request would open a window on the test machine.
test("refuses other machines, unknown actions and non-pages, and saves nothing", async () => {
  assert.equal((await open(artifact, { "X-Forwarded-For": "100.64.0.9" })).status, 403);
  assert.equal((await open(artifact, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await open(artifact, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await open({ ...artifact, action: "run" })).status, 400);
  assert.equal((await open({ ...artifact, type: "code", lang: "sh" })).status, 400);
  assert.equal((await open({ ...artifact, sessionId: "../up" })).status, 400);
  assert.deepEqual(await readdir(agentDir), []);
});
