import { NextResponse } from "next/server";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { readTelemetrySwitch, telemetryForcedOffReason, writeTelemetrySwitch } from "@/lib/telemetry/settings";
import { clearPendingTelemetry, forgetTelemetryEnabledCache } from "@/lib/telemetry/store";

export const dynamic = "force-dynamic";

function state(enabled: boolean) {
  const forcedOff = telemetryForcedOffReason();
  return { enabled: enabled && forcedOff === null, forcedOff };
}

export async function GET() {
  return NextResponse.json(state(readTelemetrySwitch()));
}

export async function PUT(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  try {
    const body = await req.json() as { enabled?: unknown };
    if (typeof body?.enabled !== "boolean") {
      return NextResponse.json({ error: "enabled must be a boolean" }, { status: 400 });
    }
    const enabled = writeTelemetrySwitch(body.enabled);
    forgetTelemetryEnabledCache();
    // Off means nothing that was waiting is sent later.
    if (!enabled) clearPendingTelemetry();
    return NextResponse.json(state(enabled));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
