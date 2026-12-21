import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parseLsofListeningPids, parseNetstatListeningPids, reclaimPort } from "./web-dev-port.mjs";

test("parseLsofListeningPids deduplicates numeric pids", () => {
  assert.deepEqual(parseLsofListeningPids("1234\n5678\n1234\n\n"), ["1234", "5678"]);
});

test("parseNetstatListeningPids matches only TCP LISTENING on the local port", () => {
  const sample = [
    "  TCP    127.0.0.1:30141        0.0.0.0:0              LISTENING       4100",
    "  TCP    [::1]:30141            [::]:0                 LISTENING       4100",
    "  TCP    127.0.0.1:51234        127.0.0.1:30141        ESTABLISHED     9999",
    "  TCP    127.0.0.1:301410       0.0.0.0:0              LISTENING       8888",
  ].join("\r\n");
  assert.deepEqual(parseNetstatListeningPids(sample, "30141"), ["4100"]);
});

const hasPidLookup = (() => {
  try {
    if (process.platform === "win32") execFileSync("netstat", ["-ano", "-p", "tcp"]);
    else if (process.platform === "linux") {
      try {
        execFileSync("ss", ["-V"], { stdio: "ignore" });
      } catch {
        execFileSync("lsof", ["-v"], { stdio: "ignore" });
      }
    } else execFileSync("lsof", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

async function startListener(t, { holdLock = false, ignoreTerm = false } = {}) {
  const checkout = await mkdtemp(path.join(tmpdir(), "pi-web-port-"));
  const lock = path.join(checkout, ".next", "dev", "lock");
  await mkdir(path.dirname(lock), { recursive: true });
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { openSync, writeFileSync } from "node:fs";
    import { createServer } from "node:http";
    if (${ignoreTerm}) process.on("SIGTERM", () => {});
    const server = createServer((req, res) => res.end("alive"));
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      const lock = process.argv[1];
      writeFileSync(lock, JSON.stringify({ pid: process.pid, port }));
      if (${holdLock}) openSync(lock, "r");
      process.send(port);
    });
  `, lock], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const exited = once(child, "exit");
  t.after(async () => {
    child.kill("SIGKILL");
    await exited;
    await rm(checkout, { recursive: true, force: true });
  });
  const [port] = await once(child, "message");
  return { checkout, child, exited, port };
}

test("refuses an unrelated listener even with a matching leftover lock record and --restart", { skip: !hasPidLookup }, async (t) => {
  const { child, checkout, port } = await startListener(t, { ignoreTerm: true });
  await assert.rejects(reclaimPort(port, { checkout, restart: true }), new RegExp(`PID: ${child.pid}.*Stop the listener yourself`));
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "alive");
});

test("keeps a responding dev server unless --restart is given", { skip: !hasPidLookup || process.platform === "win32" }, async (t) => {
  const { child, checkout, exited, port } = await startListener(t, { holdLock: true });
  await assert.rejects(reclaimPort(port, { checkout }), new RegExp(`PID: ${child.pid}.*Use --restart`));
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "alive");
  await reclaimPort(port, { checkout, restart: true });
  assert.deepEqual(await exited, [null, "SIGTERM"]);
});
