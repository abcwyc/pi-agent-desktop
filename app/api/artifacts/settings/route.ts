import { NextResponse } from "next/server";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { isArtifactsPromptEnabled, isAutoOpenArtifactsEnabled, updatePiWebSettings, writeArtifactsPromptEnabled } from "@/lib/artifact-settings";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const autoOpen = new URL(req.url).searchParams.get("setting") === "autoOpen";
  return NextResponse.json({ enabled: autoOpen ? isAutoOpenArtifactsEnabled() : isArtifactsPromptEnabled() });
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
    if (new URL(req.url).searchParams.get("setting") === "autoOpen") {
      updatePiWebSettings({ autoOpenArtifacts: body.enabled });
      return NextResponse.json({ enabled: body.enabled });
    }
    return NextResponse.json({ enabled: writeArtifactsPromptEnabled(body.enabled) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
