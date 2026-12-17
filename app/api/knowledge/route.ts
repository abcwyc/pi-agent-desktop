import { connectKnowledge, KnowledgeError, overview, resetKnowledgeConnection, runKnowledgeAction } from "@/lib/knowledge";
import { isLocalRequest } from "@/lib/remote-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { sanitizeErrorMessage } from "@/lib/telemetry/sanitize";
import { userHome } from "@/lib/user-home";

function failure(error: string, status: number, detail?: string) {
  return Response.json({ error, detail }, { status });
}

async function handle(request: Request) {
  if (!isApiRequestAllowed(request) || !isLocalRequest(request)) return failure("local", 403);
  try {
    if (request.method === "GET") {
      return Response.json(await overview(await connectKnowledge(), request.signal), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (!hasJsonContentType(request)) return failure("invalid", 415);
    const body = await request.json().catch(() => null);
    if (!body || typeof body.action !== "string") return failure("invalid", 400);
    const { client } = await connectKnowledge();
    return Response.json(await runKnowledgeAction(client, body, request.signal));
  } catch (error) {
    if (error instanceof KnowledgeError) return failure(error.message, 400);
    // A stopped daemon will be ensured by the next request. Never replay writes.
    resetKnowledgeConnection();
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Windows security command failed")) return failure("permissions", 500);
    if (/daemon process .* exited before becoming ready/i.test(message)) return failure("runtime", 500);
    return failure("failed", 500, sanitizeErrorMessage(message, { homes: [userHome()] }));
  }
}

export const GET = handle;
export const POST = handle;
