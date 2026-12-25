#!/usr/bin/env node
/**
 * Verifies that running the packaged server changes no file inside it.
 *
 * On macOS the staged tree ships inside a signed bundle: one added or rewritten
 * file and `codesign --verify` rejects the app. This starts the server through
 * the launcher the desktop shell uses, loads the page and an API route, and
 * compares every file before and after.
 *
 *   npm run desktop:prepare && node scripts/verify-packaged-readonly.mjs
 *
 * Runs against a throwaway HOME / PI_CODING_AGENT_DIR, never the user's data.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NODE_CANDIDATES, freePort, waitForServer } from "./verify-packaged-codemode.mjs";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const serverDir = join(rootDir, "src-tauri", "resources", "server");

/** Every file under `dir` with its size and modification time. */
export async function snapshotTree(dir) {
  const files = new Map();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const file = join(entry.parentPath, entry.name);
    const { size, mtimeMs } = await stat(file);
    files.set(relative(dir, file), `${size}:${mtimeMs}`);
  }
  return files;
}

export function changedFiles(before, after) {
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].filter((name) => before.get(name) !== after.get(name)).sort();
}

async function main() {
  const nodePath = NODE_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!nodePath || !existsSync(join(serverDir, "desktop-server.cjs"))) {
    throw new Error("no packaged server found; run `npm run desktop:prepare` first.");
  }
  const scratch = await mkdtemp(join(tmpdir(), "pi-packaged-readonly-"));
  const agentDir = join(scratch, "agent");
  await mkdir(agentDir);
  const before = await snapshotTree(serverDir);
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let log = "";
  const child = spawn(nodePath, [join(serverDir, "desktop-server.cjs")], {
    cwd: serverDir,
    env: {
      ...process.env,
      HOME: scratch,
      USERPROFILE: scratch,
      PI_CODING_AGENT_DIR: agentDir,
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      PI_WEB_PARENT_PID: String(process.pid),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (log += chunk));
  try {
    await waitForServer(baseUrl, child);
    // Twice: the second request is served from whatever the first one cached.
    for (let load = 0; load < 2; load += 1) {
      const page = await fetch(baseUrl, { signal: AbortSignal.timeout(30_000) });
      if (!page.ok || !(await page.text()).includes("<html")) throw new Error(`the page failed to load (HTTP ${page.status})`);
    }
    if (/could not rotate|cleanup failed/.test(log)) throw new Error("the launcher reported a failure");
    // Next writes its page cache after the response.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  } catch (error) {
    console.error(`--- server log (tail) ---\n${log.split("\n").slice(-25).join("\n")}`);
    throw error;
  } finally {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    if (child.exitCode === null && child.kill("SIGTERM")) await exited;
    await rm(scratch, { recursive: true, force: true });
  }
  const changed = changedFiles(before, await snapshotTree(serverDir));
  if (changed.length > 0) {
    throw new Error(`running the packaged server changed ${changed.length} of its files:\n  ${changed.slice(0, 20).join("\n  ")}`);
  }
  console.log(`OK: running the packaged server changed none of its ${before.size} files.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(`verify-packaged-readonly: ${error.message}`);
    process.exitCode = 1;
  });
}
