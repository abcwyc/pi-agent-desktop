import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { handleExternalLinkClick } = await jiti.import("./desktop-native.ts");

test("a link the shell refuses reaches the caller instead of an unhandled rejection", async () => {
  const previous = globalThis.window;
  // open_external_url rejects with a plain string (src-tauri/src/lib.rs).
  const internals = { invoke: async () => { throw "invalid port number"; } };
  globalThis.window = { __TAURI__: {}, __TAURI_INTERNALS__: internals };
  try {
    let prevented = false;
    const event = {
      preventDefault() { prevented = true; },
      defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
    };
    const error = await new Promise((resolve) => handleExternalLinkClick(event, "http://localhost:PORT", resolve));
    assert.equal(prevented, true);
    assert.equal(error, "invalid port number");
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
