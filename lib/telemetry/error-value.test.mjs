import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { describeErrorValue, errorMessageWithCauses, MAX_ERROR_CAUSES } = await jiti.import("./error-value.ts");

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
