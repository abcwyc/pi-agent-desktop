import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getPiWebSettingsPath } from "@/lib/artifact-settings";
import { writePrivateFileAtomicSync } from "@/lib/atomic-file";
import { DEFAULT_BACKGROUND, isChatBackground } from "@/lib/chat-background";
import { isLocalRequest } from "@/lib/remote-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

// Keep local photos out of settings.json, which is read on every agent turn.
const file = () => join(dirname(getPiWebSettingsPath()), "chat-background.json");

export async function GET(req: Request) {
  if (!isLocalRequest(req) || !isApiRequestAllowed(req)) return new Response(null, { status: 403 });
  try {
    const path = file();
    const background = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : DEFAULT_BACKGROUND;
    if (!isChatBackground(background)) throw new Error("Invalid background");
    return Response.json(background, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 500 });
  }
}

export async function PUT(req: Request) {
  if (!isLocalRequest(req) || !isApiRequestAllowed(req)) return new Response(null, { status: 403 });
  if (!hasJsonContentType(req)) return new Response(null, { status: 415 });
  if (Number(req.headers.get("content-length")) > 2_001_000) return new Response(null, { status: 413 });
  const input = await req.json().catch(() => null);
  if (!isChatBackground(input)) return new Response(null, { status: 400 });
  const { mode, start, end, angle, strength, image } = input;
  try {
    const path = file();
    mkdirSync(dirname(path), { recursive: true });
    writePrivateFileAtomicSync(path, JSON.stringify({ mode, start, end, angle, strength, image }));
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 500 });
  }
}
