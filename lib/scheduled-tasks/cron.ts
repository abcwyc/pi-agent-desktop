import { Cron } from "croner";
import { MIN_INTERVAL_MINUTES, ScheduledTaskValidationError } from "./types";

interface Schedule {
  cron: Cron;
  /** The first slot strictly after `from`; see nextSlot(). */
  next(from: Date): Date | null;
}

/** How many upcoming runs are compared to find the shortest gap. */
const INTERVAL_SAMPLE = 100;

export function systemTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function build(expr: string, timezone: string): Schedule {
  // Six and seven field patterns add seconds and years; the UI offers neither.
  if (expr.trim().split(/\s+/).length !== 5) {
    throw new ScheduledTaskValidationError("cron expression must have exactly five fields", "scheduled.error.cronFields");
  }
  try {
    const cron = new Cron(expr.trim(), { timezone, paused: true });
    // croner validates the timezone lazily, on the first date it computes.
    cron.nextRun(new Date());
    return { cron, next: (from) => nextSlot(cron, timezone, from) };
  } catch (error) {
    if (error instanceof ScheduledTaskValidationError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw /timezone/i.test(message)
      ? new ScheduledTaskValidationError(`invalid timezone: ${timezone}`, "scheduled.error.timezone", { zone: timezone })
      : new ScheduledTaskValidationError(`invalid cron expression: ${expr}`, "scheduled.error.cronInvalid", { expr });
  }
}

/** Throws ScheduledTaskValidationError for an unusable expression, timezone or cadence. */
export function validateCron(expr: string, timezone: string, from: Date = new Date()): void {
  const runs = forwardRuns(build(expr, timezone), INTERVAL_SAMPLE, from);
  for (let index = 1; index < runs.length; index += 1) {
    const gapMinutes = (runs[index].getTime() - runs[index - 1].getTime()) / 60_000;
    if (gapMinutes < MIN_INTERVAL_MINUTES) {
      throw new ScheduledTaskValidationError(
        `runs must be at least ${MIN_INTERVAL_MINUTES} minutes apart`,
        "scheduled.error.interval",
        { minutes: MIN_INTERVAL_MINUTES },
      );
    }
  }
}

// Daylight saving time. A local time skipped by a spring-forward gap runs once, at the
// shifted instant (01:30 in a 01:00 -> 02:00 gap runs at 02:30 new time); when that
// instant is also a slot of its own (an hourly job's 02:00), the two are one run. A
// local time repeated by a fall-back runs once, at the occurrence croner picks (the
// first for whole-hour shifts such as London's or New York's).
//
// croner 10.0.1 gets parts of this wrong: nextRuns() lists a merged instant twice,
// nextRun() from inside a repeated hour can return an earlier occurrence (before
// `from`), and the backward search can land after its reference. So every helper below
// is built on nextSlot(), and previousRuns() is only a hint checked against it.

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's UTC offset at `date`, in ms (east positive). */
function zoneOffsetMs(date: Date, timezone: string): number {
  let format = offsetFormatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    offsetFormatters.set(timezone, format);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(date)) part[type] = Number(value);
  const wall = Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
  return wall - Math.floor(date.getTime() / 1000) * 1000;
}

const MINUTE_MS = 60_000;
const MAX_REPEAT_STEPS = 24 * 60;

/** The first slot strictly after `from`. */
function nextSlot(cron: Cron, timezone: string, from: Date): Date | null {
  let probe = from;
  for (let step = 0; step < MAX_REPEAT_STEPS; step += 1) {
    const run = cron.nextRun(probe);
    if (!run || run.getTime() > from.getTime()) return run;
    // `probe` lies in the second pass of a repeated hour and croner answered with the
    // earlier occurrence of the next matching wall time, which already ran. Its later
    // occurrence is not a slot, and nothing between `probe` and it matched, so go on
    // from there.
    const shift = zoneOffsetMs(run, timezone) - zoneOffsetMs(probe, timezone);
    probe = new Date(Math.max(run.getTime() + shift, probe.getTime() + MINUTE_MS));
  }
  return null;
}

