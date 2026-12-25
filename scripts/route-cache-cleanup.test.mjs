import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

// #149: an overwrite install leaves the previous version's `server/route-cache`
// in place and Next reads it before the new build's prerendered pages.
async function stageServer(t, { marker, cached }) {
  const dir = await mkdtemp(join(os.tmpdir(), "pi-route-cache-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyFile(join(rootDir, "desktop", "server-launcher.cjs"), join(dir, "desktop-server.cjs"));
  // Stand-in for the standalone entrypoint: leave straight away.
  await writeFile(join(dir, "server.js"), "process.exit(0);\n");
  const next = join(dir, ".next-desktop");
  await mkdir(join(next, "server"), { recursive: true });
  await writeFile(join(next, "BUILD_ID"), "new-build");
  if (cached !== undefined) {
    await mkdir(join(next, "server", "route-cache", "APP_PAGE"), { recursive: true });
    await writeFile(join(next, "server", "route-cache", "APP_PAGE", "index.html"), cached);
  }
  if (marker !== undefined) await writeFile(join(next, ".route-cache-build-id"), marker);
  return dir;
}

function launch(dir) {
  const result = spawnSync(process.execPath, [join(dir, "desktop-server.cjs")], {
    env: { ...process.env, PI_WEB_PARENT_PID: String(process.pid) },
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stderr;
}

for (const marker of [undefined, "old-build", "new-build"]) {
  test(`a page cache an earlier version wrote is removed (marker: ${marker ?? "none"})`, async (t) => {
    const dir = await stageServer(t, { marker, cached: "old ui" });
    launch(dir);
    assert.equal(existsSync(join(dir, ".next-desktop", "server", "route-cache")), false);
    assert.equal(existsSync(join(dir, ".next-desktop", ".route-cache-build-id")), false);
  });
}

test("a fresh install is left exactly as installed", async (t) => {
  const dir = await stageServer(t, {});
  const before = await readdir(dir, { recursive: true });
  assert.doesNotMatch(launch(dir), /page cache/);
  assert.deepEqual(await readdir(dir, { recursive: true }), before);
});

test("the desktop build keeps Next's page cache out of the installed app", async () => {
  assert.match(await readFile(join(rootDir, "next.config.ts"), "utf8"), /isDesktopBuild\s*\?\s*\{[^}]*isrFlushToDisk: false/);
});

test("the Windows installer hook clears the route cache before writing files", async () => {
  const hooks = await readFile(join(rootDir, "src-tauri", "installer-hooks.nsh"), "utf8");
  assert.match(
    hooks,
    /RMDir \/r "\$INSTDIR\\resources\\server\\\.next-desktop\\server\\route-cache"/,
  );
});
