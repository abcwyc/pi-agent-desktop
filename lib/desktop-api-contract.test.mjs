import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

async function source(relativePath) {
  return readFile(new URL(relativePath, root), "utf8");
}

test("every native-dialog filesystem route requires desktop authorization", async () => {
  // Every /api/desktop route but the identity probe (which carries no
  // credential, see its header) is gated, a new one included.
  const desktopRoutes = readdirSync(new URL("app/api/desktop/", root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "identity")
    .map((entry) => `app/api/desktop/${entry.name}/route.ts`);
  assert.ok(desktopRoutes.length >= 3);
  const routes = await Promise.all([...desktopRoutes, "app/api/files/[...path]/route.ts"].map(source));
  for (const route of routes) {
    assert.match(route, /isDesktopApiRequestAllowed\(request\)/);
  }
  // The `?type=import` copy is the files route's native-dialog branch.
  assert.match(routes.at(-1), /type === "import"[\s\S]{0,200}?isDesktopApiRequestAllowed\(request\)/);
});

test("the desktop credential is the per-process token alone", async () => {
  // A static token ships in every installer, and a User-Agent is sent by any page.
  const auth = await source("lib/desktop-api-auth.ts");
  assert.match(auth, /expectedToken = takeDesktopApiToken\(\)/);
  const holder = await source("lib/desktop-server-token.ts");
  assert.match(holder, /delete env\[DESKTOP_API_TOKEN_ENV\]/);
  assert.match(await source("instrumentation-node.ts"), /takeDesktopApiToken\(\);/);
  assert.match(auth, /timingSafeEqual\(/);
  assert.doesNotMatch(auth, /user-agent/i);
  assert.doesNotMatch(auth, /(?:const|let)\s+\w*TOKEN\w*\s*=\s*["'`][^"'`]{16,}["'`]/);
});

test("desktop token crosses only the Tauri command and process environment contract", async () => {
  const [native, rust, identityRoute, capability, permissions, packageJson] = await Promise.all([
    source("lib/desktop-native.ts"),
    source("src-tauri/src/lib.rs"),
    source("app/api/desktop/identity/route.ts"),
    source("src-tauri/capabilities/desktop-dialog.json"),
    source("src-tauri/permissions/desktop-shell.toml"),
    source("package.json"),
  ]);

  assert.match(native, /invoke<string>\("get_desktop_api_token"\)/);
  assert.match(native, /headers\.set\(DESKTOP_API_TOKEN_HEADER/);
  assert.match(rust, /\.env\(DESKTOP_API_TOKEN_ENV, desktop_api_token\)/);
  assert.match(rust, /\.env\(DESKTOP_INSTANCE_ID_ENV, desktop_instance_id\)/);
  assert.match(rust, /probe_server\(\s*address,\s*expected_instance_id,/);
  assert.match(identityRoute, /DESKTOP_INSTANCE_ID_HEADER/);
  assert.match(identityRoute, /status: 204/);
  assert.match(rust, /fn get_desktop_api_token/);
  assert.match(capability, /allow-get-desktop-api-token/);
  assert.match(permissions, /commands\.allow = \["get_desktop_api_token"\]/);
  assert.match(JSON.parse(packageJson).scripts["desktop:dev"], /scripts\/desktop-dev\.mjs/);
});
