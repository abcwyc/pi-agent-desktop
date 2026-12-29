/**
 * Scrubbing for error reports (Settings › General › "Send error reports and
 * usage data"). Everything an error report carries passes through here on this
 * computer before it is stored or sent: conversations, file contents, project
 * paths, user names, query strings and anything that looks like a credential
 * must never leave it. When in doubt a token is replaced, not kept.
 */

import { isIP } from "node:net";

export const MAX_ERROR_MESSAGE_LENGTH = 500;
export const MAX_STACK_LINES = 20;
export const MAX_STACK_LENGTH = 4000;
export const MAX_ERROR_KIND_LENGTH = 80;

export interface SanitizeContext {
  /** The user's home directories (POSIX and Windows spelling both work). */
  homes: string[];
  /** The app's own install or checkout root, kept as `<app>`. */
  appRoot?: string;
}

const SECRET_PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  // An Authorization header with its scheme: the credential after "Basic" or
  // "Token" is the secret, not the scheme word.
  /\b(?:proxy-)?authorization\b\s*[:=]\s*["']?(?:Basic|Bearer|Token|Digest|Negotiate)\s+[^\s"',;]+/gi,
  // A bare Basic credential (base64 of user:password); it must look encoded
  // (a digit, +, / or =) so "Basic setup" stays readable.
  /\bBasic\s+(?=[A-Za-z0-9+/]*[0-9+/=])[A-Za-z0-9+/]{8,}={0,2}/g,
  // Provider keys too short for the long-run rule below.
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bhf_[A-Za-z0-9]{20,}/g,
  /\bgsk_[A-Za-z0-9]{20,}/g,
  /\bxai-[A-Za-z0-9]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\b(?:sk|pk|rk|ak)[-_][A-Za-z0-9_-]{8,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{8,}/g,
  /\bAIza[A-Za-z0-9_-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:api[_-]?key|token|secret|password|passwd|authorization)\b\s*[:=]\s*["']?[^\s"',;]+/gi,
  // Request, tenant and session ids.
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi,
  // Long opaque runs: hashes, keys, session ids.
  /\b[A-Fa-f0-9]{32,}\b/g,
  /\b[A-Za-z0-9+_-]{40,}={0,2}/g,
];

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const URL_PATTERN = /\b(?:https?|wss?|file):\/\/[^\s"'`<>()\]]+/gi;
// A path in quotes, as Node's own fs errors print it: all of it, whatever its
// folder names hold (spaces, brackets, an apostrophe).
const QUOTED_PATH_PATTERN = /(["'`])((?:[A-Za-z]:[\\/]|\\\\|~?\/|~\\)[^\r\n]*?)\1(?!\w)/g;
// Where a stack frame's location starts, with the line and column after it.
const STACK_LOCATION_PATTERN = /^(at (?:.*? \()?(?:async )?)((?:[A-Za-z]:[\\/]|\\\\|\/).*?)((?::\d+){1,2}\)?)$/;
// Folders below a path's start. A folder name may hold spaces ("D:\Pi Agent\data");
// the last name may not, since nothing then tells it from the text after it.
const FOLDERS = String.raw`(?:[^\s"'\`<>()\[\]{}:,;*?|\\/]+(?: +[^\s"'\`<>()\[\]{}:,;*?|\\/]+)*[\\/]+)`;
const LAST_NAME = String.raw`[^\s"'\`<>()\[\]{}:,;*?|\\/]*`;
// A Windows UNC path: \\server\share\... (the server and share are the user's);
// after a drive letter the doubled backslash is only an escaped one.
const UNC_PATH_PATTERN = new RegExp(String.raw`(?<!\b[A-Za-z]:)\\\\${FOLDERS}+${LAST_NAME}`, "g");
// An absolute POSIX path (at least two segments) or a Windows drive path.
const PATH_PATTERN = new RegExp(String.raw`(?:\b[A-Za-z]:[\\/]+|(?<![\w.~-])/)${FOLDERS}+${LAST_NAME}`, "g");
const HOME_RELATIVE_PATTERN = new RegExp(String.raw`~[\\/]+${FOLDERS}*${LAST_NAME}`, "g");
// A bare file name of the user's (a document, data, an image, a key): code files
// stay, since they name where in the app something failed.
const USER_FILE_NAME_PATTERN = /[^\s"'`<>()\[\]{}:,;\\/\u0000]*\.(?:pdf|docx?|xlsx?|pptx?|csv|tsv|txt|md|markdown|json|jsonl|ya?ml|toml|xml|html?|png|jpe?g|gif|webp|heic|svg|mp[34]|mov|wav|zip|tar|gz|7z|rar|key|pem|p12|env|sqlite3?|db|log|ipynb)\b/gi;
const HOME_FALLBACK_PATTERN = /(?:\/Users\/|\/home\/|[A-Za-z]:[\\/]Users[\\/])[^\\/\s"'`]+/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function slash(value: string): string {
  return value.replace(/\\/g, "/");
}

/**
 * Keeps only the part of a path that says where in the app the error was:
 * a package inside `node_modules`, a file of the built app, or a file of the
 * app's own checkout. Every other path (a project, a document, a session
 * file) becomes `<path>`, since its name is the user's.
 */
export function scrubPath(path: string, context: SanitizeContext): string {
  const normalized = slash(path);
  const nodeModules = normalized.lastIndexOf("/node_modules/");
  if (nodeModules >= 0) return normalized.slice(nodeModules + 1);
  for (const marker of ["/.next/", "/.next-desktop/", "/_next/"]) {
    const at = normalized.indexOf(marker);
    if (at >= 0) return normalized.slice(at + 1);
  }
  if (context.appRoot) {
    const root = slash(context.appRoot).replace(/\/+$/, "");
    if (root && (normalized === root || normalized.startsWith(`${root}/`))) {
      return `<app>${normalized.slice(root.length)}`;
    }
  }
  return "<path>";
}

/** A URL without its query, fragment, credentials or (for local files) its path. */
// Names that only mean something on the user's own network: a tailnet machine,
// a router, a company's internal zone. A public provider's host stays, since
// "which service failed" is what makes a report useful.
const PRIVATE_HOST_SUFFIXES = [".local", ".lan", ".home", ".internal", ".intranet", ".corp", ".localdomain", ".home.arpa", ".ts.net", ".localhost"];

function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return true;
  if (!host.includes(".")) return true;
  return PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function scrubUrl(url: string, context: SanitizeContext, keepOrigin: boolean): string {
  if (/^file:/i.test(url)) {
    let path = url.replace(/^file:\/\//i, "");
    try { path = decodeURIComponent(path); } catch { /* keep as is */ }
    return scrubPath(path, context);
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "<url>";
  }
  const path = parsed.pathname.length > 1 ? scrubPath(parsed.pathname, context) : "";
  // Same-origin page code: the host is this computer, a tailnet name or a relay;
  // only where in the bundle it failed matters.
  if (!keepOrigin) return path || "/";
  const pathPart = path === "<path>" ? "/<path>" : path ? `/${path.replace(/^\/+/, "")}` : "";
  const host = isPrivateHost(parsed.hostname) ? "<host>" : parsed.host;
  return `${parsed.protocol}//${host}${pathPart}`;
}

export function sanitizeText(value: string, context: SanitizeContext, options: { keepUrlOrigin?: boolean } = {}): string {
  let text = value;
  const placeholders: string[] = [];
  const restore = (held: string) => held.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => placeholders[Number(index)] ?? "");
  const hold = (replacement: string) => {
    // A kept path tail may itself hold something replaced earlier.
    placeholders.push(restore(replacement));
    return `\u0000${placeholders.length - 1}\u0000`;
  };

  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, () => hold("<redacted>"));
  text = text.replace(URL_PATTERN, (url) => hold(scrubUrl(url, context, options.keepUrlOrigin !== false)));
  text = text.replace(EMAIL_PATTERN, () => hold("<email>"));
  text = text.replace(QUOTED_PATH_PATTERN, (match, quote: string, path: string) => (
    // One segment after "/" is a command or a route ("/compact"), not a location.
    /^\/[^\\/]*$/.test(path) ? match : `${quote}${hold(scrubPath(path, context))}${quote}`
  ));
  // Known roots first, matched literally since they may contain spaces
  // ("/Applications/Pi Agent.app", "C:\\Users\\Jane Doe"), each with the rest of
  // its path; then any other absolute path.
  const roots = [context.appRoot, ...context.homes].filter((root): root is string => Boolean(root && root.length > 1));
  for (const root of roots.sort((a, b) => b.length - a.length)) {
    const literal = escapeRegExp(root.replace(/[\\/]+$/, "")).replace(/\\\\|\//g, "[\\\\/]");
    const pattern = new RegExp(`${literal}(?:[\\\\/]+${FOLDERS}*${LAST_NAME})?`, "gi");
    text = text.replace(pattern, (path) => hold(scrubPath(path, context)));
  }
  text = text.replace(UNC_PATH_PATTERN, (path) => hold(scrubPath(path, context)));
  text = text.replace(PATH_PATTERN, (path) => hold(scrubPath(path, context)));
  text = text.replace(HOME_RELATIVE_PATTERN, () => hold("<path>"));
  text = text.replace(HOME_FALLBACK_PATTERN, () => hold("<path>"));
  text = text.replace(USER_FILE_NAME_PATTERN, () => hold("<file>"));

  return restore(text);
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function sanitizeErrorKind(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  const cleaned = text.replace(/[^A-Za-z0-9_.:$-]/g, "");
  return clip(cleaned || "Error", MAX_ERROR_KIND_LENGTH);
}

// React's development build (React 19) puts the element tree where server and
// client disagreed after this link; a production build only gives error #418.
const HYDRATION_MISMATCH_PATTERN = /^(Hydration failed because the server rendered (?:HTML|text) didn't match the client\.)/;
const HYDRATION_DOC_LINK = "https://react.dev/link/hydration-mismatch";

/**
 * One line of React's hydration diff reduced to its shape: the `+`/`-` marker,
 * the indentation, and element or prop names. Text and prop values (a session
 * title, a path, a prompt) become placeholders, so only the app's own
 * component and tag names are kept. A line names a prop only inside a tag that
 * React spread over several lines (`inTag`): elsewhere `Acme: plan` is text.
 */
function outlineHydrationDiffLine(line: string, inTag: boolean): string {
  const match = /^([+\->]?)(\s*)(.*)$/.exec(line);
  const marker = match?.[1] || " ";
  const indent = match?.[2] ?? "";
  const body = (match?.[3] ?? "").trim();
  const tag = /^<\/?([A-Za-z_$][\w.$:-]*)/.exec(body);
  let shape: string;
  if (tag) shape = `<${tag[1]}>`;
  else if (body === "..." || body === ">" || body === "/>") shape = body;
  else {
    const prop = inTag ? /^([A-Za-z_$][\w$:-]*)(?:=|: )/.exec(body) : null;
    shape = prop ? `${prop[1]}=…` : "<text>";
  }
  return `${marker}${indent}${shape}`;
}

function hydrationDiffOutline(text: string, context: SanitizeContext): string {
  const at = text.indexOf(HYDRATION_DOC_LINK);
  if (at < 0) return "";
  let inTag = false;
  return text.slice(at + HYDRATION_DOC_LINK.length)
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const body = line.replace(/^[+\->]?\s*/, "").trim();
      // A tag line that stops after the name has its props on the lines below.
      if (/^<[A-Za-z_$][\w.$:-]*$/.test(body)) inTag = true;
      else if (body === "" || body === ">" || body === "/>" || body.startsWith("<")) inTag = false;
      return sanitizeText(outlineHydrationDiffLine(line, inTag), context);
    })
    .join("\n");
}

export function sanitizeErrorMessage(value: unknown, context: SanitizeContext): string {
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  // Only the first line: later lines of a message are often a dump of input.
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  // A hydration mismatch is the exception: its first line never says where,
  // so its diff is kept as an outline (no text or prop values) in its place
  // of React's list of usual causes.
  const hydration = HYDRATION_MISMATCH_PATTERN.exec(firstLine);
  if (hydration) {
    const outline = hydrationDiffOutline(text, context);
    if (outline) return clip(`${hydration[1]}\n${outline}`, MAX_ERROR_MESSAGE_LENGTH);
  }
  return clip(sanitizeText(firstLine, context).trim(), MAX_ERROR_MESSAGE_LENGTH);
}

/** Stack frames only (no message lines), each scrubbed, capped in count and size. */
export function sanitizeStack(value: unknown, context: SanitizeContext): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const frames = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^at\s/.test(line) || /^[^\s@]*@\S+:\d+(?::\d+)?$/.test(line))
    .slice(0, MAX_STACK_LINES)
    .map((line) => {
      const scrub = (text: string) => sanitizeText(text, context, { keepUrlOrigin: false });
      const [, before = "", path = "", position = ""] = STACK_LOCATION_PATTERN.exec(line) ?? [];
      // A second position inside (an eval frame) means it is not one path.
      if (!path || /:\d/.test(path)) return scrub(line);
      const kept = scrubPath(path, context);
      return `${scrub(before)}${kept.startsWith("<app>") ? kept : scrub(kept)}${position}`;
    });
  if (frames.length === 0) return undefined;
  return clip(frames.join("\n"), MAX_STACK_LENGTH);
}

const USAGE_NAME_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
export const MAX_USAGE_NAME_LENGTH = 64;

/** A feature counter name the app itself chose: lowercase words joined by `.`, `_` or `-`. */
export function isValidUsageName(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_USAGE_NAME_LENGTH && USAGE_NAME_PATTERN.test(value);
}
