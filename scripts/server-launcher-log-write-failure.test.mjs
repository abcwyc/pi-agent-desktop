import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

// On a full disk every write to server.log failed, each failure was an uncaught
// exception, and Next's listener printed it to the same log: 3,400 exceptions in
// 4 seconds on one computer. A log opened read-only fails its writes the same way.
const fakeServer = `
const fs = require("node:fs");
let uncaught = 0;
process.on("uncaughtException", (error) => {
  uncaught += 1;
  if (uncaught < 200) console.error("uncaught", error);
});
// console guards its own first failed write per tick; the second one escapes.
setTimeout(() => {
  console.error("one");
  console.error("two");
}, 20);
setTimeout(() => {
  fs.writeFileSync(process.env.RESULT_FILE, String(uncaught));
  process.exit(0);
}, 300);
`;

test("a log that cannot be written raises no exceptions", async (t) => {
  const dir = await mkdtemp(join(os.tmpdir(), "pi-launcher-log-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyFile(join(rootDir, "desktop", "server-launcher.cjs"), join(dir, "desktop-server.cjs"));
  await writeFile(join(dir, "server.js"), fakeServer);
  const logPath = join(dir, "server.log");
  const resultPath = join(dir, "result");
  await writeFile(logPath, "");
  const log = openSync(logPath, "r");
  t.after(() => closeSync(log));

  const result = spawnSync(process.execPath, [join(dir, "desktop-server.cjs")], {
    env: { ...process.env, PI_WEB_PARENT_PID: String(process.pid), RESULT_FILE: resultPath },
    stdio: ["ignore", log, log],
    timeout: 15_000,
  });
  assert.equal(result.status, 0);
  assert.equal(readFileSync(resultPath, "utf8"), "0");
});
