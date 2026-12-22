import { NextResponse } from "next/server";
import { parseArtifactFileInput, saveArtifactFile } from "@/lib/artifact-files";
import { parseJsonWithinLimit, RequestBodyTooLargeError } from "@/lib/bounded-form-data";
import { isFileManagerSupported, openInDefaultBrowser, revealInFileManager } from "@/lib/open-in-file-manager";
import { isLocalRequest } from "@/lib/remote-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 20 * 1024 * 1024;

/**
 * Saves an artifact as a file and opens it in the default browser, or selects
 * it in the file manager. The server picks the path, so a request can only
 * ever open what it just saved. Only from this machine: that is where the
 * window appears.
 */
export async function POST(request: Request) {
  if (!isApiRequestAllowed(request)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(request)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  if (!isLocalRequest(request)) {
    return NextResponse.json({ error: "remote" }, { status: 403 });
  }
  if (!isFileManagerSupported(process.platform)) {
    return NextResponse.json({ error: "unsupported-platform" }, { status: 403 });
  }
  try {
    const body = await parseJsonWithinLimit(request, MAX_BODY_BYTES) as { action?: unknown } | null;
    const input = parseArtifactFileInput(body);
    const action = body?.action;
    if (!input || (action !== "browser" && action !== "reveal")) {
      return NextResponse.json({ error: "Invalid artifact" }, { status: 400 });
    }
    // Anything else would go to whatever program the system runs that type with.
    if (action === "browser" && input.type !== "html") {
      return NextResponse.json({ error: "Only a page can be opened in the browser" }, { status: 400 });
    }
    const path = await saveArtifactFile(input);
    await (action === "browser" ? openInDefaultBrowser(path) : revealInFileManager(path));
    return NextResponse.json({ path });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: "Artifact is too large" }, { status: 413 });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
