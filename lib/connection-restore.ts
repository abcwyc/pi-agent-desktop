import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { connectionProject, resumeConnectionSession } from "./connection-project";
import { savedConnection } from "./connection-store";
import { startFeishu } from "./feishu-bridge";
import { serializeByKey } from "./key-serializer";
import { isNetworkExposedServer } from "./remote-access";

const management = Symbol.for("pi-web.wechat.management");
export function manageWechat<T>(operation: () => Promise<T>) {
  return serializeByKey(management, "wechat", operation);
}

export const wechatCredentialsPath = () => join(homedir(), ".wechatbot", "credentials.json");

async function restoreWechat() {
  const saved = savedConnection("wechat");
  if (!saved || !existsSync(wechatCredentialsPath())) return;
  for (const session of globalThis.__piSessions?.values() ?? []) {
    if (session.wechatMoving || (session.isAlive() && session.wechatConnection())) return;
  }
  const cwd = await connectionProject(saved.cwd);
  if (!cwd) return;
  const session = await resumeConnectionSession(cwd, saved.sessionId);
  if (!session.wechatConnection()) await session.connectNewWechatSession(true);
}

let wechatRestore: Promise<void> | undefined;

// Never wait for one provider's network or QR interaction to start the other.
// A failed attempt leaves the binding intact for the next retry.
export async function restoreConnections() {
  if (isNetworkExposedServer()) return;
  // QR confirmation can take longer than the retry interval.
  wechatRestore ??= manageWechat(restoreWechat).finally(() => { wechatRestore = undefined; });
  await Promise.allSettled([startFeishu(), wechatRestore]);
}

declare global {
  var __piConnectionRestore: NodeJS.Timeout | undefined;
}

export function startConnectionRestore() {
  if (globalThis.__piConnectionRestore || isNetworkExposedServer()) return;
  void restoreConnections();
  globalThis.__piConnectionRestore = setInterval(() => void restoreConnections(), 60_000);
  globalThis.__piConnectionRestore.unref();
}
