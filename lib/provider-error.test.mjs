import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { classifyProviderError, isMissingModelCredentials, planFailedTurnRetry } = await jiti.import("./provider-error.ts");

test("provider errors map to what the user can do about them", () => {
  for (const [error, kind] of [
    ["429 rate_limit_error: Too many requests", "rateLimit"],
    ["429 You exceeded your current quota, please check your plan and billing details", "quota"],
    ["402 Insufficient Balance", "quota"],
    ["401 Incorrect API key provided", "auth"],
    ["403 permission_denied", "auth"],
    ["OpenAI API error (403): <html>request forbidden</html>", "auth"],
    ["OpenAI API error (502): upstream", "overloaded"],
    ["404 The model `gpt-9` does not exist or you do not have access to it", "model"],
    ["529 overloaded_error: Overloaded", "overloaded"],
    ["503 Service Unavailable", "overloaded"],
    ["fetch failed", "network"],
    ["connect ECONNREFUSED 127.0.0.1:11434", "network"],
    ["400 messages: roles must alternate", "unknown"],
    ["Unknown provider error", "unknown"],
  ]) assert.equal(classifyProviderError(error), kind, error);
});

test("pi's terminal wording for a missing model is recognised, other failures are not", () => {
  assert.ok(isMissingModelCredentials("No API key found for the selected model.\n\nUse /login to log in"));
  assert.ok(isMissingModelCredentials("No model selected.\n\nUse /login"));
  assert.ok(!isMissingModelCredentials("The session has closed"));
});

const user = { role: "user", content: "analyse this" };
const failed = { role: "assistant", content: [], stopReason: "error", errorMessage: "429" };

test("a failed turn that ran no tool resends its own message, past the automatic attempts", () => {
  assert.deepEqual(planFailedTurnRetry([user, failed, failed]), { kind: "resend", index: 0, message: user });
});

test("a failed turn that already ran a tool continues instead of doing the work twice", () => {
  const call = { role: "assistant", content: [{ type: "toolCall" }], stopReason: "toolUse" };
  assert.deepEqual(planFailedTurnRetry([user, call, { role: "toolResult", content: [] }, failed]), { kind: "continue" });
});

test("only a failed last reply can be retried", () => {
  assert.equal(planFailedTurnRetry([user, failed, user]), null);
  assert.equal(planFailedTurnRetry([user, { role: "assistant", content: [], stopReason: "stop" }]), null);
  assert.equal(planFailedTurnRetry([]), null);
});
