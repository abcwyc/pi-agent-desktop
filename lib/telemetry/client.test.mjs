import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });

test("the login page asks for nothing: signed out, telemetry answers a Basic challenge", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => { requests.push(url); return Response.json({ enabled: false }); });
  globalThis.window = Object.assign(new EventTarget(), { location: { pathname: "/login" } });
  globalThis.document = new EventTarget();
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const { installTelemetryReporter } = await jiti.import("./client.ts");

  installTelemetryReporter()();
  assert.deepEqual(requests, []);

  window.location.pathname = "/";
  const cleanup = installTelemetryReporter();
  assert.deepEqual(requests, ["/api/telemetry/settings"]);
  await new Promise((resolve) => setImmediate(resolve));
  cleanup();
});
