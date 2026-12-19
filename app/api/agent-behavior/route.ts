import { NextResponse } from "next/server";
import { applyAgentBehaviorChange, parseAgentBehaviorChange, readAgentBehavior } from "@/lib/agent-behavior-settings";
import { getGlobalSettingsPath, readGlobalSettings, updateGlobalSettings } from "@/lib/global-settings-file";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { reloadLiveSessionSettings } from "@/lib/rpc-manager";

export const dynamic = "force-dynamic";

// Auto-compaction, auto-retry and the two queue delivery modes in the global
// settings.json (#333). A project's .pi/settings.json still overrides each, as in pi.

function errorResponse(error: unknown) {
  return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
}

export async function GET() {
  try {
    return NextResponse.json(await readGlobalSettings(getGlobalSettingsPath(), readAgentBehavior));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Takes any subset of the settings; answers with all four as saved. */
export async function PUT(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const change = parseAgentBehaviorChange(body);
  if (!change) {
    return NextResponse.json({ error: "Send autoCompaction or autoRetry (boolean), steeringMode or followUpMode (\"all\" | \"one-at-a-time\")" }, { status: 400 });
  }
  try {
    const saved = await updateGlobalSettings(getGlobalSettingsPath(), (settings) => {
      applyAgentBehaviorChange(settings, change);
      return readAgentBehavior(settings);
    });
    await reloadLiveSessionSettings();
    return NextResponse.json(saved);
  } catch (error) {
    return errorResponse(error);
  }
}
