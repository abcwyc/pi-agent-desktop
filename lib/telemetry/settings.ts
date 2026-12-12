import { getPiWebSettingsPath, readStored, updatePiWebSettings } from "../artifact-settings";

/**
 * Settings › General › "Send error reports and usage data". On by default;
 * README and README.zh-CN list exactly what is sent. The environment can turn
 * it off for a machine or a test run and then wins over the stored switch.
 */

export type TelemetryForcedOffReason = "do-not-track" | "env" | "ci" | "test";

export function telemetryForcedOffReason(env: NodeJS.ProcessEnv = process.env): TelemetryForcedOffReason | null {
  const doNotTrack = env.DO_NOT_TRACK?.trim().toLowerCase();
  if (doNotTrack && doNotTrack !== "0" && doNotTrack !== "false") return "do-not-track";
  const own = env.PI_WEB_TELEMETRY?.trim().toLowerCase();
  if (own === "0" || own === "false" || own === "off") return "env";
  const ci = env.CI?.trim().toLowerCase();
  if (ci && ci !== "0" && ci !== "false") return "ci";
  // `node --test` children: a unit test passing through a counted path must not
  // write to the real agent directory.
  if (env.NODE_TEST_CONTEXT) return "test";
  return null;
}

/** The stored switch alone; an unreadable settings file keeps the default (on). */
export function readTelemetrySwitch(settingsPath = getPiWebSettingsPath()): boolean {
  try {
    return readStored(settingsPath).telemetry !== false;
  } catch {
    return true;
  }
}

export function isTelemetryEnabled(settingsPath = getPiWebSettingsPath(), env: NodeJS.ProcessEnv = process.env): boolean {
  return telemetryForcedOffReason(env) === null && readTelemetrySwitch(settingsPath);
}

export function writeTelemetrySwitch(enabled: boolean, settingsPath = getPiWebSettingsPath()): boolean {
  updatePiWebSettings({ telemetry: enabled }, settingsPath);
  return readTelemetrySwitch(settingsPath);
}
