#!/usr/bin/env node
// Refreshes the main checkout so it mirrors origin/main before anything is
// checked, built or tested here.
//
// Work lands on origin/main through PRs merged on GitHub (mostly from the
// .claude/worktrees/* checkouts), so this checkout's `main` only moves when
// something pulls it, and its node_modules only changes when something
// reinstalls. A run that skips this tests a stale snapshot, and after a
// dependency bump it fails on missing modules. `npm run sync` does a
// fast-forward pull, then runs `npm ci` only when node_modules lags the
// lockfile (`scripts/check-installed-deps.mjs` says so), so the common case
// costs one fetch.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const branch = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
  cwd: root,
  encoding: "utf8",
});
const name = branch.status === 0 ? branch.stdout.trim() : "an unknown branch";
if (name !== "main") {
  console.error(
    `npm run sync refreshes the main checkout, but this is ${name}. Pull and install by hand here.`,
  );
  process.exit(1);
}

const pull = spawnSync("git", ["pull", "--ff-only"], { cwd: root, stdio: "inherit" });
if (pull.status !== 0) process.exit(pull.status ?? 1);

const deps = spawnSync(process.execPath, ["scripts/check-installed-deps.mjs"], {
  cwd: root,
  stdio: "inherit",
});
if (deps.status === 0) {
  console.log("\nnode_modules matches package-lock.json; nothing to reinstall.");
  process.exit(0);
}

// `npm_execpath` is npm's CLI entry when this runs through `npm run`; a direct
// `node scripts/sync-main.mjs` falls back to npm on PATH (cmd needs a shell).
const npmCli = process.env.npm_execpath;
const ci = npmCli
  ? spawnSync(process.execPath, [npmCli, "ci"], { cwd: root, stdio: "inherit" })
  : spawnSync("npm", ["ci"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
process.exit(ci.status ?? 1);
