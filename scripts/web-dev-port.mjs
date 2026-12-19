import { execFileSync } from "node:child_process";

const PORT_TERM_WAIT_MS = 2500;
const PORT_KILL_WAIT_MS = 1500;
const POLL_INTERVAL_MS = 120;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function defaultListPids(targetPort) {
  try {
    if (process.platform === "win32") {
      const output = execFileSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" });
      return parseNetstatListeningPids(output, targetPort);
    }
    const output = execFileSync("lsof", ["-ti", `tcp:${targetPort}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    return parseLsofListeningPids(output);
  } catch {
    return [];
  }
}

function defaultSignalPids(pids, signal) {
  for (const pid of pids) {
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", [...(signal === "SIGKILL" ? ["/F"] : []), "/PID", pid]);
      } else {
        process.kill(Number(pid), signal);
      }
    } catch {
      // Process exited before the signal arrived.
    }
  }
}

/**
 * Reclaim the target loopback dev port when an earlier `npm run web` run left
 * a listener behind, so restarting does not fail immediately with EADDRINUSE.
 */
export async function reclaimPort(targetPort, deps = {}) {
  const listPids = deps.listPids ?? defaultListPids;
  const signalPids = deps.signalPids ?? defaultSignalPids;
  const sleep = deps.sleep ?? defaultSleep;
  const selfPid = deps.selfPid ?? process.pid;
  const termWaitMs = deps.termWaitMs ?? PORT_TERM_WAIT_MS;
  const killWaitMs = deps.killWaitMs ?? PORT_KILL_WAIT_MS;
  const pollIntervalMs = deps.pollIntervalMs ?? POLL_INTERVAL_MS;
  const log = deps.log ?? console.log;
  const warn = deps.warn ?? console.warn;

  const otherPids = () => listPids(targetPort).filter((pid) => Number(pid) !== selfPid);
  const waitForRelease = async (timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(pollIntervalMs);
      if (otherPids().length === 0) return true;
    }
    return otherPids().length === 0;
  };

  const pids = otherPids();
  if (pids.length === 0) return false;
  log(`pi-web: port ${targetPort} is in use by pid ${pids.join(", ")} — stopping it`);
  signalPids(pids, "SIGTERM");
  if (await waitForRelease(termWaitMs)) return true;
  const remaining = otherPids();
  if (remaining.length > 0) signalPids(remaining, "SIGKILL");
  if (!(await waitForRelease(killWaitMs))) {
    warn(`pi-web: port ${targetPort} is still held; starting anyway`);
    return false;
  }
  return true;
}
