interface LocalFileClickEvent {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function shouldOpenLocalFileInApp(event: LocalFileClickEvent): boolean {
  // Browsers block file:// navigation from Pi Web's HTTP origin, so the
  // platform primary modifier must use the same in-app preview as a plain click.
  return !event.defaultPrevented
    && event.button === 0
    && !event.shiftKey
    && !event.altKey;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeFilePathSlashes(filePath: string): string {
  if (/^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith("\\\\")) {
    return filePath.replace(/\\/g, "/");
  }
  return filePath;
}

// A file name with a line suffix and no folder (`app.ts:42`, `README.md:3:7`,
// `app.ts:10-20`) reads as a URL scheme (`app.ts:`), which react-markdown drops
// and the scheme check refuses; a name with an extension and only line numbers
// after the colon is a file.
const BARE_FILE_LINE_HREF = /^[^\s/:?#]+\.[a-zA-Z0-9]+:\d+(?:[:-]\d+)?(?:[?#]|$)/;

export function isBareFileLineHref(href: string): boolean {
  return BARE_FILE_LINE_HREF.test(href);
}

/** Lines a file link points at, 1-based and inclusive. */
export interface FileLineRange {
  start: number;
  end: number;
}

/** Where in a file a link points: a PDF page or a run of source lines. */
export interface FileLinkTarget {
  page?: number;
  lines?: FileLineRange;
}

// `:42`, `:42:7` (line and column) or `:10-20` (a range), at the end of a path.
const LINE_SUFFIX = /:(\d+)(?:([:-])(\d+))?$/;
// `#L42`, `#L10-L20` or `#L10-20`.
const LINE_FRAGMENT = /^L(\d+)(?:-L?(\d+))?$/i;

function parseFileLineRange(startText: string, endText = startText): FileLineRange | undefined {
  const start = Number(startText);
  if (!Number.isSafeInteger(start) || start < 1) return undefined;
  const end = Number(endText);
  return { start, end: Number.isSafeInteger(end) && end > start ? end : start };
}

function splitLineSuffix(filePath: string): { path: string; lines?: FileLineRange } {
  const match = filePath.match(LINE_SUFFIX);
  if (!match) return { path: filePath };
  return {
    path: filePath.slice(0, match.index),
    // A column names a place in the line, not another line.
    lines: parseFileLineRange(match[1], match[2] === "-" ? match[3] : undefined),
  };
}

function hrefFragment(href: string): string {
  const hashIndex = href.indexOf("#");
  return hashIndex === -1 ? "" : href.slice(hashIndex + 1).trim();
}

function parseLineFragment(href: string): FileLineRange | undefined {
  const match = LINE_FRAGMENT.exec(hrefFragment(href));
  return match ? parseFileLineRange(match[1], match[2]) : undefined;
}

function normalizeLocalPath(filePath: string): string {
  const normalized = normalizeFilePathSlashes(filePath);
  const isWindowsDrive = /^[a-zA-Z]:\//.test(normalized);
  const isUnc = normalized.startsWith("//");
  const leadingSlash = normalized.startsWith("/") && !isWindowsDrive && !isUnc;
  const parts: string[] = [];
  // The drive (`C:`) or share (`host/share`) is the root: `..` stops there as
  // it stops at `/`, instead of popping the root itself off.
  let rootPartCount = isWindowsDrive ? 1 : isUnc ? 2 : 0;

  for (const part of normalized.split("/")) {
    if (!part || part === ".") continue;
    if (rootPartCount > 0 && part !== "..") {
      parts.push(part);
      rootPartCount -= 1;
      continue;
    }
    if (part === "..") {
      const root = isWindowsDrive ? 1 : isUnc ? 2 : 0;
      if (parts.length > root && parts[parts.length - 1] !== "..") {
        parts.pop();
      } else if (!leadingSlash && !isWindowsDrive && !isUnc) {
        parts.push(part);
      }
      continue;
    }
    parts.push(part);
  }

  const joined = parts.join("/");
  if (isWindowsDrive) return parts.length === 1 ? `${joined}/` : joined;
  if (isUnc) return `//${joined}`;
  return leadingSlash ? `/${joined}` : joined;
}

export function isPathInside(candidate: string, root: string): boolean {
  const normalizedCandidate = normalizeLocalPath(candidate).replace(/\/+$/, "");
  const normalizedRoot = normalizeLocalPath(root).replace(/\/+$/, "");
  const useCaseInsensitive = /^[a-zA-Z]:\//.test(normalizedCandidate) || /^[a-zA-Z]:\//.test(normalizedRoot);
  const filePath = useCaseInsensitive ? normalizedCandidate.toLowerCase() : normalizedCandidate;
  const rootPath = useCaseInsensitive ? normalizedRoot.toLowerCase() : normalizedRoot;
  return filePath === rootPath || filePath.startsWith(`${rootPath}/`);
}

function looksLikeRelativeFileHref(href: string): boolean {
  if (href.startsWith("#") || href.startsWith("?")) return false;
  if (href.startsWith("./") || href.startsWith("../")) return true;
  if (href.includes("/")) return true;
  return /(^|\/)\.?[^/]+\.[^/.]+$/.test(href);
}

function fileUrlToPath(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.protocol !== "file:") return null;
    const pathname = safeDecode(url.pathname);
    if (url.hostname) {
      return `//${url.hostname}${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
    }
    if (/^\/[a-zA-Z]:\//.test(pathname)) return pathname.slice(1);
    return pathname;
  } catch {
    return null;
  }
}

/** Provider sandbox:/absolute/path is a local link alias, never a remote
 * authority or a filesystem grant. Leave other schemes unchanged and make
 * malformed sandbox links inert before Markdown can hand them to a browser. */
export function normalizeSandboxFileHref(href: string): string {
  if (!/^sandbox:/i.test(href)) return href;
  const path = href.slice("sandbox:".length);
  const decoded = safeDecode(path);
  // Browsers drop raw tab/CR/LF while parsing, so sandbox:/<TAB>/host would
  // become a remote http authority. Reject raw and encoded control characters;
  // %20 must still decode to a legitimate space in a filename.
  const hasControl = (value: string) => /[\u0000-\u001f\u007f]/.test(value);
  if (hasControl(path) || hasControl(decoded)) return "";
  return /^\/(?![\/\\])/.test(decoded) && /^\/(?!\/)/.test(path) ? path : "";
}

export function resolveLocalFileHref(
  href: string | undefined,
  baseDir?: string,
  relativeRoot = baseDir,
): string | null {
  return resolveLocalFileLink(href, baseDir, relativeRoot)?.path ?? null;
}

/**
 * A local file link's path and target. A valid line suffix (`:42`, `:42:7`,
 * `:10-20`) takes precedence over a source anchor (`#L42`, `#L10-L20`).
 * A PDF's `#page=N` is parsed separately.
 */
export function resolveLocalFileLink(
  href: string | undefined,
  baseDir?: string,
  relativeRoot = baseDir,
): { path: string; target?: FileLinkTarget } | null {
  if (!href) return null;

  const cleanHref = normalizeSandboxFileHref(href).split("#", 1)[0].split("?", 1)[0].trim();
  if (!cleanHref) return null;

  let candidate: string | null = null;
  let candidateKind: "absolute" | "relative" | null = null;
  const decodedHref = safeDecode(cleanHref);
  const isBackslashUncPath = decodedHref.startsWith("\\\\");
  const normalizedHref = normalizeFilePathSlashes(decodedHref);
  const lowerHref = normalizedHref.toLowerCase();

  if (lowerHref.startsWith("/api/") || lowerHref.startsWith("/_next/")) return null;
  if (!isBackslashUncPath && normalizedHref.startsWith("//")) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(normalizedHref) && !lowerHref.startsWith("file:") && !/^[a-zA-Z]:\//.test(normalizedHref) && !isBareFileLineHref(normalizedHref)) {
    return null;
  }

  if (lowerHref.startsWith("file:")) {
    // Decode only the parsed pathname so encoded delimiters stay in the filename.
    candidate = fileUrlToPath(cleanHref);
    candidateKind = candidate ? "absolute" : null;
  } else if (/^[a-zA-Z]:\//.test(normalizedHref)) {
    candidate = normalizedHref;
    candidateKind = "absolute";
  } else if (normalizedHref.startsWith("/")) {
    candidate = normalizedHref;
    candidateKind = "absolute";
  } else if (baseDir && looksLikeRelativeFileHref(normalizedHref)) {
    candidate = `${normalizeFilePathSlashes(baseDir).replace(/\/+$/, "")}/${normalizedHref}`;
    candidateKind = "relative";
  }

  if (!candidate) return null;

  const { path: filePath, lines: suffixLines } = splitLineSuffix(normalizeLocalPath(candidate));
  if (candidateKind === "relative" && relativeRoot && !isPathInside(filePath, relativeRoot)) return null;
  const lines = suffixLines ?? parseLineFragment(href);
  const page = parsePdfPageFragment(href) ?? undefined;
  return { path: filePath, target: page || lines ? { page, lines } : undefined };
}

const PDF_PAGE_FRAGMENT = /^page=(\d+)$/i;

/**
 * Read the PDF Open Parameters page selector (`#page=12`) from a markdown href.
 *
 * Only the `page` fragment is understood; every other fragment is ignored so
 * that unknown anchors keep their previous behaviour. Returns null when the href
 * has no usable page fragment.
 */
export function parsePdfPageFragment(href: string | undefined): number | null {
  if (!href) return null;
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) return null;
  const match = href.slice(hashIndex + 1).trim().match(PDF_PAGE_FRAGMENT);
  if (!match) return null;
  const page = Number.parseInt(match[1], 10);
  return Number.isInteger(page) && page > 0 ? page : null;
}

/** Resolve a filesystem path without applying URL or source-location syntax. */
export function resolveLocalFilePath(filePath: string | undefined, baseDir?: string): string | null {
  if (!filePath) return null;

  const windowsStyle = /^[a-zA-Z]:[\\/]/.test(filePath) ||
    filePath.startsWith("\\\\") ||
    (baseDir !== undefined && (/^[a-zA-Z]:[\\/]/.test(baseDir) || baseDir.startsWith("\\\\")));
  const normalizeSlashes = (value: string) => windowsStyle ? value.replace(/\\/g, "/") : value;
  const normalizedPath = normalizeSlashes(filePath);
  const normalizedBase = baseDir ? normalizeSlashes(baseDir).replace(/\/+$/, "") : undefined;

  const isDriveAbsolute = /^[a-zA-Z]:\//.test(normalizedPath);
  const isUncAbsolute = normalizedPath.startsWith("//");
  let candidate: string;

  if (isDriveAbsolute || isUncAbsolute) {
    candidate = normalizedPath;
  } else if (normalizedPath.startsWith("/")) {
    const windowsRoot = normalizedBase?.match(/^([a-zA-Z]:)(?:\/|$)/)?.[1]
      ?? normalizedBase?.match(/^(\/\/[^/]+\/[^/]+)(?:\/|$)/)?.[1];
    candidate = windowsRoot ? `${windowsRoot}${normalizedPath}` : normalizedPath;
  } else {
    if (!normalizedBase) return null;
    candidate = `${normalizedBase}/${normalizedPath}`;
  }

  return normalizeLocalPath(candidate);
}
