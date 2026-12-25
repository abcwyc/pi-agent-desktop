import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { splitAttachedFiles } from "./chat-attachments";
import {
  CHAT_DOCUMENT_INLINE_CHARS,
  CHAT_DOCUMENT_NO_FOLDER_CHARS,
  CHAT_DOCUMENT_PREVIEW_CHARS,
  chatDocumentKey,
  type ChatDocument,
  type ChatDocumentFailure,
  type ChatDocumentKind,
} from "./chat-documents";
import { checkDownloadName } from "./chat-file-access";
import { extractDocumentText, type DocumentTextResult } from "./document-text";

/**
 * Where an attached document waits between being picked and being sent. A new chat has no
 * folder yet when a file is attached, and a session made early for it can be evicted before
 * the message is sent, so the original and its text are staged under Pi Web's own directory
 * and copied into the chat's folder when the message goes out.
 */

const STAGING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_NAME_BYTES = 100;
const ATTACHMENTS_DIRNAME = "attachments";

export function chatDocumentStagingDir(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web", "attachment-staging");
}

/** A safe name for the original, short enough for the sheet names appended to it. */
export function chatDocumentFileName(raw: string, kind: ChatDocumentKind): string {
  const base = raw.normalize("NFC").split(/[\\/]/).pop() ?? "";
  const extension = `.${kind}`;
  const stem = extname(base).toLowerCase() === extension ? base.slice(0, -extension.length) : base;
  let short = "";
  // `;` and `]` delimit names in the message header.
  for (const char of stem.replace(/[\x00-\x1f<>:"|?*;[\]]+/g, "_").replace(/^[. ]+|[. ]+$/g, "")) {
    if (Buffer.byteLength(short + char) > MAX_NAME_BYTES) break;
    short += char;
  }
  const name = `${short.trimEnd() || "document"}${extension}`;
  return checkDownloadName(name).ok ? name : `document${extension}`;
}

async function pruneStaging(staging: string, now: number): Promise<void> {
  for (const name of await readdir(staging).catch(() => [])) {
    const path = join(staging, name);
    const info = await stat(path).catch(() => null);
    if (info && now - info.mtimeMs > STAGING_TTL_MS) await rm(path, { recursive: true, force: true });
  }
}

async function describe(
  directory: string,
  key: string,
  name: string,
  result: Extract<DocumentTextResult, { ok: true }>,
  inlineChars: number,
): Promise<ChatDocument> {
  let text = "";
  let complete = true;
  for (const file of result.files) {
    if (text.length > inlineChars) {
      complete = false;
      break;
    }
    const heading = file.sheet === undefined ? "" : `--- sheet: ${file.sheet}${file.hidden ? " (hidden)" : ""} ---\n`;
    text += `${heading}${await readFile(join(directory, file.name), "utf8")}\n`;
  }
  text = text.trimEnd();
  if (!complete || text.length > inlineChars) {
    complete = false;
    // Never half of a surrogate pair.
    text = text.slice(0, CHAT_DOCUMENT_PREVIEW_CHARS).replace(/[\uD800-\uDBFF]$/, "");
  }
  return { ...result, key, name, text, complete };
}

/** Extract a document and stage it; the same file attached again is answered from the stage. */
export async function stageChatDocument(
  data: Uint8Array,
  rawName: string,
  kind: ChatDocumentKind,
  options: { agentDir?: string; now?: number; packageRoot?: string; hasFolder?: boolean } = {},
): Promise<{ ok: true; document: ChatDocument } | { ok: false; reason: ChatDocumentFailure }> {
  const staging = chatDocumentStagingDir(options.agentDir);
  const inlineChars = options.hasFolder === false ? CHAT_DOCUMENT_NO_FOLDER_CHARS : CHAT_DOCUMENT_INLINE_CHARS;
  const answer = (document: ChatDocument) => (
    options.hasFolder === false && !document.complete
      ? { ok: false as const, reason: "too-large" as const }
      : { ok: true as const, document }
  );
  const now = options.now ?? Date.now();
  await mkdir(staging, { recursive: true, mode: 0o700 });
  await pruneStaging(staging, now);

  const name = chatDocumentFileName(rawName, kind);
  const key = createHash("sha256").update(name).update("\0").update(data).digest("hex").slice(0, 16);
  const directory = join(staging, key);
  const manifest = join(staging, `${key}.json`);
  try {
    const result = JSON.parse(await readFile(manifest, "utf8")) as Extract<DocumentTextResult, { ok: true }>;
    const document = await describe(directory, key, name, result, inlineChars);
    const touched = new Date(now);
    await Promise.all([utimes(directory, touched, touched), utimes(manifest, touched, touched)]);
    return answer(document);
  } catch {
    // Not staged yet, or only partly.
  }

  const working = join(staging, `.${key}-${randomUUID()}`);
  try {
    await mkdir(working, { mode: 0o700 });
    await writeFile(join(working, name), data, { mode: 0o600 });
    const result = await extractDocumentText(join(working, name), working, name, kind, { packageRoot: options.packageRoot });
    if (!result.ok) return result;
    await rm(directory, { recursive: true, force: true });
    await rename(working, directory);
    await writeFile(manifest, JSON.stringify(result), { mode: 0o600 });
    return answer(await describe(directory, key, name, result, inlineChars));
  } finally {
    await rm(working, { recursive: true, force: true });
  }
}

/**
 * Put the documents a message names into the chat's folder. Safe to repeat: a document that
 * is already there is left alone. Unlike the copy of a text file, a missing one refuses the
 * message, because the message sends the model to these files.
 */
export function claimChatDocuments(folder: string, message: string, agentDir = getAgentDir()): void {
  for (const file of splitAttachedFiles(message).files) {
    const key = chatDocumentKey(file.text);
    if (!key) continue;
    if (!keepChatDocument(folder, key, agentDir)) {
      throw new Error(`"${file.name}" is no longer available. Remove it and attach the file again.`);
    }
  }
}

/** Copy one staged document into the chat's folder, unless it is there; false when the stage no longer has it. */
export function keepChatDocument(folder: string, key: string, agentDir = getAgentDir()): boolean {
  const attachments = join(folder, ATTACHMENTS_DIRNAME);
  const target = join(attachments, key);
  if (existsSync(target)) return true;
  const staged = join(chatDocumentStagingDir(agentDir), key);
  if (!existsSync(staged)) return false;
  mkdirSync(attachments, { recursive: true });
  const partial = join(attachments, `.${key}-${randomUUID()}`);
  try {
    cpSync(staged, partial, { recursive: true });
    renameSync(partial, target);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return true;
}
