// The desktop per-process token, held in memory instead of process.env.
//
// The Tauri shell hands it to the Node server through the environment
// (src-tauri/src/lib.rs). Left there, every subprocess the server or an
// extension starts would inherit it; `lib/host-env.ts` filters the shells and
// MCP servers pi-web starts, but a third-party extension spawns its own. So the
// first read moves it out of process.env, and instrumentation does that read at
// startup, before anything can spawn.

import { DESKTOP_API_TOKEN_ENV } from "./desktop-api.ts";

// One holder for every bundle of this server: Next compiles routes separately.
const HOLDER = Symbol.for("pi-web.desktop-api-token");
type Holder = { [HOLDER]?: string };

/** The desktop token, moving it out of `env` the first time it is found there. */
export function takeDesktopApiToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const holder = globalThis as Holder;
  const fromEnv = env[DESKTOP_API_TOKEN_ENV]?.trim();
  if (fromEnv) holder[HOLDER] = fromEnv;
  delete env[DESKTOP_API_TOKEN_ENV];
  return holder[HOLDER] || undefined;
}

/** Whether this server is the packaged desktop app's (its shell set the token). */
export function isDesktopServer(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(takeDesktopApiToken(env));
}
