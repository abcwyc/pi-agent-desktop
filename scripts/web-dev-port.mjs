import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const PORT_TERM_WAIT_MS = 2500;
const POLL_INTERVAL_MS = 120;

const HOST = "127.0.0.1";

export function parseLsofListeningPids(output) {
  return [...new Set(
    output.split(/\r?\n/).map((line) => line.trim()).filter((pid) => /^\d+$/.test(pid)),
  )];
}

export function parseNetstatListeningPids(output, targetPort) {
  const suffix = `:${targetPort}`;
  const pids = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 5) continue;
    const [proto, localAddr, , state, pid] = parts;
    if (!/^TCP/i.test(proto) || !/^LISTENING$/i.test(state)) continue;
    if (!localAddr.endsWith(suffix)) continue;
    if (/^\d+$/.test(pid)) pids.push(pid);
  }
  return [...new Set(pids)];
}

function listPids(targetPort) {
  if (process.platform === "linux") {
    try {
      // Some lsof versions skip Linux processes with Next's "next-server (v...)" title.
      const sockets = execFileSync("ss", ["-H", "-ltnp", "sport", "=", `:${targetPort}`], { encoding: "utf8" });
      const pids = sockets.trim().split("\n").filter(Boolean).flatMap((line) => {
        const holders = [...line.matchAll(/\bpid=(\d+),fd=/g)].map((match) => match[1]);
        return holders.length > 0 ? holders : ["unavailable"];
      });
      return [...new Set(pids)];
    } catch {
      // Fall back to lsof when iproute2 is unavailable.
    }
  }
  try {
    if (process.platform === "win32") {
      const output = execFileSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" });
      return parseNetstatListeningPids(output, targetPort);
    }
    const output = execFileSync("lsof", ["-ti", `tcp:${targetPort}`, "-sTCP:LISTEN"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return parseLsofListeningPids(output);
  } catch {
    return [];
  }
}

function canBind(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    });
    server.listen({ host: HOST, port: Number(port), exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

function holdsLock(pid, lockPath) {
  if (process.platform === "linux") {
    const files = `/proc/${pid}/fd`;
    return readdirSync(files).some((fd) => {
      try {
        return readlinkSync(path.join(files, fd)) === lockPath;
      } catch {
        return false;
      }
    });
  }
  const holder = execFileSync("lsof", ["-t", "-a", "-p", String(pid), "--", lockPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return holder.trim() === String(pid);
}

function findDevServer(lockPath, port, pids) {
  if (process.platform === "win32" || pids.length !== 1) return;
  try {
    if (realpathSync(lockPath) !== lockPath) return;
    const { pid, port: lockPort } = JSON.parse(readFileSync(lockPath, "utf8"));
    if (pid <= 1 || pid !== Number(pids[0]) || Number(lockPort) !== Number(port)) return;
    // The listener must still hold this checkout's lock. A leftover file can contain a reused PID.
    if (!holdsLock(pid, lockPath)) return;
    const parent = execFileSync("ps", ["-p", String(pid), "-o", "ppid="], { encoding: "utf8" });
    return { pid, orphaned: parent.trim() === "1" };
  } catch {
    return undefined;
  }
}

function respondsToHttp(port) {
  return new Promise((resolve) => {
    // The dev overlay responds without compiling an application page.
    const req = request({
      hostname: HOST,
      port,
      path: "/__nextjs_original-stack-frames",
      method: "HEAD",
      agent: false,
      signal: AbortSignal.timeout(1000),
    }, (response) => {
      response.resume();
      resolve(true);
    });
    req.once("error", () => resolve(false));
    req.end();
  });
}

export async function reclaimPort(port, { checkout, restart = false }) {
  if (Number(port) === 0 || await canBind(port)) return;
  const lockPath = path.join(realpathSync(checkout), ".next", "dev", "lock");
  const pids = listPids(port);
  const occupied = (holders) => `pi-web: port ${port} is in use (listener PID: ${holders.join(", ") || "unavailable"})`;
  const server = findDevServer(lockPath, port, pids);
  if (!server) throw new Error(`${occupied(pids)}. Stop the listener yourself or choose another port.`);

  if (!restart && (await respondsToHttp(port) || !server.orphaned)) {
    throw new Error(`${occupied(pids)}. Use --restart to stop this checkout's dev server explicitly, or choose another port.`);
  }

  const currentPids = listPids(port);
  const current = findDevServer(lockPath, port, currentPids);
  if (current?.pid !== server.pid || (!restart && !current.orphaned)) {
    if (await canBind(port)) return;
    throw new Error(`${occupied(currentPids)}. The listener changed, so it was left running.`);
  }

  try {
    process.kill(current.pid, "SIGTERM");
  } catch (error) {
    if (error.code !== "ESRCH") throw new Error(`${occupied(currentPids)}. Could not stop the dev server: ${error.message}`);
  }
  const deadline = Date.now() + PORT_TERM_WAIT_MS;
  do {
    if (await canBind(port)) return;
    await sleep(POLL_INTERVAL_MS);
  } while (Date.now() < deadline);
  throw new Error(`${occupied(listPids(port))} after SIGTERM. Stop the listener yourself or choose another port.`);
}
