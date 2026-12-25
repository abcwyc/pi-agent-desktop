import { open, stat } from "node:fs/promises";
import type { SessionInfo } from "./types";

const MAX_RESULTS = 30;
// Also what bounds a single line: a pasted image is megabytes of base64 on one line.
const MAX_FILE_BYTES = 64 * 1024 * 1024;
// Only a cold cache comes near this: the first search after a start.
const TIME_BUDGET_MS = 10_000;
// The newest sessions are searched whether or not the cache can hold them. Past these, a
// full cache ends the search: what it cannot keep would be read again on every keystroke.
const ALWAYS_SEARCHED = 500;
const CACHE_TEXT_CHARS = 32 * 1024 * 1024;
// Flat allowance per message for its objects, so many tiny messages count too.
const MESSAGE_OVERHEAD_CHARS = 64;

export interface SessionSearchResult {
  session: SessionInfo;
  entryId?: string;
  blockIndex: number;
  /** A title hit has no message entry to reveal. */
  titleMatch?: boolean;
  before: string;
  match: string;
  after: string;
}

export interface SessionSearchResponse {
  results: SessionSearchResult[];
  truncated: boolean;
}

/** The searchable text of one user or assistant message: its text blocks joined by "\n". */
interface SearchableMessage {
  entryId?: string;
  text: string;
  /** `[blockIndex, length]` of each joined text block, in order. */
  blocks: Array<[number, number]>;
}

/** What a search needs from one session file, kept while the file is unchanged. */
interface SearchableFile {
  size: number;
  mtimeMs: number;
  messages: SearchableMessage[];
  /** What the file counts for against CACHE_TEXT_CHARS. */
  chars: number;
}

declare global {
  var __piSessionSearchText: Map<string, SearchableFile> | undefined;
}

// Session files dwarf their message text (tool output, images): 520 MB of
// sessions hold about 3.5 M characters of user and assistant text. Searching
// re-read and re-parsed every file each time, about a second per query; the
// extracted text is kept per file instead, keyed by size and mtime, so a
// repeated search only scans memory and a changed file is read again.
function searchCache(): Map<string, SearchableFile> {
  return (globalThis.__piSessionSearchText ??= new Map());
}

// A cheap filter before JSON.parse: only user and assistant messages are searched.
const SEARCHED_ROLE = /"role"\s*:\s*"(?:user|assistant)"/;

function extractMessage(line: string): SearchableMessage | null {
  let entry;
  try { entry = JSON.parse(line); } catch { return null; }
  if (entry?.type !== "message" || !["user", "assistant"].includes(entry.message?.role)) return null;
  const content: unknown = entry.message.content;
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  const texts: string[] = [];
  const spans: Array<[number, number]> = [];
  blocks.forEach((block, blockIndex) => {
    if (block?.type !== "text" || typeof block.text !== "string") return;
    texts.push(block.text);
    spans.push([blockIndex, block.text.length]);
  });
  return {
    ...(typeof entry.id === "string" ? { entryId: entry.id } : {}),
    text: texts.join("\n"),
    blocks: spans,
  };
}

function cachedChars(): number {
  let total = 0;
  for (const file of searchCache().values()) total += file.chars;
  return total;
}

/** `kept` is false when the cache has no room for the file, so the next search reads it again. */
async function readSearchableFile(path: string, signal: AbortSignal): Promise<{ file: SearchableFile; kept: boolean }> {
  const info = await stat(path);
  const cache = searchCache();
  const cached = cache.get(path);
  if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) return { file: cached, kept: true };

  const length = Math.min(info.size, MAX_FILE_BYTES);
  const buffer = Buffer.allocUnsafe(length);
  const handle = await open(path, "r");
  let bytesRead = 0;
  try {
    while (bytesRead < length) {
      signal.throwIfAborted();
      const { bytesRead: n } = await handle.read(buffer, bytesRead, length - bytesRead, bytesRead);
      if (n === 0) break;
      bytesRead += n;
    }
  } finally {
    await handle.close();
  }
  const text = buffer.toString("utf8", 0, bytesRead);

  const messages: SearchableMessage[] = [];
  let chars = 0;
  for (let start = 0; start < text.length;) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    const next = end + 1;
    // As readline splits it: "\r\n" ends a line too.
    if (end > start && text.charCodeAt(end - 1) === 13) end -= 1;
    const line = text.slice(start, end);
    if (SEARCHED_ROLE.test(line)) {
      const message = extractMessage(line);
      if (message) {
        messages.push(message);
        chars += message.text.length + MESSAGE_OVERHEAD_CHARS;
      }
    }
    start = next;
  }
  const file: SearchableFile = { size: bytesRead === length ? info.size : bytesRead, mtimeMs: info.mtimeMs, messages, chars };
  cache.delete(path);
  const kept = cachedChars() + chars <= CACHE_TEXT_CHARS;
  if (kept) cache.set(path, file);
  return { file, kept };
}

