import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { jsonResponse } = await jiti.import("./json-response.ts");

// Next.js 16.4.6 strips Content-Encoding from route-handler responses, so a
// body compressed here would reach the browser as undecodable bytes. Next's
// own compression middleware gzips the response instead.
test("never compresses the body itself, even when the client accepts gzip", async () => {
  const response = jsonResponse(
    new Request("http://localhost/test", { headers: { "Accept-Encoding": "gzip, deflate, br" } }),
    { value: "large payload ".repeat(200) },
  );

  assert.equal(response.headers.get("Content-Encoding"), null);
  assert.equal(response.headers.get("Content-Type"), "application/json; charset=utf-8");
  assert.equal((await response.json()).value, "large payload ".repeat(200));
});

test("keeps the status and headers it is given", async () => {
  const response = jsonResponse(
    new Request("http://localhost/test"),
    { error: "missing" },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { error: "missing" });
});
