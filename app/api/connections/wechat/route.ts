import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { forgetConnection, savedConnection } from "@/lib/connection-store";
import { manageWechat, wechatCredentialsPath } from "@/lib/connection-restore";
import { connectionProject } from "@/lib/connection-project";
import { isLocalRequest } from "@/lib/remote-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { getLiveRpcSession, startRpcSession } from "@/lib/rpc-manager";
import type { WechatConnection } from "@/lib/wechat-connection";

function activeConnections() {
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
  if (connections.length) return connections;
  if (moving) return [moving];
  const saved = savedConnection("wechat");
  return saved ? [{ sessionId: saved.sessionId, chat: false, phase: "warning", saved: true }] : [];
}

function error(status: number) {
  return Response.json({ success: false }, { status });
}

export function GET(req: Request) {
  if (!isApiRequestAllowed(req) || !isLocalRequest(req)) return error(403);
  return Response.json(activeConnections(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req) || !isLocalRequest(req)) return error(403);
  if (!hasJsonContentType(req)) return error(415);
  const body = await req.json().catch(() => null);
  try {
    return await manageWechat(() => changeConnection(body));
  } catch {
    return error(500);
  }
}

async function changeConnection(body: { action?: string; sessionId?: string; projectRoot?: string } | null) {
  if (body?.action === "disconnect") {
    if (typeof body.sessionId !== "string" || !body.sessionId) return error(400);
    const session = getLiveRpcSession(body.sessionId);
    const phase = session?.wechatConnection()?.phase;
    const saved = savedConnection("wechat");
    if (session?.wechatMoving || (phase ? phase !== "connected" && phase !== "warning"
      : saved?.sessionId !== body.sessionId)) return error(409);
    // Reserve the connection until logout finishes. /new uses the same
    // stop command but needs the saved login to start its replacement.
    if (session) session.wechatMoving = true;
    try {
      if (session && phase) await session.setWechatConnected(false);
      // @wechatbot/pi-agent uses SDK FileStorage's default OS home, even
      // when Pi's own home is overridden. Delete only STORAGE_KEYS.CREDENTIALS.
      try {
        await rm(wechatCredentialsPath(), { force: true });
        forgetConnection("wechat");
      } catch {
        return Response.json({ success: false, error: "credentials_not_removed" }, { status: 500 });
      }
    } finally {
      if (session) session.wechatMoving = false;
    }
    return Response.json({ success: true, sessionId: body.sessionId });
  }
  if (body?.action !== "connect" || body.sessionId !== undefined ||
    typeof body.projectRoot !== "string" || !isAbsolute(body.projectRoot)) return error(400);
  const cwd = await connectionProject(body.projectRoot);
  if (!cwd) return error(403);
  if (activeConnections().length) return error(409);
  const { session } = await startRpcSession(`__new__${randomUUID()}`, "", cwd);
  await session.waitUntilReady();
  if (!session.isAlive() || session.isRunning() || activeConnections().length) return error(409);
  await session.connectNewWechatSession();
  return Response.json({ success: true, sessionId: session.sessionId });
}