export async function searchSessionContents(
  sessions: readonly SessionInfo[],
  query: string,
  requestSignal?: AbortSignal,
): Promise<SessionSearchResponse> {
  const response: SessionSearchResponse = { results: [], truncated: false };
  const needle = query.trim();
  if (!needle) return response;
  if (needle.length > 200) throw new RangeError("Search query exceeds 200 characters");
  // Escape every operator: this is literal search, with offsets in the original text.
  const matcher = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const deadline = Date.now() + TIME_BUDGET_MS;
  const timeout = AbortSignal.timeout(TIME_BUDGET_MS);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  const candidates = sessions
    .filter((session) => !session.transient && session.path)
    .sort((a, b) => b.modified.localeCompare(a.modified));
  pruneSearchCache(candidates);

  let cacheFull = false;
  for (const [index, session] of candidates.entries()) {
    if (cacheFull || response.results.length >= MAX_RESULTS || signal.aborted || Date.now() >= deadline) {
      response.truncated = true;
      break;
    }
    let found = false;
    try {
      const { file, kept } = await readSearchableFile(session.path, signal);
      if (!kept && index >= ALWAYS_SEARCHED) cacheFull = true;
      for (const message of file.messages) {
        if (signal.aborted || Date.now() >= deadline) {
          response.truncated = true;
          break;
        }
        const match = matcher.exec(message.text);
        if (!match) continue;
        const { text } = message;
        const start = match.index;
        const end = start + match[0].length;
        let blockOffset = 0;
        const [blockIndex] = message.blocks.find(([, blockLength]) => {
          const blockEnd = blockOffset + blockLength;
          blockOffset = blockEnd + 1;
          return start <= blockEnd;
        })!;
        response.results.push({
          session,
          ...(message.entryId !== undefined ? { entryId: message.entryId } : {}),
          blockIndex,
          before: (start > 80 ? "..." : "") + text.slice(Math.max(0, start - 80), start).replace(/\s+/g, " ").trimStart(),
          match: match[0].replace(/\s+/g, " "),
          after: text.slice(end, end + 80).replace(/\s+/g, " ").trimEnd() + (end + 80 < text.length ? "..." : ""),
        });
        found = true;
        break;
      }
      if (!found && file.size > MAX_FILE_BYTES) response.truncated = true;
    } catch {
      // Missing/unreadable files and interrupted reads must not hide other results.
      response.truncated = true;
    }
    // Preserve message navigation when both body and title match. The catalogue
    // already carries the displayed name (including session_info names), so a
    // title hit is a fallback only when the transcript has no match.
    if (!found && !signal.aborted && Date.now() < deadline) {
      const title = session.name || session.firstMessage || "";
      const titleHit = matcher.exec(title);
      if (titleHit) {
        response.results.push({
          session,
          blockIndex: 0,
          titleMatch: true,
          before: title.slice(0, titleHit.index),
          match: titleHit[0],
          after: title.slice(titleHit.index + titleHit[0].length),
        });
      }
    }
  }
  return response;
}

/** Forget files no longer in the catalogue, so the cache tracks the sessions that exist. */
function pruneSearchCache(candidates: readonly SessionInfo[]): void {
  const cache = searchCache();
  if (cache.size === 0) return;
  const live = new Set(candidates.map((session) => session.path));
  for (const path of cache.keys()) if (!live.has(path)) cache.delete(path);
}
