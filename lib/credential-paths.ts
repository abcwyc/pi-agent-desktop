import { realpathSync } from "fs";
import path from "path";
import { userHome } from "./user-home.ts";

/**
 * Credential stores under the home directory that /api/files never reads,
 * lists or writes into, even when a session's cwd is the home directory.
 * Reaching the API already grants a shell to whoever drives the agent, but a
 * network-exposed server behind a password would otherwise hand over private
 * keys and provider tokens with one GET, without a prompt or a transcript.
 * Project files such as `.env` stay viewable: they belong to the workspace.
 */
const CREDENTIAL_PATHS = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker/config.json",
  ".config/gcloud",
  ".config/gh/hosts.yml",
  ".password-store",
  ".netrc",
  ".git-credentials",
  ".pgpass",
  ".npmrc",
  // pi's own stores of provider keys, MCP secrets and tokens, and private keys.
  ".pi/agent/auth.json",
  ".pi/agent/models.json",
  ".pi/agent/mcp.json",
  ".pi/agent/mcp-auth.json",
  ".pi/agent/web-push.json",
  ".pi/agent/web-search.json",
  ".pi/agent/pi-web/relay-identity.json",
] as const;

// Default macOS and Windows volumes are case-insensitive: `~/.SSH/id_rsa` opens the key.
const caseInsensitive = process.platform === "darwin" || process.platform === "win32";

function comparable(value: string): string {
  const resolved = path.resolve(value);
  return caseInsensitive ? resolved.toLowerCase() : resolved;
}

function isUnder(target: string, base: string): boolean {
  return target === base || target.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
}

/** Recursive readers must also refuse ancestors of credential stores. */
export function isCredentialPath(target: string, home: string = userHome(), recursive = false): boolean {
  const candidates = [comparable(target)];
  try {
    candidates.push(comparable(realpathSync.native(target)));
  } catch {
    // A missing path is checked lexically only.
  }
  const homes = [comparable(home)];
  try {
    homes.push(comparable(realpathSync.native(home)));
  } catch {
    // Unreadable home: the lexical form still applies.
  }
  return candidates.some((candidate) => homes.some((base) =>
    CREDENTIAL_PATHS.some((entry) => {
      const store = comparable(path.join(base, entry));
      return isUnder(candidate, store) || (recursive && isUnder(store, candidate));
    })));
}
