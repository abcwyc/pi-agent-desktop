import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { defaultAgentDir as getAgentDir } from "../agent-dir";
import { APP_VERSION } from "../branding";
import { writePrivateFileAtomicSync } from "../atomic-file";
import { userHome } from "../user-home";
import { getPiWebSettingsPath } from "../artifact-settings";
import { describeErrorValue, isCancellation } from "./error-value";
import { isTelemetryEnabled } from "./settings";
import {
  isValidUsageName,
  sanitizeErrorKind,
  sanitizeErrorMessage,
  sanitizeStack,
  type SanitizeContext,
} from "./sanitize";

/**
 * Error reports and feature counts, kept per local day in
 * `<agentDir>/pi-web/telemetry.json` until the uploader sends a finished day
 * (lib/telemetry/uploader.ts). Nothing is recorded while the switch is off, and
 * turning it off deletes what was waiting.
 */

export const TELEMETRY_FILE_VERSION = 1;
export const MAX_USAGE_KEYS_PER_DAY = 300;
export const MAX_USAGE_COUNT = 1_000_000;
export const MAX_ERRORS_PER_DAY = 100;
export const MAX_KEPT_DAYS = 14;

export type TelemetryErrorSource = "server" | "client";

export interface TelemetryErrorRecord {
  source: TelemetryErrorSource;
  kind: string;
  message: string;
  stack?: string;
  /** Where it happened, as the app names it (a route pattern, a page view). */
  where?: string;
  /** The version it happened in: a day kept across an update is sent by the next version. */
  appVersion?: string;
  count: number;
  firstAt: string;
  lastAt: string;
}

export interface TelemetryDay {
  usage: Record<string, number>;
  errors: TelemetryErrorRecord[];
}

export interface TelemetryFile {
  version: number;
  installId: string;
  days: Record<string, TelemetryDay>;
}

export interface TelemetryErrorInput {
  source: TelemetryErrorSource;
  kind?: unknown;
  message?: unknown;
  stack?: unknown;
  where?: unknown;
}

