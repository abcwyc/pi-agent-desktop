import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { describeErrorValue, errorMessageWithCauses, isCancellation, MAX_ERROR_CAUSES } = await jiti.import("./error-value.ts");

test("a wrapper's report names what it wraps, on the first line", () => {
  const inner = new TypeError("fetch failed\nresponse body dump", { cause: new Error("connect ECONNREFUSED") });
  const error = new Error("failed to pipe response", { cause: inner });
  assert.equal(
    errorMessageWithCauses(error),
    "failed to pipe response [cause: TypeError: fetch failed] [cause: Error: connect ECONNREFUSED]",
  );
  assert.deepEqual(describeErrorValue(error).kind, "Error");
});

test("later message lines stay after the causes, so the sanitizer still sees them apart", () => {
  const error = new Error("first\nsecond", { cause: "socket hang up\nmore" });
  assert.equal(errorMessageWithCauses(error), "first [cause: socket hang up]\nsecond");
});

test("cause chains are capped and cycles end", () => {
  const a = new Error("a");
  const b = new Error("b", { cause: a });
  a.cause = b;
  assert.equal(errorMessageWithCauses(b), "b [cause: Error: a]");
  let deep = new Error("leaf");
  for (let index = 0; index < 10; index += 1) deep = new Error(`level ${index}`, { cause: deep });
  assert.equal(errorMessageWithCauses(deep).match(/\[cause:/g).length, MAX_ERROR_CAUSES);
});

test("a message or name that is not a string never makes reporting throw", () => {
  const odd = Object.assign(new Error("x"), { message: { code: 1 }, name: Symbol("odd") });
  assert.equal(errorMessageWithCauses(new Error("wrapper", { cause: odd })), "wrapper [cause: : ]");
  const oddWrapper = Object.assign(new Error("x", { cause: new Error("inner") }), { message: null });
  assert.equal(errorMessageWithCauses(oddWrapper), " [cause: Error: inner]");
});

test("an error without a cause and a thrown non-error are reported as before", () => {
  assert.equal(errorMessageWithCauses(new Error("plain")), "plain");
  assert.deepEqual(describeErrorValue("boom"), { kind: "NonError", message: "boom" });
  assert.deepEqual(describeErrorValue({ cause: 1 }), { kind: "NonError", message: "" });
});

test("a request the client dropped after its body was replaced is a cancellation", async () => {
  // Next's own code and a real socket: this is where the "aborted" reports come from.
  const { getCloneableBody } = createRequire(import.meta.url)("next/dist/server/body-streams.js");
  const uncaught = new Promise((resolve) => process.setUncaughtExceptionCaptureCallback(resolve));
  let client;
  const server = http.createServer(async (req) => {
    const body = getCloneableBody(req);
    body.cloneBodyStream().resume();
    await new Promise((resolve) => req.once("end", resolve));
    await body.finalize();
    client.destroy();
  });
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    client = http.request({ port: server.address().port, host: "127.0.0.1", method: "POST" });
    client.on("error", () => {});
    client.end("{}");
    const error = await uncaught;
    assert.equal(error.message, "aborted");
    assert.equal(isCancellation(error), true);
  } finally {
    process.setUncaughtExceptionCaptureCallback(null);
    server.close();
  }
});

test("only cancellations are left out of reports", () => {
  assert.equal(isCancellation(new DOMException("Extension UI cancelled by Stop", "AbortError")), true);
  assert.equal(isCancellation(new Error("aborted")), false);
  assert.equal(isCancellation(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })), false);
  assert.equal(isCancellation("aborted"), false);
  assert.equal(isCancellation(new TypeError("fetch failed")), false);
});
