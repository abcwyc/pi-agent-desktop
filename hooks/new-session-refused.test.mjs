import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

// A fresh composer whose project folder is gone: /api/agent/new answers 400. A
// built-in slash command used to throw that as a bare "HTTP 400" nobody caught.
const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const i18nStubPath = fileURLToPath(new URL("./__fixtures__/i18n-stub.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  jsx: true,
  alias: {
    [fileURLToPath(new URL("./useI18n", import.meta.url)).replace(/\\/g, "/")]: i18nStubPath,
    "react/jsx-runtime": shimPath,
    "react/jsx-dev-runtime": shimPath,
    react: shimPath,
  },
});
const { renderHook } = await import(pathToFileURL(shimPath).href);
const { useAgentSession } = await jiti.import("./useAgentSession.ts");

globalThis.document ??= Object.assign(new EventTarget(), { visibilityState: "visible" });
globalThis.window ??= new EventTarget();

const settle = async () => { for (let index = 0; index < 10; index++) await new Promise((resolve) => setImmediate(resolve)); };

async function runCommand(refusal) {
  globalThis.fetch = async (url) => (url === "/api/agent/new"
    ? refusal()
    : new Response(JSON.stringify({ models: {}, modelList: [] }), { status: 200 }));
  const hook = renderHook(useAgentSession, { session: null, newSessionCwd: "/gone", newSessionDraftKey: "new:draft" });
  await settle();
  hook.flush();
  const result = await hook.result.handleBuiltinSlashCommand("/name x");
  hook.unmount();
  return result;
}

test("a slash command in a missing project folder reports the folder instead of throwing", async () => {
  const body = { error: "Directory does not exist: /gone", reason: "cwd-missing", cwd: "/gone" };
  // The stub's t() answers with the key.
  assert.deepEqual(await runCommand(() => new Response(JSON.stringify(body), { status: 400 })), { handled: true, error: "chat.cwdMissingBody" });
});

test("another refusal keeps the server's reason, or the status when it gave none", async () => {
  assert.equal((await runCommand(() => new Response(JSON.stringify({ error: "no model" }), { status: 500 }))).error, "no model");
  assert.equal((await runCommand(() => new Response("oops", { status: 502 }))).error, "HTTP 502");
});
