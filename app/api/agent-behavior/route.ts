import { behaviorChange } from "@/lib/agent-behavior";
import { behaviorDefaultsPath, globalBehavior, saveBehavior } from "@/lib/agent-behavior-settings";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    return Response.json(globalBehavior());
  } catch {
    return Response.json({ error: "Cannot read Agent settings" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!isApiRequestAllowed(request)) return new Response(null, { status: 403 });
  if (!hasJsonContentType(request)) return new Response(null, { status: 415 });
  const change = behaviorChange(await request.json().catch(() => null));
  if (!change) return new Response(null, { status: 400 });
  try {
    await saveBehavior(behaviorDefaultsPath(), change);
    return GET();
  } catch {
    return Response.json({ error: "Cannot write Agent settings" }, { status: 500 });
  }
}
