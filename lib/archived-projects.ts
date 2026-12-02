"use client";

// Fork-owned: the sidebar's project archive. Archived project roots leave the
// project list for the Archive group at its bottom; their sessions stay
// readable there, but a new session needs the project restored first (or the
// folder picked again through "Add project", which restores it). The sidebar
// and AppShell both read this store: AppShell's own new-session entry points
// (keyboard shortcut, native app menu, composer folder pick) must honour it too.

import { useSyncExternalStore } from "react";
import { APP_PREF_KEYS, getPref, getPrefJson, removePref, setPref } from "./app-prefs";
import type { SessionUiStateRequest } from "./session-ui-state-shared";

// The archive lives in the server's session UI state (`archivedProjects` in
// `pi-web-session-state.json`, #272): localStorage belongs to one webview
// origin, and the desktop server's port can change. The sidebar owns the
// state (`useSessionUiState`) and feeds this store through
// `bindArchivedProjects()`; until it has, the store shows what an older build
// left in localStorage, which the sidebar then migrates.

const EMPTY: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
let cached: ReadonlySet<string> | null = null;
type Writer = (request: SessionUiStateRequest) => Promise<boolean>;
let writer: Writer | null = null;

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function emit(): void {
  listeners.forEach((cb) => cb());
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
}

/** Archived project roots; one stable Set per change so it can be a snapshot. */
export function readArchivedProjects(): ReadonlySet<string> {
  if (cached) return cached;
  // Before the server state arrived: an older build's localStorage copy.
  const stored = getPrefJson<unknown>(APP_PREF_KEYS.archivedProjects);
  cached = Array.isArray(stored)
    ? new Set(stored.filter((root): root is string => typeof root === "string"))
    : EMPTY;
  return cached;
}

function setCached(next: ReadonlySet<string>): void {
  if (cached && sameSet(cached, next)) return;
  cached = next.size === 0 ? EMPTY : next;
  emit();
}

/**
 * The sidebar hands over the server's archived roots and its write path. The
 * roots are adopted only once its state is synced; pass `write: null` on
 * unmount.
 */
export function bindArchivedProjects(roots: ReadonlySet<string> | null, write: Writer | null): void {
  writer = write;
  if (roots) setCached(roots);
}

/** POST the change through the sidebar's queue, or directly while no sidebar is mounted. */
function persist(request: SessionUiStateRequest): void {
  if (writer) {
    void writer(request);
    return;
  }
  void fetch("/api/sessions/ui-state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    cache: "no-store",
  }).catch(() => {});
}

export function archiveProjectRoot(projectRoot: string): void {
  const current = readArchivedProjects();
  if (current.has(projectRoot)) return;
  setCached(new Set([...current, projectRoot]));
  persist({ action: "archive-project", projectKey: projectRoot, root: projectRoot, archived: true });
}

/** Returns true when the root was archived (and is now restored). */
export function restoreProjectRoot(projectRoot: string): boolean {
  const current = readArchivedProjects();
  if (!current.has(projectRoot)) return false;
  const next = new Set(current);
  next.delete(projectRoot);
  setCached(next);
  persist({ action: "archive-project", projectKey: projectRoot, root: projectRoot, archived: false });
  return true;
}

/**
 * The archived project `cwd` belongs to, or null. A worktree checkout is not
 * under its project root on disk, so the session list supplies the mapping.
 */
export function archivedProjectRootFor(
  cwd: string,
  sessions: readonly { cwd: string; projectRoot?: string | null }[],
  archived: ReadonlySet<string> = readArchivedProjects(),
): string | null {
  if (archived.has(cwd)) return cwd;
  for (const session of sessions) {
    if (session.cwd !== cwd) continue;
    const root = session.projectRoot ?? session.cwd;
    if (archived.has(root)) return root;
  }
  return null;
}

/** Server render and hydration see an empty archive; the client store takes over after. */
export function useArchivedProjects(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, readArchivedProjects, () => EMPTY);
}

// The Archive group's own fold. Folded by default: "1" only while expanded.
const readArchiveExpanded = () => getPref(APP_PREF_KEYS.archiveExpanded) === "1";

export function useArchiveExpanded(): boolean {
  return useSyncExternalStore(subscribe, readArchiveExpanded, () => false);
}

export function setArchiveExpanded(expanded: boolean): void {
  if (expanded) setPref(APP_PREF_KEYS.archiveExpanded, "1");
  else removePref(APP_PREF_KEYS.archiveExpanded);
  emit();
}
