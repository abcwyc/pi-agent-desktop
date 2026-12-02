"use client";

// Fork-owned: moving the sidebar's pins and archive out of localStorage (#272).
//
// The desktop webview's localStorage belongs to one origin (`127.0.0.1:<port>`):
// when the app's server comes up on another port (the last one still held by
// an old process after an upgrade), every pin and archived row was gone. These
// flags now live in `<agentDir>/pi-web-session-state.json` like upstream's
// (`lib/session-ui-state.ts`); this module reads what an older build left in
// localStorage, turns it into ui-state requests and clears it once the server
// took every one of them. Until then the sidebar shows the old flags, so a
// slow first read never flashes archived rows back in.

import { APP_PREF_KEYS, getPrefJson, removePref } from "./app-prefs";
import {
  chunkForSessionUiRequests,
  SESSION_ID_PATTERN,
  type SessionUiStateRequest,
} from "./session-ui-state-shared";

const MAX_PROJECT_STRING_LENGTH = 4096;

/** The localStorage keys an older build kept the flags in. */
export const LEGACY_SESSION_UI_KEYS = [
  APP_PREF_KEYS.pinnedSessions,
  APP_PREF_KEYS.pinnedChats,
  APP_PREF_KEYS.archivedSessions,
  APP_PREF_KEYS.archivedChats,
  APP_PREF_KEYS.pinnedProjects,
  APP_PREF_KEYS.archivedProjects,
] as const;

export interface LegacySessionUiFlags {
  pinnedSessionIds: string[];
  archivedSessionIds: string[];
  pinnedProjectRoots: string[];
  archivedProjectRoots: string[];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

const isSessionId = (id: string) => SESSION_ID_PATTERN.test(id);
const isProjectRoot = (root: string) => root.length > 0 && root.length <= MAX_PROJECT_STRING_LENGTH && root !== "__proto__";

/**
 * Flags as stored by an older build. Project and chat sessions shared one id
 * space there as here, so both lists merge; entries the server would refuse
 * (not a session id, an over-long root) are dropped instead of failing the lot.
 */
export function parseLegacySessionUiFlags(read: (key: (typeof LEGACY_SESSION_UI_KEYS)[number]) => unknown): LegacySessionUiFlags {
  return {
    pinnedSessionIds: unique([...strings(read(APP_PREF_KEYS.pinnedSessions)), ...strings(read(APP_PREF_KEYS.pinnedChats))]).filter(isSessionId),
    archivedSessionIds: unique([...strings(read(APP_PREF_KEYS.archivedSessions)), ...strings(read(APP_PREF_KEYS.archivedChats))]).filter(isSessionId),
    pinnedProjectRoots: unique(strings(read(APP_PREF_KEYS.pinnedProjects))).filter(isProjectRoot),
    archivedProjectRoots: unique(strings(read(APP_PREF_KEYS.archivedProjects))).filter(isProjectRoot),
  };
}

export function readLegacySessionUiFlags(): LegacySessionUiFlags {
  return parseLegacySessionUiFlags((key) => getPrefJson<unknown>(key));
}

export function hasLegacySessionUiFlags(flags: LegacySessionUiFlags): boolean {
  return flags.pinnedSessionIds.length > 0
    || flags.archivedSessionIds.length > 0
    || flags.pinnedProjectRoots.length > 0
    || flags.archivedProjectRoots.length > 0;
}

/**
 * The requests that carry `flags` into the server state, merged with what it
 * holds already. Pins go first and archives after: pin and archive exclude
 * each other there, and a row both pinned and archived was out of sight in the
 * old sidebar, so it stays archived. Projects are keyed by their root, as the
 * sidebar groups them.
 */
export function legacySessionUiRequests(flags: LegacySessionUiFlags): SessionUiStateRequest[] {
  const requests: SessionUiStateRequest[] = [];
  for (const ids of chunkForSessionUiRequests(flags.pinnedSessionIds)) requests.push({ action: "set", ids, pinned: true });
  for (const ids of chunkForSessionUiRequests(flags.archivedSessionIds)) requests.push({ action: "set", ids, archived: true });
  for (const root of flags.pinnedProjectRoots) requests.push({ action: "pin-project", projectKey: root, root, pinned: true });
  for (const root of flags.archivedProjectRoots) requests.push({ action: "archive-project", projectKey: root, root, archived: true });
  return requests;
}

export function clearLegacySessionUiFlags(): void {
  for (const key of LEGACY_SESSION_UI_KEYS) removePref(key);
}
