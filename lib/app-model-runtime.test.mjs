import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { globSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const { createAppModelRuntime } = await createJiti(import.meta.url).import("./app-model-runtime.ts");
const EXCLUDED = "google-ai-ultra";
const root = path.resolve(import.meta.dirname, "..");

/** An agent folder where the pi CLI is signed in to the excluded provider (fake tokens). */
async function agentFolder(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pi-web-app-runtime-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const authPath = path.join(dir, "auth.json");
  await writeFile(authPath, JSON.stringify({
    [EXCLUDED]: { type: "oauth", access: "fake", refresh: "fake", expires: Date.now() + 3_600_000 },
    google: { type: "api_key", key: "fake" },
  }));
  return { authPath, modelsPath: path.join(dir, "models.json") };
}

const ids = (runtime) => runtime.getProviders().map(({ id }) => id).sort();

test("only Google AI Ultra is missing, and it stays out across refreshes", async (t) => {
  const paths = await agentFolder(t);
  const stored = await readFile(paths.authPath, "utf8");
  const plain = await ModelRuntime.create(paths);
  // If the SDK stops shipping it, the exclusion has nothing left to do.
  assert.ok(plain.getAvailableSnapshot().some(({ provider }) => provider === EXCLUDED));

  const runtime = await createAppModelRuntime(paths);
  const check = async () => {
    assert.deepEqual(ids(runtime), ids(plain).filter((id) => id !== EXCLUDED));
    assert.equal(runtime.getProvider(EXCLUDED), undefined);
    assert.equal(runtime.getAllModels().some(({ provider }) => provider === EXCLUDED), false);
    const available = await runtime.getAvailable();
    assert.equal(available.some(({ provider }) => provider === EXCLUDED), false);
    assert.ok(available.some(({ provider }) => provider === "google"));
  };
  await check();
  await runtime.refresh({ allowNetwork: false });
  await check();
  await runtime.refresh({ allowNetwork: false, providers: [EXCLUDED] });
  await check();
  await assert.rejects(runtime.login(EXCLUDED, "oauth", {
    prompt: async () => assert.fail("no prompt expected"),
    notify: () => assert.fail("no sign-in step expected"),
  }));
  assert.equal(await readFile(paths.authPath, "utf8"), stored);
});

test("a runtime created without the initial refresh has no Google AI Ultra either", async (t) => {
  const runtime = await createAppModelRuntime({ ...await agentFolder(t), refreshOnCreate: false });
  assert.equal(runtime.getProvider(EXCLUDED), undefined);
  assert.ok(runtime.getProvider("google") && runtime.getProvider("google-vertex"));
});

test("no app code builds a runtime around the exclusion", () => {
  const files = globSync("{app,lib,components,hooks}/**/*.{ts,tsx}", { cwd: root });
  assert.ok(files.length > 100);
  let services = 0;
  for (const file of files) {
    const source = readFileSync(path.join(root, file), "utf8").replace(/^\s*(\*|\/\/|\/\*).*$/gm, "");
    if (path.basename(file) !== "app-model-runtime.ts") {
      assert.doesNotMatch(source, /ModelRuntime\.create\(/, `${file}: use createAppModelRuntime()`);
    }
    for (const call of source.matchAll(/createAgentSessionServices\(\{[\s\S]*?resourceLoaderOptions/g)) {
      services += 1;
      assert.match(call[0], /\bmodelRuntime:/, `${file}: pass createAppModelRuntime() as modelRuntime`);
    }
    assert.equal(
      (source.match(/createAgentSessionServices\(/g) ?? []).length,
      (source.match(/createAgentSessionServices\(\{[\s\S]*?resourceLoaderOptions/g) ?? []).length,
      `${file}: a createAgentSessionServices() call this test cannot read`,
    );
    assert.doesNotMatch(source, /\bcreateAgentSession\(/, `${file}: builds its own runtime`);
  }
  assert.ok(services >= 5);
});