/** `count` slots strictly after `from`, strictly increasing. */
function forwardRuns(schedule: Schedule, count: number, from: Date): Date[] {
  const runs: Date[] = [];
  let cursor: Date | null = from;
  while (runs.length < count) {
    cursor = schedule.next(cursor);
    if (!cursor) break;
    runs.push(cursor);
  }
  return runs;
}

export function nextCronRuns(expr: string, timezone: string, count: number, from: Date = new Date()): Date[] {
  return forwardRuns(build(expr, timezone), count, from);
}

export function nextCronRun(expr: string, timezone: string, from: Date = new Date()): Date | null {
  return build(expr, timezone).next(from);
}

/** Newest slot at or before `at`. */
export function previousCronRun(expr: string, timezone: string, at: Date): Date | null {
  // croner's previousRuns() works in whole seconds and leaves out the slot equal to
  // the reference's second. Looking one second ahead yields the newest slot at or
  // before trunc(at), and slots fall on whole seconds, so none after `at` can appear.
  const schedule = build(expr, timezone);
  let candidate: Date | null;
  try {
    candidate = schedule.cron.previousRuns(1, new Date(at.getTime() + 1000))[0] ?? null;
  } catch {
    // croner 10.0.1's backward search throws (TypeError) when it steps into a short
    // month under a `*` day field, e.g. "0 9 * 4 *" from any date outside April.
    // Its forward search is sound, so find the slot from there instead.
    return lastSlotAtOrBefore(schedule, at);
  }
  // Around a DST change the backward search can return an instant after `at` (a slot
  // shifted out of a spring-forward gap) or skip slots the forward search yields.
  if (candidate && isNewestSlot(schedule, candidate, at.getTime())) return candidate;
  return lastSlotAtOrBefore(schedule, at);
}

/** Whether `slot` is a slot, at or before `atMs`, with no other slot after it up to `atMs`. */
function isNewestSlot(schedule: Schedule, slot: Date, atMs: number): boolean {
  const slotMs = slot.getTime();
  if (slotMs > atMs) return false;
  if (schedule.next(new Date(slotMs - 1000))?.getTime() !== slotMs) return false;
  const next = schedule.next(slot);
  return !next || next.getTime() > atMs;
}

const HOUR_MS = 3_600_000;
const LOOKBACK_LIMIT_MS = 20 * 366 * 24 * HOUR_MS;

/** Newest slot at or before `at`, using only forward searches. */
function lastSlotAtOrBefore(schedule: Schedule, at: Date): Date | null {
  const atMs = at.getTime();
  let lo: Date | null = null;
  for (let span = HOUR_MS; !lo && span <= LOOKBACK_LIMIT_MS; span *= 2) {
    const first = schedule.next(new Date(atMs - span));
    if (first && first.getTime() <= atMs) lo = first;
  }
  if (!lo) return null;
  // Every slot after `lo` and at or before `at` lies at or before `hi`.
  let hi = atMs;
  for (;;) {
    const next = schedule.next(lo);
    if (!next || next.getTime() > hi) return lo;
    lo = next;
    const mid = Math.floor((lo.getTime() + hi) / 2);
    const probe = schedule.next(new Date(mid));
    if (probe && probe.getTime() <= hi) lo = probe;
    else hi = mid;
  }
}

/** Slots strictly after `since` and strictly before `until`, capped at `limit`. */
export function countCronSlotsBetween(
  expr: string,
  timezone: string,
  since: Date,
  until: Date,
  limit = 1000,
): number {
  const schedule = build(expr, timezone);
  let count = 0;
  let cursor: Date | null = since;
  while (count < limit) {
    cursor = schedule.next(cursor);
    if (!cursor || cursor.getTime() >= until.getTime()) break;
    count += 1;
  }
  return count;
}
