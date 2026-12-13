import { APP_VERSION } from "../branding";
import { DESKTOP_API_TOKEN_ENV } from "../desktop-api";
import { isDesktopServer } from "../desktop-server-token";
import {
  finishedDays,
  flushTelemetry,
  loadTelemetryFile,
  localDayKey,
  pruneDays,
  removeTelemetryDays,
  telemetryEnabledNow,
  type TelemetryDay,
} from "./store";

/**
 * Sends finished days (never today, which is still counting) once in a while:
 * a minute after the server starts, then every hour, so a computer that is on
 * every day reports each day once. A day stays on disk until the receiver
 * answers 2xx; an offline machine keeps at most MAX_KEPT_DAYS of them.
 */

export const DEFAULT_TELEMETRY_URL = "https://pi-telemetry.348580.xyz/v1/report";
export const TELEMETRY_SCHEMA_VERSION = 1;
const FIRST_SEND_DELAY_MS = 60_000;
const SEND_INTERVAL_MS = 60 * 60_000;
const SEND_TIMEOUT_MS = 15_000;

export interface TelemetryReport {
  schema: number;
  installId: string;
  appVersion: string;
  platform: string;
  arch: string;
  channel: "desktop" | "web";
  days: Array<{ day: string } & TelemetryDay>;
}

export function telemetryUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.PI_WEB_TELEMETRY_URL?.trim();
  const url = configured || DEFAULT_TELEMETRY_URL;
  try {
    const parsed = new URL(url);
    // Plain http only for a receiver on this computer (development, tests).
    const local = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]";
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && local)) return parsed.toString();
  } catch {
    // fall through
  }
  return null;
}

export function buildTelemetryReport(today: string, env: NodeJS.ProcessEnv = process.env): TelemetryReport | null {
  const file = loadTelemetryFile();
  pruneDays(file);
  const days = finishedDays(file, today)
    .map((day) => ({ day, ...file.days[day] }))
    .filter((day) => Object.keys(day.usage).length > 0 || day.errors.length > 0);
  if (days.length === 0) return null;
  return {
    schema: TELEMETRY_SCHEMA_VERSION,
    installId: file.installId,
    appVersion: APP_VERSION,
    platform: process.platform,
    arch: process.arch,
    channel: (env === process.env ? isDesktopServer() : Boolean(env[DESKTOP_API_TOKEN_ENV])) ? "desktop" : "web",
    days,
  };
}

type TelemetryUploaderGlobal = typeof globalThis & {
  __piTelemetryUploader?: { timer: ReturnType<typeof setTimeout> | null; sending: Promise<boolean> | null };
};

function uploaderState() {
  const global = globalThis as TelemetryUploaderGlobal;
  global.__piTelemetryUploader ??= { timer: null, sending: null };
  return global.__piTelemetryUploader;
}

/** Sends what is waiting. Resolves true when something was accepted. */
export function sendPendingTelemetry(fetchImpl: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const state = uploaderState();
  if (state.sending) return state.sending;
  state.sending = (async () => {
    if (!telemetryEnabledNow()) return false;
    const url = telemetryUrl(env);
    if (!url) return false;
    const today = localDayKey();
    const report = buildTelemetryReport(today, env);
    if (!report) {
      // Empty finished days only take space.
      const file = loadTelemetryFile();
      const stale = finishedDays(file, today);
      if (stale.length > 0) removeTelemetryDays(stale);
      return false;
    }
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": `pi-agent-desktop/${APP_VERSION}` },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!response.ok) return false;
      // The switch may have been turned off while the request was out.
      removeTelemetryDays(finishedDays(loadTelemetryFile(), today));
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    state.sending = null;
  });
  return state.sending;
}

export function startTelemetryUploader(): void {
  const state = uploaderState();
  if (state.timer) return;
  const tick = (delay: number) => {
    state.timer = setTimeout(() => {
      void sendPendingTelemetry().finally(() => tick(SEND_INTERVAL_MS));
    }, delay);
    state.timer.unref?.();
  };
  tick(FIRST_SEND_DELAY_MS);
}

export function stopTelemetryForShutdown(): void {
  flushTelemetry();
}
