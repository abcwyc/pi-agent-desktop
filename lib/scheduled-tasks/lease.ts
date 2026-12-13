import { mkdirSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { writePrivateFileAtomicSync } from "../atomic-file";
import { withFileLockSync } from "./file-lock";

/**
 * Only one process may fire scheduled tasks. A dev server and the desktop app
 * both read ~/.pi/agent, so without this each would start every task.
 */

export const LEASE_STALE_MS = 90_000;

export interface Lease {
  pid: number;
  startedAt: string;
  heartbeatAt: string;
}

export interface LeaseInfo extends Lease {
  /** True when the heartbeat is inside the takeover window. */
  fresh: boolean;
  /** True when the OS still reports the owner process. */
  alive: boolean;
}

export function leasePath(dir: string): string {
  return join(dir, "scheduler.lock");
}

/**
 * Held while a process reads the lease, decides and writes it. Without it two
 * processes taking over a stale lease could each write and then read back
 * their own write (A writes, A reads A, B writes, B reads B) and both fire.
 */
export function leaseTakeoverLockPath(dir: string): string {
  return join(dir, "scheduler.lock.takeover");
}

/** A takeover check is one file read and write; past this, give up until the next tick. */
const TAKEOVER_LOCK_WAIT_MS = 1_000;

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readLease(path: string): Lease | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Lease>;
    if (typeof parsed.pid !== "number" || typeof parsed.heartbeatAt !== "string") return null;
    return { pid: parsed.pid, startedAt: String(parsed.startedAt ?? parsed.heartbeatAt), heartbeatAt: parsed.heartbeatAt };
  } catch {
    return null;
  }
}

/** Read the current owner without trying to acquire its lease. */
export function readLeaseInfo(
  dir: string,
  options: { now?: Date; alive?: (pid: number) => boolean } = {},
): LeaseInfo | null {
  const lease = readLease(leasePath(dir));
  if (!lease) return null;
  const now = options.now ?? new Date();
  const alive = options.alive ?? isPidAlive;
  return {
    ...lease,
    fresh: now.getTime() - new Date(lease.heartbeatAt).getTime() < LEASE_STALE_MS,
    alive: alive(lease.pid),
  };
}

/**
 * Take the lease, or refresh it when this process already holds it. The read,
 * the decision and the write happen under the takeover lock, so only one
 * process can win a takeover. Returns false when that lock stays busy (another
 * process is deciding right now); the next tick tries again.
 */
export function acquireLease(
  dir: string,
  options: { pid?: number; now?: Date; alive?: (pid: number) => boolean } = {},
): boolean {
  const pid = options.pid ?? process.pid;
  const now = options.now ?? new Date();
  const alive = options.alive ?? isPidAlive;
  const path = leasePath(dir);
  mkdirSync(dir, { recursive: true });
  try {
    return withFileLockSync(leaseTakeoverLockPath(dir), () => {
      const current = readLease(path);
      if (current && current.pid !== pid) {
        const fresh = now.getTime() - new Date(current.heartbeatAt).getTime() < LEASE_STALE_MS;
        if (fresh && alive(current.pid)) return false;
      }
      const lease: Lease = {
        pid,
        startedAt: current && current.pid === pid ? current.startedAt : now.toISOString(),
        heartbeatAt: now.toISOString(),
      };
      writePrivateFileAtomicSync(path, `${JSON.stringify(lease)}\n`);
      return true;
    }, { waitMs: TAKEOVER_LOCK_WAIT_MS });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOCKED") return false;
    throw error;
  }
}

export function releaseLease(dir: string, pid = process.pid): void {
  const path = leasePath(dir);
  try {
    withFileLockSync(leaseTakeoverLockPath(dir), () => {
      if (readLease(path)?.pid === pid) rmSync(path, { force: true });
    }, { waitMs: TAKEOVER_LOCK_WAIT_MS });
  } catch (error) {
    // Left in place, the lease goes stale and is taken over like a dead owner's.
    if ((error as NodeJS.ErrnoException).code !== "ELOCKED") throw error;
  }
}
