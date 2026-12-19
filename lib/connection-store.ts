import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { defaultAgentDir } from "./agent-dir";
import { writePrivateFileAtomicSync } from "./atomic-file";

export type FeishuCredentials = { appId: string; appSecret: string; domain: "lark" | "feishu" };
type Bindings = {
  wechat: { cwd: string; sessionId: string };
  feishu: { cwd: string; credentials: FeishuCredentials; peers: [string, string][] };
};

// Keep secrets out of settings, project files, session transcripts and API responses.
// WeChat owns its own credential file. Only its session binding belongs here.
function location(provider: keyof Bindings) {
  return join(defaultAgentDir(), "connections", provider + ".json");
}

export function hasSavedConnection(provider: keyof Bindings) {
  return existsSync(location(provider));
}

export function savedConnection<K extends keyof Bindings>(provider: K): Bindings[K] | undefined {
  try {
    const data = JSON.parse(readFileSync(location(provider), "utf8"));
    if (typeof data.cwd !== "string" || (provider === "wechat"
      ? typeof data.sessionId !== "string"
      : !Array.isArray(data.peers) || !data.credentials?.appId || !data.credentials?.appSecret)) {
      throw new Error("Invalid saved connection");
    }
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function saveConnection<K extends keyof Bindings>(provider: K, data: Bindings[K]) {
  const path = location(provider);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writePrivateFileAtomicSync(path, JSON.stringify(data));
}

export function forgetConnection(provider: keyof Bindings) {
  rmSync(location(provider), { force: true });
}
