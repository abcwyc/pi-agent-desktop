// #72: Tauri's NSIS installer only adds files, so an overwrite install keeps the
// previous payload and a stale nested @earendil-works copy shadows the new
// top-level one. Three guards are required; this file pins all three.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

test("guard 1: the installer hook clears node_modules and is registered", async () => {
  const hooks = await readFile(join(rootDir, "src-tauri", "installer-hooks.nsh"), "utf8");
  assert.match(hooks, /!macro NSIS_HOOK_PREINSTALL[\s\S]*RMDir \/r "\$INSTDIR\\resources\\server\\node_modules"[\s\S]*!macroend/);
  const conf = JSON.parse(await readFile(join(rootDir, "src-tauri", "tauri.windows.conf.json"), "utf8"));
  assert.equal(conf.bundle.windows.nsis.installerHooks, "installer-hooks.nsh");
});

test("guard 2: the server launcher deletes nested pi copies and keeps other nested deps", async (t) => {
  const dir = await mkdtemp(join(os.tmpdir(), "pi-overwrite-install-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyFile(join(rootDir, "desktop", "server-launcher.cjs"), join(dir, "desktop-server.cjs"));
  await writeFile(join(dir, "server.js"), "process.exit(0);\n");
  const owner = join(dir, "node_modules", "@earendil-works", "pi-coding-agent", "node_modules");
  const stale = join(owner, "@earendil-works", "pi-agent-core");
  const normal = join(owner, "chalk");
  await mkdir(stale, { recursive: true });
  await mkdir(normal, { recursive: true });

  const result = spawnSync(process.execPath, [join(dir, "desktop-server.cjs")], {
    env: { ...process.env, PI_WEB_PARENT_PID: String(process.pid) },
    encoding: "utf8",
    timeout: 15_000,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(stale), false, "the stale nested pi copy must be removed");
  assert.equal(existsSync(normal), true, "nested non-pi dependencies are a normal layout");
});

test("guard 3: packaging refuses a staged tree with a nested pi copy", async () => {
  const prepare = await readFile(join(rootDir, "scripts", "prepare-desktop.mjs"), "utf8");
  assert.match(
    prepare,
    /const (\w+) = await findNestedPiScopePackages\(.*\);\s*if \(\1\.length > 0\) \{[\s\S]*?throw new Error\(/,
  );
});
