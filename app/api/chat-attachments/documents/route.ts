import { NextResponse } from "next/server";
import { RequestBodyTooLargeError, readRequestBytesWithinLimit } from "@/lib/bounded-form-data";
import { stageChatDocument } from "@/lib/chat-document-store";
import { CHAT_DOCUMENT_MAX_BYTES, chatDocumentKind } from "@/lib/chat-documents";
import { isApiRequestAllowed } from "@/lib/request-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/chat-attachments/documents: the body is one PDF, XLSX or DOCX file, its name is
 * in `X-File-Name` (URI-encoded). Extracts the text and stages the file until the message is
 * sent. `error` is one of CHAT_DOCUMENT_REASONS.
 */
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  let name: string;
  try {
    name = decodeURIComponent(req.headers.get("x-file-name") ?? "");
  } catch {
    name = "";
  }
  const kind = name ? chatDocumentKind({ name, type: req.headers.get("x-file-type") ?? undefined }) : null;
  if (!kind) return NextResponse.json({ error: "unsupported" }, { status: 415 });
  try {
    const data = await readRequestBytesWithinLimit(req, CHAT_DOCUMENT_MAX_BYTES);
    if (data.length === 0) return NextResponse.json({ error: "damaged" }, { status: 422 });
    const result = await stageChatDocument(data, name, kind, { hasFolder: req.headers.get("x-chat-folder") !== "0" });
    return result.ok
      ? NextResponse.json({ document: result.document })
      : NextResponse.json({ error: result.reason }, { status: 422 });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: "too-large" }, { status: 413 });
    }
    console.error("[pi-web] a document could not be attached:", error);
    return NextResponse.json({ error: "Could not store the document" }, { status: 500 });
  }
}
