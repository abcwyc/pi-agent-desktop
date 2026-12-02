// Property tests for the streaming reducer (#835: the first chunk rendered twice).
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const { INITIAL_STREAMING_STATE, streamReducer } = await createJiti(import.meta.url).import("./streaming-message.ts");

const chunk = fc.string({ maxLength: 8 });

function assistant(content) {
  return { role: "assistant", content, api: "x", provider: "x", model: "x", usage: {}, stopReason: "stop", timestamp: 0 };
}

for (const [kind, field] of [["text", "text"], ["thinking", "thinking"]]) {
  test(`${kind}: the block shows exactly the deltas, whatever the snapshot leaked`, () => {
    fc.assert(fc.property(fc.array(chunk, { minLength: 1, maxLength: 10 }), fc.nat(10), (deltas, leakCount) => {
      // The shared live `partial` may already hold any prefix of the deltas.
      const leaked = deltas.slice(0, Math.min(leakCount, deltas.length)).join("");
      let state = streamReducer(INITIAL_STREAMING_STATE, { type: "start" });
      state = streamReducer(state, { type: "snapshot", message: assistant([{ type: kind, [field]: leaked }]) });
      state = streamReducer(state, { type: "delta", event: { type: `${kind}_start`, contentIndex: 0 } });
      for (const delta of deltas) {
        state = streamReducer(state, { type: "delta", event: { type: `${kind}_delta`, contentIndex: 0, delta } });
      }
      assert.equal(state.streamingMessage.content[0][field], deltas.join(""));
      state = streamReducer(state, { type: "delta", event: { type: `${kind}_end`, contentIndex: 0, content: "final" } });
      assert.equal(state.streamingMessage.content[0][field], "final");
    }));
  });
}

test("tool call arguments are rebuilt from deltas only", () => {
  fc.assert(fc.property(fc.array(chunk, { minLength: 1, maxLength: 10 }), fc.nat(10), (deltas, leakCount) => {
    const leaked = deltas.slice(0, Math.min(leakCount, deltas.length)).join("");
    let state = streamReducer(INITIAL_STREAMING_STATE, { type: "start" });
    state = streamReducer(state, {
      type: "snapshot",
      message: assistant([{ type: "toolCall", id: "t1", name: "bash", arguments: {}, partialJson: leaked }]),
    });
    state = streamReducer(state, { type: "delta", event: { type: "toolcall_start", contentIndex: 0, id: "t1", toolName: "bash" } });
    for (const delta of deltas) {
      state = streamReducer(state, { type: "delta", event: { type: "toolcall_delta", contentIndex: 0, delta } });
    }
    assert.equal(state.streamingMessage.content[0].rawInput, deltas.join(""));
  }));
});

test("deltas for a missing or mistyped block leave the state untouched", () => {
  fc.assert(fc.property(fc.integer({ min: -3, max: 5 }), chunk, (contentIndex, delta) => {
    const state = streamReducer(INITIAL_STREAMING_STATE, { type: "snapshot", message: assistant([{ type: "thinking", thinking: "" }]) });
    const next = streamReducer(state, { type: "delta", event: { type: "text_delta", contentIndex, delta } });
    assert.equal(next, state);
  }));
});
