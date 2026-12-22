import assert from "node:assert/strict";
import test from "node:test";
import { contrast } from "../e2e/themes.mjs";

test("optimized translucent theme tokens composite like their rgba equivalents", () => {
  for (const [hex, rgba, text, canvas] of [
    ["#0000000b", `rgba(0,0,0,${11 / 255})`, "#1d1d20", "#f6f6f8"],
    ["#fff1", `rgba(255,255,255,${1 / 15})`, "#efeff3", "#19191a"],
    ["#AbC8", `rgba(170,187,204,${8 / 15})`, "#fff", "#000"],
  ]) {
    assert.equal(contrast(text, hex, canvas), contrast(text, rgba, canvas));
    assert.equal(contrast(hex, text, canvas), contrast(rgba, text, canvas));
  }
});

test("fully transparent and opaque hex colors retain their contrast endpoints", () => {
  assert.equal(contrast("#0000", "#fff", "#fff"), 1);
  assert.equal(contrast("#000", "#00000000", "#fff"), 21);
  assert.equal(contrast("#000f", "#ffffffff", "#000"), 21);
  assert.throws(() => contrast("#fffff", "#fff", "#fff"), /Unsupported color token/);
});
