import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getPiWebSettingsPath } from "@/lib/artifact-settings";
import { writePrivateFileAtomicSync } from "@/lib/atomic-file";
import { isPhraseList } from "@/lib/phrases";
import { isLocalRequest } from "@/lib/remote-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

const file = () => join(dirname(getPiWebSettingsPath()), "phrases.json");

export async function GET(req: Request) {
  if (!isLocalRequest(req) || !isApiRequestAllowed(req)) return new Response(null, { status: 403 });
  try {
    const path = file();
    const list = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
    if (!isPhraseList(list)) throw new Error("Invalid phrase list");
    return Response.json(list, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 500 });
  }
}

export async function PUT(req: Request) {
  if (!isLocalRequest(req) || !isApiRequestAllowed(req)) return new Response(null, { status: 403 });
  if (!hasJsonContentType(req)) return new Response(null, { status: 415 });
  const list = await req.json().catch(() => null);
  if (!isPhraseList(list)) return new Response(null, { status: 400 });
  try {
    const path = file();
    mkdirSync(dirname(path), { recursive: true });
    writePrivateFileAtomicSync(path, JSON.stringify(list.map(({ title, text }) => ({ title, text })), null, 2));
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 500 });
  }
}
