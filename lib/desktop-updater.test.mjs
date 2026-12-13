import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The desktop app must only install updates the Tauri updater plugin has
// verified against the bundled public key: a signed, full package. There is no
// fallback that downloads an installer some other way, because nothing else
// checks the signature. check() is imported inside the function, so this pins
// the guarantee at the source level rather than with a mocked plugin.
const source = readFileSync(new URL("./desktop-updater.ts", import.meta.url), "utf8");
const code = source
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:])\/\/.*$/gm, "$1");

test("the only modules it loads are the updater and process plugins", () => {
  const imported = [
    ...code.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
    ...code.matchAll(/\bfrom\s+["']([^"']+)["']/g),
    ...code.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g),
  ].map((match) => match[1]).sort();
  assert.deepEqual(imported, ["@tauri-apps/plugin-process", "@tauri-apps/plugin-updater"]);
});

test("no download or install path bypasses the updater plugin", () => {
  for (const forbidden of [
    /node:(?:https?|child_process|fs)/,
    /\bchild_process\b/,
    /\b(?:exec|spawn|execFile)\s*\(/,
    /@tauri-apps\/plugin-(?:http|shell|opener|fs|upload)/,
    /\bopenUrl\b|\bopen\s*\(/,
    /\bwindow\.location\b/,
    /\bXMLHttpRequest\b/,
    /\binvoke\s*\(/,
    /\.(?:exe|msi|dmg|AppImage|deb|rpm)\b/,
  ]) {
    assert.doesNotMatch(code, forbidden);
  }
});

test("fetch is used only to read the proxy setting, never to download a package", () => {
  const fetches = [...code.matchAll(/\bfetch\s*\(\s*([^,)]+)/g)].map((match) => match[1].trim());
  assert.deepEqual(fetches, ['"/api/network-proxy"']);
});

test("installation goes through the verified update object, and only after check() found one", () => {
  assert.match(code, /const\s+update\s*=\s*await\s+check\(/);
  assert.match(code, /if\s*\(\s*!update\s*\)\s*return\s*\{\s*installed:\s*false\s*\}/);
  const installs = [...code.matchAll(/\.(downloadAndInstall|install|download)\s*\(/g)].map((match) => match[1]);
  assert.deepEqual(installs, ["downloadAndInstall"]);
  assert.match(code, /await\s+update\.downloadAndInstall\(/);
  // Relaunch only after the install has resolved.
  assert.ok(code.indexOf("update.downloadAndInstall(") < code.indexOf("await relaunch()"));
});

test("it refuses outside the packaged desktop app instead of falling back", () => {
  assert.match(code, /if\s*\(\s*!isTauriDesktop\(\)\s*\)\s*\{\s*throw new Error/);
});
