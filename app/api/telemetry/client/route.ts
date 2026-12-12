import { NextResponse } from "next/server";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { isValidUsageName } from "@/lib/telemetry/sanitize";
import { recordError, recordUsage, telemetryEnabledNow } from "@/lib/telemetry/store";

export const dynamic = "force-dynamic";

const MAX_USAGE_NAMES = 50;
const MAX_COUNT_PER_BATCH = 100;
const MAX_ERRORS = 10;

/**
 * The page's share of "Send error reports and usage data": feature counts it
 * batches (lib/telemetry/client.ts) and errors it did not catch. Both are
 * scrubbed and kept by lib/telemetry/store.ts like the server's own.
 */
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  let body: { usage?: unknown; errors?: unknown };
  try {
    body = await req.json() as { usage?: unknown; errors?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!telemetryEnabledNow()) return new NextResponse(null, { status: 204 });

  if (body.usage && typeof body.usage === "object" && !Array.isArray(body.usage)) {
    for (const [name, count] of Object.entries(body.usage).slice(0, MAX_USAGE_NAMES)) {
      if (!isValidUsageName(name) || typeof count !== "number" || !Number.isFinite(count) || count <= 0) continue;
      recordUsage(`ui.${name}`.slice(0, 64), Math.min(Math.floor(count), MAX_COUNT_PER_BATCH));
    }
  }
  if (Array.isArray(body.errors)) {
    for (const error of body.errors.slice(0, MAX_ERRORS)) {
      if (!error || typeof error !== "object") continue;
      const { kind, message, stack, where } = error as Record<string, unknown>;
      recordError({ source: "client", kind, message, stack, where });
    }
  }
  return new NextResponse(null, { status: 204 });
}
