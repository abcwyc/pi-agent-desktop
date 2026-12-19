import { randomUUID } from "node:crypto";
import { realpath, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { isChatWorkspacePath } from "@/lib/chat-workspace";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { samePath } from "@/lib/paths";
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
  return connections.length || !moving ? connections : [moving];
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
    if (body?.action === "disconnect") {
      if (typeof body.sessionId !== "string" || !body.sessionId) return error(400);
      const session = getLiveRpcSession(body.sessionId);
      const phase = session?.wechatConnection()?.phase;
      if (!session || session.wechatMoving || (phase !== "connected" && phase !== "warning")) return error(409);
      // Reserve the connection until logout finishes. /new uses the same
      // stop command but needs the saved login to start its replacement.
      session.wechatMoving = true;
      try {
        await session.setWechatConnected(false);
        // @wechatbot/pi-agent uses SDK FileStorage's default OS home, even
        // when Pi's own home is overridden. Delete only STORAGE_KEYS.CREDENTIALS.
        const home = homedir();
        try {
          await rm(join(home, ".wechatbot", "credentials.json"), { force: true });
        } catch {
          return Response.json({ success: false, error: "credentials_not_removed" }, { status: 500 });
        }
      } finally {
        session.wechatMoving = false;
      }
      return Response.json({ success: true, sessionId: session.sessionId });
    }
    if (body?.action !== "connect" || body.sessionId !== undefined ||
      typeof body.projectRoot !== "string" || !isAbsolute(body.projectRoot)) return error(400);
    const cwd = resolve(body.projectRoot);
    const roots = await getAllowedFileRoots();
    // Require a known root, not just any readable descendant or a chat folder.
    if (![...roots].some(root => samePath(root, cwd)) || !isExistingFilePathAllowed(cwd, roots)
      || isChatWorkspacePath(cwd) || isChatWorkspacePath(await realpath(cwd)) || !(await stat(cwd)).isDirectory()) {
      return error(403);
    }
    if (activeConnections().length) return error(409);
    const { session } = await startRpcSession(`__new__${randomUUID()}`, "", cwd);
    await session.waitUntilReady();
    if (!session.isAlive() || session.isRunning() || activeConnections().length) return error(409);
    await session.connectNewWechatSession();
    return Response.json({ success: true, sessionId: session.sessionId });
  } catch {
    return error(500);
  }
}
