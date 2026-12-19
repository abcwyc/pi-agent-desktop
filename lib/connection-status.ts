import { hasSavedConnection } from "./connection-store";
import type { FeishuStatus } from "./feishu-connection";
import type { WechatConnection } from "./wechat-connection";

export function liveWechatConnections(): WechatConnection[] {
  const connections: WechatConnection[] = [];
  let moving: WechatConnection | undefined;
  for (const session of globalThis.__piSessions?.values() ?? []) {
    if (session.wechatMoving) {
      moving = { sessionId: session.sessionId, chat: session.isChat(), phase: "connecting" };
      continue;
    }
    const status = session.isAlive() && session.wechatConnection?.();
    if (status) connections.push({ sessionId: session.sessionId, chat: session.isChat(), ...status });
  }
  return !connections.length && moving ? [moving] : connections;
}

export function feishuPhase(saved: boolean): FeishuStatus["phase"] {
  const bridge = globalThis.__piFeishuBridge;
  const phase = bridge?.phase ?? (saved ? "warning" : "offline");
  const state = bridge?.transport?.wsClient?.getConnectionStatus?.().state;
  return phase !== "connected" || !state || state === "connected" ? phase
    : state === "connecting" ? "connecting" : "warning";
}

export interface ConnectionPhases {
  feishu: FeishuStatus["phase"] | "retrying";
  wechat: WechatConnection["phase"] | "offline" | "retrying";
}

// Only phases belong on the shared stream. No login URLs, message previews,
// project names, session IDs or credentials, even during QR authorization.
export function connectionPhases(): ConnectionPhases {
  const saved = hasSavedConnection("feishu");
  const feishu = feishuPhase(saved);
  const wechat = liveWechatConnections()[0];
  return {
    feishu: saved && (feishu === "warning" || feishu === "failed") ? "retrying" : feishu,
    wechat: wechat?.phase ?? (hasSavedConnection("wechat") ? "retrying" : "offline"),
  };
}
