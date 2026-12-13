import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { takeDesktopApiToken, isDesktopServer } = await jiti.import("./desktop-server-token.ts");

test("the desktop token leaves the environment on first read and stays readable", () => {
  const env = { PI_DESKTOP_API_TOKEN: ` ${"a".repeat(48)} `, PATH: "/usr/bin" };
  assert.equal(takeDesktopApiToken(env), "a".repeat(48));
  assert.equal("PI_DESKTOP_API_TOKEN" in env, false, "a subprocess started from this env no longer inherits it");
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(takeDesktopApiToken({}), "a".repeat(48), "later reads come from memory");
  assert.equal(isDesktopServer({}), true);
});

test("a token set again replaces the one held", () => {
  const env = { PI_DESKTOP_API_TOKEN: "b".repeat(48) };
  assert.equal(takeDesktopApiToken(env), "b".repeat(48));
  assert.equal("PI_DESKTOP_API_TOKEN" in env, false);
});
