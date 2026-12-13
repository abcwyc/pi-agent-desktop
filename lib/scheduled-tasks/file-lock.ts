import { mkdirSync } from "fs";
import { dirname } from "path";
import lockfile from "proper-lockfile";

/**
 * A cross-process lock around one short, synchronous read-decide-write.
 *
 * The store is synchronous on purpose (see store.ts), so the lock is too:
 * proper-lockfile's `lockSync` (an exclusive `mkdir`, which works the same on
 * Windows), retried with a blocking sleep. Only another process can hold it,
 * and only for one file write, so the wait is short. A lock left by a process
 * that died inside its section is older than `LOCK_STALE_MS` and is removed by
 * the next caller.
 */

export const LOCK_STALE_MS = 5_000;
const RETRY_SLEEP_MS = 10;

/** Another process held the lock for longer than the caller was willing to wait. */
export class ScheduledTasksLockedError extends Error {
  readonly code = "ELOCKED";
  constructor(message = "Another process holds the scheduled tasks lock") {
    super(message);
    this.name = "ScheduledTasksLockedError";
  }
}

const sleepCell = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms: number): void {
  Atomics.wait(sleepCell, 0, 0, ms);
}

/**
 * Run `fn` while holding the lock at `lockPath` (a directory that exists only
 * while held). Throws ScheduledTasksLockedError after `waitMs`.
 */
export function withFileLockSync<T>(lockPath: string, fn: () => T, options: { waitMs?: number } = {}): T {
  const waitMs = options.waitMs ?? 2_000;
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + waitMs;
  let release: () => void;
  for (;;) {
    try {
      // `lockfilePath` names the lock itself; the target path is only proper-lockfile's key.
      release = lockfile.lockSync(lockPath, {
        realpath: false,
        lockfilePath: lockPath,
        stale: LOCK_STALE_MS,
        // The section is synchronous and short, so a refresh never comes due;
        // a compromise is logged rather than thrown from a timer.
        onCompromised: (error: Error) => {
          console.warn(`[pi-web] a scheduled tasks lock was compromised: ${error.message}`);
        },
      });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ELOCKED") throw error;
      if (Date.now() >= deadline) throw new ScheduledTasksLockedError();
      sleepSync(RETRY_SLEEP_MS);
    }
  }
  try {
    return fn();
  } finally {
    try {
      release();
    } catch {
      // Already removed as stale by another process; nothing left to release.
    }
  }
}