export function localDayKey(at: Date = new Date()): string {
  const year = at.getFullYear();
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function emptyTelemetryFile(installId: string = randomUUID()): TelemetryFile {
  return { version: TELEMETRY_FILE_VERSION, installId, days: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_VERSION_PATTERN = /^[\w.+-]{1,40}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Whatever of a stored file is well formed; the rest is dropped. */
export function parseTelemetryFile(raw: unknown): TelemetryFile {
  if (!isRecord(raw)) return emptyTelemetryFile();
  const installId = typeof raw.installId === "string" && UUID_PATTERN.test(raw.installId) ? raw.installId : randomUUID();
  const file = emptyTelemetryFile(installId);
  if (!isRecord(raw.days)) return file;
  for (const [day, value] of Object.entries(raw.days)) {
    if (!DAY_PATTERN.test(day) || !isRecord(value)) continue;
    const usage: Record<string, number> = {};
    if (isRecord(value.usage)) {
      for (const [name, count] of Object.entries(value.usage)) {
        if (isValidUsageName(name) && typeof count === "number" && Number.isFinite(count) && count > 0) {
          usage[name] = Math.min(Math.floor(count), MAX_USAGE_COUNT);
        }
      }
    }
    // Only the fields a record has: anything else in the file never reaches a report.
    const errors = Array.isArray(value.errors)
      ? value.errors.flatMap((error): TelemetryErrorRecord[] => {
        if (
          !isRecord(error)
          || (error.source !== "server" && error.source !== "client")
          || typeof error.kind !== "string"
          || typeof error.message !== "string"
          || typeof error.count !== "number"
        ) return [];
        return [{
          source: error.source,
          kind: error.kind,
          message: error.message,
          ...(typeof error.stack === "string" ? { stack: error.stack } : {}),
          ...(typeof error.where === "string" ? { where: error.where } : {}),
          ...(typeof error.appVersion === "string" && APP_VERSION_PATTERN.test(error.appVersion) ? { appVersion: error.appVersion } : {}),
          count: error.count,
          firstAt: typeof error.firstAt === "string" ? error.firstAt : "",
          lastAt: typeof error.lastAt === "string" ? error.lastAt : "",
        }];
      }).slice(0, MAX_ERRORS_PER_DAY)
      : [];
    file.days[day] = { usage, errors };
  }
  return file;
}

function dayOf(file: TelemetryFile, day: string): TelemetryDay {
  let record = file.days[day];
  if (!record) {
    record = { usage: {}, errors: [] };
    file.days[day] = record;
  }
  return record;
}

export function addUsage(file: TelemetryFile, day: string, name: string, count = 1): boolean {
  if (!isValidUsageName(name) || !Number.isFinite(count) || count <= 0) return false;
  const record = dayOf(file, day);
  if (!(name in record.usage) && Object.keys(record.usage).length >= MAX_USAGE_KEYS_PER_DAY) return false;
  record.usage[name] = Math.min((record.usage[name] ?? 0) + Math.floor(count), MAX_USAGE_COUNT);
  return true;
}

/** Records an already-sanitized error; the same kind, message, top frame and version only count up. */
export function addSanitizedError(
  file: TelemetryFile,
  day: string,
  error: Omit<TelemetryErrorRecord, "count" | "firstAt" | "lastAt">,
  at: Date = new Date(),
): boolean {
  const record = dayOf(file, day);
  const topFrame = error.stack?.split("\n", 1)[0] ?? "";
  const existing = record.errors.find((item) => (
    item.source === error.source
    && item.kind === error.kind
    && item.message === error.message
    && item.appVersion === error.appVersion
    && (item.stack?.split("\n", 1)[0] ?? "") === topFrame
  ));
  const iso = at.toISOString();
  if (existing) {
    existing.count = Math.min(existing.count + 1, MAX_USAGE_COUNT);
    existing.lastAt = iso;
    return true;
  }
  if (record.errors.length >= MAX_ERRORS_PER_DAY) return false;
  record.errors.push({ ...error, count: 1, firstAt: iso, lastAt: iso });
  return true;
}

export function sanitizeErrorInput(input: TelemetryErrorInput, context: SanitizeContext): Omit<TelemetryErrorRecord, "count" | "firstAt" | "lastAt"> {
  const stack = sanitizeStack(input.stack, context);
  const where = typeof input.where === "string" && input.where
    ? sanitizeErrorMessage(input.where, context).slice(0, 120)
    : undefined;
  return {
    source: input.source,
    kind: sanitizeErrorKind(input.kind),
    message: sanitizeErrorMessage(input.message, context),
    ...(stack ? { stack } : {}),
    ...(where ? { where } : {}),
  };
}

/** Drops days older than the newest `MAX_KEPT_DAYS`, so an offline machine never grows the file. */
export function pruneDays(file: TelemetryFile, keep = MAX_KEPT_DAYS): void {
  const days = Object.keys(file.days).sort();
  for (const day of days.slice(0, Math.max(0, days.length - keep))) delete file.days[day];
}

export function finishedDays(file: TelemetryFile, today: string): string[] {
  return Object.keys(file.days).filter((day) => day < today).sort();
}

// ── Runtime: one store per server process (globalThis survives dev hot reload) ──

interface TelemetryRuntime {
  path: string;
  settingsPath: string;
  file: TelemetryFile | null;
  dirty: boolean;
  flushTimer: ReturnType<typeof setTimeout> | null;
  enabledCache: { value: boolean; at: number } | null;
}

const FLUSH_DELAY_MS = 15_000;
const ENABLED_CACHE_MS = 10_000;

type TelemetryGlobal = typeof globalThis & { __piTelemetry?: TelemetryRuntime };

export function getTelemetryPath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web", "telemetry.json");
}

function runtime(): TelemetryRuntime {
  const global = globalThis as TelemetryGlobal;
  if (!global.__piTelemetry) {
    global.__piTelemetry = {
      path: getTelemetryPath(),
      settingsPath: getPiWebSettingsPath(),
      file: null,
      dirty: false,
      flushTimer: null,
      enabledCache: null,
    };
  }
  return global.__piTelemetry;
}

/** For tests: point the store at other files and forget what it holds. */
export function resetTelemetryRuntime(paths?: { path: string; settingsPath: string }): void {
  const state = runtime();
  if (state.flushTimer) clearTimeout(state.flushTimer);
  Object.assign(state, {
    path: paths?.path ?? getTelemetryPath(),
    settingsPath: paths?.settingsPath ?? getPiWebSettingsPath(),
    file: null,
    dirty: false,
    flushTimer: null,
    enabledCache: null,
  });
}

export function telemetryEnabledNow(): boolean {
  const state = runtime();
  const now = Date.now();
  if (state.enabledCache && now - state.enabledCache.at < ENABLED_CACHE_MS) return state.enabledCache.value;
  const value = isTelemetryEnabled(state.settingsPath);
  state.enabledCache = { value, at: now };
  return value;
}

export function forgetTelemetryEnabledCache(): void {
  runtime().enabledCache = null;
}

export function loadTelemetryFile(): TelemetryFile {
  const state = runtime();
  if (state.file) return state.file;
  let raw: unknown = null;
  try {
    if (existsSync(state.path)) raw = JSON.parse(readFileSync(state.path, "utf8"));
  } catch {
    raw = null;
  }
  state.file = parseTelemetryFile(raw);
  if (!raw) state.dirty = true;
  return state.file;
}

export function flushTelemetry(): void {
  const state = runtime();
  if (state.flushTimer) {
    clearTimeout(state.flushTimer);
    state.flushTimer = null;
  }
  if (!state.file || !state.dirty) return;
  try {
    mkdirSync(dirname(state.path), { recursive: true });
    writePrivateFileAtomicSync(state.path, JSON.stringify(state.file));
    state.dirty = false;
  } catch {
    // Telemetry never breaks the app; the next change tries again.
  }
}

function markDirty(): void {
  const state = runtime();
  state.dirty = true;
  if (state.flushTimer) return;
  state.flushTimer = setTimeout(() => {
    state.flushTimer = null;
    flushTelemetry();
  }, FLUSH_DELAY_MS);
  state.flushTimer.unref?.();
}

export function sanitizeContext(): SanitizeContext {
  const homes = new Set<string>();
  for (const home of [safeHome(userHome), safeHome(homedir), process.env.HOME, process.env.USERPROFILE]) {
    if (home && home.length > 1) homes.add(home);
  }
  return { homes: [...homes], appRoot: process.cwd() };
}

function safeHome(read: () => string): string | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** Counts one use of a feature today. A no-op while the switch is off. */
export function recordUsage(name: string, count = 1): void {
  try {
    if (!telemetryEnabledNow()) return;
    if (addUsage(loadTelemetryFile(), localDayKey(), name, count)) markDirty();
  } catch {
    // Never let counting break the feature it counts.
  }
}

/** Records an error (scrubbed here, before it is kept). A no-op while the switch is off. */
export function recordError(input: TelemetryErrorInput): void {
  try {
    if (!telemetryEnabledNow()) return;
    const error = sanitizeErrorInput(input, sanitizeContext());
    if (addSanitizedError(loadTelemetryFile(), localDayKey(), { ...error, appVersion: APP_VERSION })) markDirty();
  } catch {
    // Reporting an error must not raise another one.
  }
}

export function recordErrorValue(source: TelemetryErrorSource, error: unknown, where?: string): void {
  if (isCancellation(error)) return;
  recordError({ source, ...describeErrorValue(error), where });
}

/** The switch was turned off: nothing waiting is ever sent. The install id stays. */
export function clearPendingTelemetry(): void {
  const state = runtime();
  const file = loadTelemetryFile();
  file.days = {};
  state.dirty = true;
  flushTelemetry();
}

/** For the uploader: removes days the server acknowledged. */
export function removeTelemetryDays(days: string[]): void {
  const file = loadTelemetryFile();
  for (const day of days) delete file.days[day];
  markDirty();
  flushTelemetry();
}
