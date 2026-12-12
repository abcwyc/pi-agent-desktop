import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The agent directory pi keeps its global files in (`~/.pi/agent/`), resolved
 * as pi's `getAgentDir()` resolves it: `PI_CODING_AGENT_DIR` when set, read on
 * every call because `--agent-dir` sets it after modules load.
 *
 * It is resolved here instead of through the SDK so that the modules Next.js
 * instrumentation loads, and so the server's first request, stay off the pi
 * SDK: importing it opens about a thousand files, which a Windows virus scanner
 * turns into tens of seconds before the desktop window can appear (#299).
 * `lib/http-dispatcher.test.mjs` checks this against the SDK's own result, and
 * `lib/startup-graph.test.mjs` keeps the startup graph free of pi packages.
 */
export function defaultAgentDir(): string {
  let configured = process.env.PI_CODING_AGENT_DIR;
  if (!configured) return join(homedir(), ".pi", "agent");

  // pi's normalizePath(): Git Bash, MSYS, Cygwin and WSL drive paths on
  // Windows, then `~`, then file: URLs. The value is not trimmed.
  if (process.platform === "win32") configured = windowsShellPath(configured);
  if (configured === "~") return homedir();
  if (configured.startsWith("~/") || (process.platform === "win32" && configured.startsWith("~\\"))) {
    return join(homedir(), configured.slice(2));
  }
  if (/^file:\/\//.test(configured)) return fileURLToPath(configured);
  return configured;
}

/** pi's normalizeWindowsShellPath(): `/c/x`, `/mnt/c/x`, `/cygdrive/c/x` to `C:\x`. */
function windowsShellPath(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return path;
  const match = path.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i);
  if (!match) return path;
  return `${match[1].toUpperCase()}:\\${match[2]?.replaceAll("/", "\\") ?? ""}`;
}
