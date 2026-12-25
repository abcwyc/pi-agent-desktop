/**
 * PDF, Excel and Word files attached to a chat (client-safe part).
 *
 * The server turns the file into text files (lib/document-text.ts) and keeps both the
 * original and the text in the chat's folder, under `attachments/<key>/`. The message
 * itself carries an ordinary `<attached_file>` block: a header that names those files, then
 * the text, or only its beginning when it is long, which the model continues with `read`
 * and `grep`. The header is also how the server knows, when the message is sent, which
 * staged files to put in the folder, so queued, restored and retried messages need no
 * bookkeeping of their own.
 */

export type ChatDocumentKind = "pdf" | "xlsx" | "docx";

export const CHAT_DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
/** A document whose text is at most this long goes into the message whole. */
export const CHAT_DOCUMENT_INLINE_CHARS = 32 * 1024;
/** What a longer one shows of itself. */
export const CHAT_DOCUMENT_PREVIEW_CHARS = 8 * 1024;
/** A legacy chat has no folder to keep the full text in, so the message holds up to this much or nothing. */
export const CHAT_DOCUMENT_NO_FOLDER_CHARS = 80 * 1024;

const MIME_KINDS: Record<string, ChatDocumentKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};
const KIND_LABELS: Record<ChatDocumentKind, string> = { pdf: "PDF", xlsx: "Excel workbook", docx: "Word document" };

export function chatDocumentKind(file: { name: string; type?: string }): ChatDocumentKind | null {
  const extension = /\.(pdf|xlsx|docx)$/i.exec(file.name)?.[1]?.toLowerCase();
  return (extension as ChatDocumentKind | undefined) ?? MIME_KINDS[file.type ?? ""] ?? null;
}

export const CHAT_DOCUMENT_REASONS = ["no-text", "password", "damaged", "too-large", "timeout", "failed"] as const;
export type ChatDocumentFailure = (typeof CHAT_DOCUMENT_REASONS)[number];

export interface ChatDocumentTextFile {
  name: string;
  /** Excel only: the sheet this file holds. */
  sheet?: string;
  rows?: number;
  hidden?: boolean;
}

/** What the server answers for one uploaded document. */
export interface ChatDocument {
  key: string;
  kind: ChatDocumentKind;
  /** File name of the original inside `attachments/<key>/`. */
  name: string;
  files: ChatDocumentTextFile[];
  pages?: number;
  emptyPages?: number;
  sheets?: number;
  missingFormulas?: number;
  truncated?: boolean;
  /** The text, or its beginning. */
  text: string;
  /** Whether `text` is all of it. */
  complete: boolean;
}

const MAX_LISTED_FILES = 30;
const KEY_PATTERN = /^\[(?:PDF|Excel workbook|Word document)[^\n]*?\. Original: attachments\/([0-9a-f]{16})\//;

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** The body of the `<attached_file>` block for a document; without a folder it names no files. */
export function chatDocumentBlockText(document: ChatDocument, hasFolder = true): string {
  const size = document.pages ? `, ${plural(document.pages, "page")}` : document.sheets ? `, ${plural(document.sheets, "sheet")}` : "";
  const directory = `attachments/${document.key}`;
  const listed = document.files.slice(0, MAX_LISTED_FILES).map((file) => `${directory}/${file.name}`);
  if (document.files.length > listed.length) listed.push(`and ${document.files.length - listed.length} more in ${directory}`);
  const notes = [
    document.emptyPages ? `${plural(document.emptyPages, "page")} had no readable text (probably scanned images)` : "",
    document.missingFormulas ? `${plural(document.missingFormulas, "formula")} had no saved result and appear as =formula` : "",
    document.files.some((file) => file.hidden)
      ? `hidden sheets: ${document.files.filter((file) => file.hidden).map((file) => file.sheet).join(", ")}`
      : "",
    document.truncated ? "the document was too long to extract completely" : "",
  ].filter(Boolean);
  return [
    ...(hasFolder
      ? [`[${KIND_LABELS[document.kind]}${size}. Original: ${directory}/${document.name}]`, `[Full text: ${listed.join("; ")}]`]
      : [`[${KIND_LABELS[document.kind]}${size}]`]),
    ...(notes.length ? [`[Note: ${notes.join("; ")}]`] : []),
    ...(document.complete ? [] : ["[Below is only the beginning. Use read or grep on the full text for the rest.]"]),
    "",
    document.text,
  ].join("\n");
}

/** The folder key a block's header names, or null for an ordinary attached file. */
export function chatDocumentKey(blockText: string): string | null {
  return KEY_PATTERN.exec(blockText)?.[1] ?? null;
}

export interface ChatDocumentInfo {
  kind: ChatDocumentKind;
  /** Pages of a PDF, sheets of a workbook. */
  count?: number;
  emptyPages?: number;
}

/** What a block's header says about its document, for display; null for an ordinary attached file. */
export function chatDocumentInfo(name: string, blockText: string): ChatDocumentInfo | null {
  const kind = chatDocumentKind({ name });
  if (!kind) return null;
  const end = blockText.indexOf("\n\n");
  const header = end < 0 ? blockText : blockText.slice(0, end);
  if (!header.startsWith(`[${KIND_LABELS[kind]}`)) return null;
  const count = /^\[[^,.\]]+, (\d+) (?:page|sheet)s?[.\]]/.exec(header)?.[1];
  const emptyPages = /^\[Note: (\d+) pages? had no readable text/m.exec(header)?.[1];
  return {
    kind,
    ...(count ? { count: Number(count) } : {}),
    ...(emptyPages ? { emptyPages: Number(emptyPages) } : {}),
  };
}

export class ChatDocumentError extends Error {
  constructor(readonly reason: ChatDocumentFailure) {
    super(reason);
  }
}

/** Upload a document and get the text to attach; throws `ChatDocumentError` with the reason. */
export async function readChatDocument(file: File, hasFolder = true, signal?: AbortSignal): Promise<string> {
  const response = await fetch("/api/chat-attachments/documents", {
    method: "POST",
    // A name can hold any character, which a header cannot; and it stays out of the URL.
    headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Type": file.type, "X-Chat-Folder": hasFolder ? "1" : "0" },
    body: file,
    signal,
  });
  const data = await response.json().catch(() => ({})) as { document?: ChatDocument; error?: unknown };
  if (response.ok && data.document) return chatDocumentBlockText(data.document, hasFolder);
  const reason = CHAT_DOCUMENT_REASONS.find((known) => known === data.error);
  throw new ChatDocumentError(reason ?? "failed");
}
