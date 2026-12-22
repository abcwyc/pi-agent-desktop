import { lstatSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { userHome } from "./user-home";

/**
 * Where pi's file tools go for the path a model gave them.
 *
 * A guard that judges a tool call must place the path exactly as the tool will: any
 * difference is a way around it. This mirrors pi 1.11's `core/tools/path-utils.js` and
 * `utils/paths.js` (neither is exported): a path is taken as written, so no trimming and a
 * leading `@` stays; `~` and `file://` URLs are expanded; a tool that needs an existing
 * entry then tries other spellings of the name. `lib/pi-tool-path.test.mjs` compares it
 * with what the real tools open, so an SDK bump that changes the rules fails there.
 */

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

/** Git Bash, MSYS, Cygwin and WSL drive paths, which pi converts on Windows only. */
function windowsShellPath(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return path;
  const match = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(path);
  return match ? `${match[1].toUpperCase()}:\\${(match[2] ?? "").replaceAll("/", "\\")}` : path;
}

/** Throws on a `file://` URL that names no local path, as the tool itself does. */
function place(rawPath: string, cwd: string): string {
  let path = process.platform === "win32" ? windowsShellPath(rawPath) : rawPath;
  if (path === "~") return userHome();
  if (path.startsWith("~/") || (process.platform === "win32" && path.startsWith("~\\"))) {
    return join(userHome(), path.slice(2));
  }
  if (path.startsWith("file://")) path = fileURLToPath(path);
  return isAbsolute(path) ? resolve(path) : resolve(cwd, path);
}

function variants(path: string): string[] {
  const decomposed = path.normalize("NFD");
  return [
    path,
    path.replace(/ (AM|PM)\./gi, "\u202F$1."),
    decomposed,
    path.replace(/'/g, "\u2019"),
    decomposed.replace(/'/g, "\u2019"),
  ];
}

const forms = (path: string): string[] => [...variants(path), ...variants(path.replace(UNICODE_SPACES, " "))];

/** The other spellings of a file URL: its decoded names varied alike, each encoded again. */
function urlForms(href: string): string[] {
  const url = new URL(href);
  const names = url.pathname.split("/").map((name) => forms(decodeURIComponent(name)));
  return names[0].map((_, form) => {
    const varied = new URL(url);
    varied.pathname = names.map((name) => encodeURIComponent(name[form]).replace(/%3A/gi, ":")).join("/");
    return varied.href;
  });
}

/** False only when nothing is there; an entry pi may not look at stops its search too. */
function isThere(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

/**
 * The absolute path a file tool opens for `rawPath`, or null when it can open none.
 * `write` takes the path as written; every other tool opens the first spelling that exists.
 */
export function resolvePiToolPath(rawPath: string, cwd: string, mode: "write" | "existing"): string | null {
  if (rawPath.includes("\0")) return null;
  try {
    const written = place(rawPath, cwd);
    if (mode === "write" || isThere(written)) return written;
    const spellings = rawPath.startsWith("file://") ? urlForms(rawPath) : forms(rawPath);
    return spellings.map((spelling) => place(spelling, cwd)).find(isThere) ?? written;
  } catch {
    return null;
  }
}
