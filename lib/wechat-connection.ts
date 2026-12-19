import type { ExtensionRunner } from "@earendil-works/pi-coding-agent";

export const WECHAT_SOURCE = "npm:@wechatbot/pi-agent";
export function isWechatSource(source: string) {
  return source === WECHAT_SOURCE || source.startsWith(WECHAT_SOURCE + "@");
}

// @wechatbot/pi-agent 0.3 reports progress through setStatus("wechat", …).
// After login that same field carries private message previews. Never return those.
export function wechatStatus(text?: string) {
  if (!text || text.startsWith("✗ Poll error:")) return null;
  const qr = /^⏳ Scan QR in WeChat… \((https?:\/\/\S{1,1800})\)$/.exec(text);
  if (qr) return { phase: "scan", qr: qr[1] } as const;
  if (text.startsWith("📱 Scanned —")) return { phase: "confirm" } as const;
  if (/^(⏳|🔄)/.test(text)) return { phase: "connecting" } as const;
  if (/^(⚠|✗)/.test(text)) return { phase: "warning" } as const;
  return { phase: "connected" } as const;
}

export type WechatConnection = NonNullable<ReturnType<typeof wechatStatus>> & { sessionId: string; chat: boolean; saved?: boolean };

export function wechatCommand(runner: ExtensionRunner) {
  return runner.getRegisteredCommands().find(c => c.name === "wechat" && isWechatSource(c.sourceInfo.source));
}

export async function runWechat(runner: ExtensionRunner, disconnect: boolean) {
  const command = wechatCommand(runner);
  if (!command) throw new Error("WeChat extension unavailable");
  const ctx = runner.createCommandContext();
  // The released plugin implements disconnect only in its /wechat picker.
  // Override only this invocation, preserving the SDK's lazy context getters.
  const ui = Object.create(ctx.ui, {
    select: { value: async (title: string, options: string[]) =>
      disconnect && title === "WeChat is connected" && options.includes("Disconnect") ? "Disconnect" : undefined },
  });
  await command.handler("", Object.create(ctx, { ui: { value: ui } }));
}
