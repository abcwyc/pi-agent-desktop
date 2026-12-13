// Environment variables that belong to this server process, not to the shells,
// project commands and MCP servers it starts (docs/adr/0001).

import { DESKTOP_API_TOKEN_ENV, DESKTOP_INSTANCE_ID_ENV } from "./desktop-api.ts";
import { isDesktopServer } from "./desktop-server-token.ts";

function comparable(name: string, platform: NodeJS.Platform): string {
  return platform === "win32" ? name.toUpperCase() : name;
}

/**
 * Secrets and host-private values no child process may inherit: the browser
 * login password, the desktop per-process token (it authorizes the native
 * dialog routes, and a command printing `env` would put it in the transcript),
 * the desktop instance id, and the serialized Next config the desktop app
 * exports (`__NEXT_PRIVATE_*` makes a project's own `next build` fail).
 */
export function isHostSecretVariable(name: string, platform: NodeJS.Platform = process.platform): boolean {
  const key = comparable(name, platform);
  return key === "PI_WEB_PASSWORD"
    || key === DESKTOP_API_TOKEN_ENV
    || key === DESKTOP_INSTANCE_ID_ENV
    || key.startsWith("__NEXT_PRIVATE_");
}

/**
 * Whether `environment` is the packaged desktop server's: it carries the token,
 * or this server already moved the token out of process.env into memory.
 */
export function isDesktopServerEnvironment(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return isDesktopServer()
    || Object.entries(environment).some(([name, value]) =>
      comparable(name, platform) === DESKTOP_API_TOKEN_ENV && Boolean(value?.trim()));
}

/**
 * Variables the desktop shell sets for its own Node server (src-tauri/src/lib.rs).
 * A web server inherits them from the user's shell, where they are the user's;
 * in the desktop app they are not, and `NODE_ENV=production` would make
 * `npm install` skip devDependencies while `PORT` collides with a project's dev server.
 */
export function isDesktopServerVariable(name: string, platform: NodeJS.Platform = process.platform): boolean {
  const key = comparable(name, platform);
  return key === "PORT"
    || key === "NODE_ENV"
    || key === "HOSTNAME"
    || key === "PI_WEB_PARENT_PID";
}
