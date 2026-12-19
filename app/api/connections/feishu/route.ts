import { isLocalRequest } from "@/lib/remote-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { connectionProject } from "@/lib/connection-project";
import { feishuStatus, startFeishu, stopFeishu } from "@/lib/feishu-bridge";

function failure(status: number) {
  return Response.json({ success: false }, { status });
}

export async function GET(req: Request) {
  if (!isApiRequestAllowed(req) || !isLocalRequest(req)) return failure(403);
  try {
    return Response.json(await feishuStatus(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return failure(500);
  }
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req) || !isLocalRequest(req)) return failure(403);
  if (!hasJsonContentType(req)) return failure(415);
  try {
    const body = await req.json().catch(() => null);
    if (body?.action === "disconnect") {
      await stopFeishu(true);
      return Response.json({ success: true });
    }
    if (body?.action !== "connect" || typeof body.projectRoot !== "string" || body.sessionId !== undefined) return failure(400);
    const cwd = await connectionProject(body.projectRoot);
    if (!cwd) return failure(403);
    const { appId, appSecret, domain, method } = body;
    if (method !== "qr" && method !== "manual") return failure(400);
    if (method === "manual" && (typeof appId !== "string" || !/^cli_[A-Za-z0-9_-]{1,100}$/.test(appId)
      || typeof appSecret !== "string" || !appSecret.trim() || appSecret.length > 512
      || (domain !== "feishu" && domain !== "lark"))) return failure(400);
    if (!await startFeishu(cwd, method === "qr" ? undefined : { appId, appSecret, domain })) return failure(409);
    return Response.json({ success: true }, { status: 202 });
  } catch {
    // Never return provider errors: they can contain request headers or secrets.
    return failure(500);
  }
}
