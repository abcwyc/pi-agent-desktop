/**
 * Unified app preference storage. Backed by localStorage in both the web UI
 * and the Tauri WebView so prefs survive reloads. Theme is additionally mirrored
 * into the desktop app config dir (see `set_ui_theme`) so cold starts keep the
 * choice even if the local server port / origin changes.
 */

export const APP_PREF_KEYS = {
  remoteWorkspaces: "pi-web:remote-workspaces",
  theme: "pi-theme",
  lightPalette: "pi-palette-light",
  darkPalette: "pi-palette-dark",
  fonts: "pi-fonts",
  chatBackground: "pi-chat-background",
  phrases: "pi-phrases",
  locale: "pi-locale",
  soundEnabled: "pi-sound-enabled",
  quoteSelectionEnabled: "pi-quote-selection-enabled",
  sidebarWidth: "pi-sidebar-width",
  rightPanelWidth: "pi-right-panel-width",
  /** "bottom" docks the terminals below the chat; anything else is the right panel. Desktop layout only. */
  terminalPosition: "pi-web:terminal-position",
  terminalDockHeight: "pi-web:terminal-dock-height",
  unreadSessionIds: "pi-web:unread-session-ids",
  /** Project roots moved to the sidebar's Archive group (see lib/archived-projects.ts). */
  archivedProjects: "pi-web:archived-projects",
  /** "1" while the sidebar Archive group is unfolded; folded by default. */
  archiveExpanded: "pi-web:archive-expanded",
  /** Sidebar Projects pane layout: grouped project tree or chronological sessions. */
  projectViewMode: "pi-web:project-view-mode",
  /** Project roots whose session list is folded in the sidebar tree. */
  collapsedProjects: "pi-web:collapsed-projects",
  /** Project root -> additional five-session pages shown past the preview cap. */
  expandedProjects: "pi-web:expanded-projects",
  /** "1" while the sidebar Chats section is folded. */
  collapsedChats: "pi-web:collapsed-chats",
  /** Session ids whose subagent / side chat rows the user unfolded (folded by default, #237). */
  expandedSubagentRows: "pi-web:expanded-subagent-rows",
  /** Projects header fold; independent of individual project/archive folds. */
  collapsedProjectsSection: "pi-web:collapsed-projects-section",
  collapsedPinnedProjectsSection: "pi-web:collapsed-pinned-projects-section",
  /** Additional five-chat pages shown past the Chats preview cap. */
  chatSessionPages: "pi-web:chat-session-pages",
  /** Chat session ids pinned to the top of the Chats section. */
  pinnedChats: "pi-web:pinned-chats",
  pinnedSessions: "pi-web:pinned-sessions",
  pinnedProjects: "pi-web:pinned-projects",
  /** "tree" shows the Git changes as folders (F2); anything else is the flat list. */
  changesViewMode: "pi-web:sidebar-changes-view-mode",
  /** Chat session ids hidden from the Chats section until "Show archived". */
  archivedChats: "pi-web:archived-chats",
  /** Project session ids hidden from their project until "Show archived" (#200). */
  archivedSessions: "pi-web:archived-sessions",
  updateSnooze: "pi-web:update-snooze",
  /** First-seen time and outcome of the one-time "star us on GitHub" prompt. */
  starPrompt: "pi-web:star-prompt",
  closeQuits: "pi-desktop-close-quits",
  notifyOnComplete: "pi-desktop-notify-on-complete",
  chatDrafts: "pi-chat-drafts-v1",
  diffViewMode: "pi-diff-view-mode",
  /** Thinking in a turn's working steps: "show", or hidden (anything else). */
  processThinking: "pi-web:process-thinking",
  /** Tasks page layout: "calendar" or the list (anything else). */
  tasksMode: "pi-web:tasks-mode",
  /** Tasks calendar range: "week" or "month". */
  tasksCalendarView: "pi-web:tasks-calendar-view",
  /** Tasks calendar filter: project keys and `type:*` keys switched off. */
  tasksCalendarHidden: "pi-web:tasks-calendar-hidden",
  /** Last open session / cwd / file tabs for desktop cold-start restore. */
  workspace: "pi-workspace-v1",
} as const;

export type AppPrefKey = (typeof APP_PREF_KEYS)[keyof typeof APP_PREF_KEYS];

export function getPref(key: AppPrefKey): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setPref(key: AppPrefKey, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // private mode / quota
  }
}

export function removePref(key: AppPrefKey): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function getPrefBool(key: AppPrefKey, fallback: boolean): boolean {
  const raw = getPref(key);
  if (raw === null) return fallback;
  return raw === "true";
}

export function setPrefBool(key: AppPrefKey, value: boolean): void {
  setPref(key, String(value));
}

export function getPrefJson<T>(key: AppPrefKey): T | null {
  const raw = getPref(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function setPrefJson(key: AppPrefKey, value: unknown): void {
  try {
    setPref(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}
