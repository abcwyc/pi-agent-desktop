import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { wechatStatus, runWechat, WECHAT_SOURCE } = await createJiti(import.meta.url).import("./wechat-connection.ts");

test("WeChat exposes the login QR only during scanning, never message previews", () => {
  assert.equal(wechatStatus(), null);
  assert.deepEqual(wechatStatus("⏳ Connecting…"), { phase: "connecting" });
  assert.deepEqual(wechatStatus("⏳ Scan QR in WeChat… (https://example.org/qr?a=1)"), { phase: "scan", qr: "https://example.org/qr?a=1" });
  assert.deepEqual(wechatStatus("📱 Scanned — confirm in WeChat…"), { phase: "confirm" });
  for (const text of ["✓ WeChat: private-id", "📱 private message", "✓ Replied to WeChat"]) {
    assert.deepEqual(wechatStatus(text), { phase: "connected" });
  }
  assert.deepEqual(wechatStatus("⚠ Session expired — re-login…"), { phase: "warning" });
  assert.equal(wechatStatus("✗ Poll error: stopped"), null);
});

test("only the npm plugin receives the command and only its disconnect picker is answered", async () => {
  const ctx = { ui: { select: () => assert.fail() }, get cwd() { throw Error("lazy"); } };
  const commands = [{ name: "wechat", sourceInfo: { source: "local" }, handler: () => assert.fail() }];
  const runner = { getRegisteredCommands: () => commands, createCommandContext: () => ctx };
  await assert.rejects(runWechat(runner, false), /unavailable/);
  let answer;
  commands.push({
    name: "wechat", sourceInfo: { source: WECHAT_SOURCE + "@0.3.0" },
    async handler(_, command) {
      assert.equal(await command.ui.select("Other", ["Disconnect"]), undefined);
      answer = await command.ui.select("WeChat is connected", ["Reconnect", "Disconnect", "Status", "Cancel"]);
    },
  });
  await runWechat(runner, false);
  assert.equal(answer, undefined);
  await runWechat(runner, true);
  assert.equal(answer, "Disconnect");
});
