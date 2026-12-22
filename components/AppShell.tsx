"use client";

import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useGlobalKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useEditHistoryShortcut } from "@/hooks/useEditHistoryShortcut";
import { useNativeAppMenu } from "@/hooks/useNativeAppMenu";
import { selectProjectDirectoryNative } from "./ProjectPicker";
import { SessionSidebar } from "./SessionSidebar";
import type { RecentWork } from "./recent-work";
import { ChatWindow } from "./ChatWindow";
import { AppNoticeShelf } from "./AppNoticeShelf";
import { appNotify, updateAppNotice } from "@/lib/notification-store";
import { useMenuPlacement } from "@/hooks/useMenuPlacement";
import type { MenuAnchor } from "@/lib/menu-placement";
import { useScheduledRunNotifications } from "@/hooks/useScheduledRunNotifications";
import type { ChatScrollPosition } from "@/lib/chat-scroll-position";
import { clearDraft } from "@/lib/draft-store";
import { movePanelTab, orderPanelTabs } from "@/lib/panel-tab-order";
import { TabBar, type Tab } from "./TabBar";
import { LazyTerminalPanel as TerminalPanel, preloadTerminalPanel } from "./LazyTerminalPanel";

// Heavy, rarely-used surfaces are code-split out of the main bundle. The
// config modals may never be opened at all; FileViewer drags in markdown +
// syntax highlighting a second time and only matters once a file tab opens.
const FileViewer = dynamic(() => import("./FileViewer").then((m) => m.FileViewer), { ssr: false });
const FileExplorer = dynamic(() => import("./FileExplorer").then((m) => m.FileExplorer), { ssr: false });
const TasksView = dynamic(() => import("./tasks/TasksView").then((m) => m.TasksView), { ssr: false });
const ArtifactsView = dynamic(() => import("./artifacts/ArtifactsView").then((m) => m.ArtifactsView), { ssr: false });
const ScheduledView = dynamic(() => import("./scheduled/ScheduledView").then((m) => m.ScheduledView), { ssr: false });
import { openFileTab, saveFileViewerState } from "./file-tab-state";
import { LazySettingsPanel as SettingsPanel, preloadSettingsPanel } from "./LazySettingsPanel";
import { keepDocumentTitle } from "@/lib/document-title";
import { ProjectTrustDialog, type ProjectTrustFailure } from "./ProjectTrustDialog";
import { BranchNavigator, hasSessionBranches } from "./BranchNavigator";
import { UpdateReminder } from "./UpdateReminder";
import { StarPrompt } from "./StarPrompt";
import { loadStarPromptState, shouldShowStarPrompt } from "@/lib/star-prompt";
import { useTheme } from "@/hooks/useTheme";
import { useFonts } from "@/hooks/useFonts";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useMenuNavigation } from "@/hooks/useMenuNavigation";
import { APP_PREF_KEYS, getPref, getPrefBool, getPrefJson, setPref } from "@/lib/app-prefs";
import { useViewportHeight } from "@/hooks/useViewportHeight";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { useDesktopConnection } from "@/lib/desktop-connection";
import { isTauriDesktop, setCloseQuitsNative } from "@/lib/desktop-native";
import { canUseNativeMenu, menuPointBelow, showNativeMenu } from "@/lib/desktop-menu";
import { useNativeContextMenu } from "@/hooks/useNativeContextMenu";
import { DomContextMenuHost } from "./DomContextMenuHost";
import { getFileName } from "@/lib/file-paths";
import { isPathInside } from "@/lib/file-links";
import { buildAtMentionText, buildFileAtMentionsText, buildFileLineMentionText } from "@/lib/file-fuzzy";
import { PRODUCT_NAME } from "@/lib/branding";
import { isImeComposing } from "@/lib/ime";
import {
  resolveInitialNavigation,
  type PersistedWorkspace,
} from "@/lib/workspace-state";
import { useDesktopWorkspaceTabs } from "@/hooks/useDesktopWorkspaceTabs";
import { useWorkspaceAvailability } from "@/hooks/useWorkspaceAvailability";
import { WindowControls, useDesktopChrome, useReportDesktopReady, useWindowDrag } from "./desktop";
import { SystemPromptPanel } from "./SystemPromptPanel";
import { ToolDefinitionsPanel } from "./ToolDefinitionsPanel";
import { AgentSessionPanel } from "./AgentSessionPanel";
import { SessionChatPanel } from "./SessionChatPanel";
import { newTerminalTab, restoreTerminalTabs, TERMINAL_TABS_KEY, type TerminalPosition, type TerminalTab } from "./terminal-tab-state";
import { TerminalDock } from "./TerminalDock";
import { TerminalHost } from "./TerminalHost";
import { artifactPanelTab, artifactTabId, artifactTabsForSession, upsertArtifactTab, type ArtifactTab } from "./artifact-tabs";
import { ArtifactPanel } from "./ArtifactPanel";
import { setArtifactOpener, useArtifactTitles } from "@/lib/artifact-store";
import { useAudio } from "@/hooks/useAudio";
import { copyText } from "@/lib/clipboard";
import { sendAgentCommand } from "@/lib/agent-client";
import {
  claimExtensionAttentionNotification,
  shouldShowBrowserNotification,
  showBrowserNotification,
} from "@/lib/browser-notifications";
import { setupPushSubscription } from "@/lib/push-client";
import { withTabOpen } from "@/lib/initial-navigation";
import { clearTabOpenSession, getTabOpen, setTabOpenNewSession, setTabOpenSession } from "@/lib/tab-session";
import { mergeCatalogRow } from "./session-catalog-helpers";
import { rekeyDraft } from "@/lib/draft-store";
import {
  clearLastOpen,
  getLastOpenSession,
  setLastOpenSession,
  workspaceKeyOf,
} from "@/lib/workspace-memory";
import {
  getDefaultRightPanelWidth,
  getRightPanelMaxWidth,
  getSidebarMaxWidth,
  MOBILE_MAX_WIDTH,
  RIGHT_PANEL_FALLBACK_WIDTH,
  RIGHT_PANEL_MAX_WIDTH,
  RIGHT_PANEL_MIN_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SPLIT_PANEL_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "@/lib/panel-layout";
import type { BlockingExtensionUiRequest, CacheWarmingInfo, LeafChangeOptions, SessionInfo, SessionTreeNode, SessionWorkspaceKind } from "@/lib/types";
import { shouldShowUsageBreakdown, UNATTRIBUTED_USAGE_KEY } from "@/lib/usage-breakdown";
import { cacheWarmingRows } from "@/lib/cache-warming-display";
import type { McpErrorResponse, ProjectTrustStatus } from "@/lib/api-types";
import type { ChatInputHandle } from "./ChatInput";
import type { FileExplorerHandle } from "./FileExplorer";
import type { AgentEndInfo } from "@/hooks/useAgentSession";
import type { SessionStatsInfo } from "@/lib/pi-types";
import type { FileViewerState } from "@/lib/file-viewer-state";
import type { FileLinkTarget } from "@/lib/file-links";
import type { ToolEntry } from "@/lib/tool-presets";
import { getSessionFamily, isHiddenRelation, sideChatTitle } from "@/lib/session-family";
import { createSideChat, deleteSideChat } from "@/lib/side-chat-client";
import { addSideTab, pruneSideTabs, readSideTabs, SIDE_TABS_KEY, writeSideTabs, type SideTab } from "@/lib/side-tabs";
import { getLastSettingsSection, type SettingsSection } from "@/lib/settings-navigation";
import { archivedProjectRootFor, restoreProjectRoot } from "@/lib/archived-projects";
import { getProjectDisplayName } from "@/lib/project-display";
import { trackUsage } from "@/lib/telemetry/client";

type SessionCopyField = "file" | "id" | "projectDir" | "gitBranch" | "gitWorktree";
/** A page covering the chat area, named by `?view=`. */
type WorkspaceView = "tasks" | "scheduled" | "artifacts" | null;

function parseWorkspaceView(value: string | null | undefined): WorkspaceView {
  return value === "tasks" || value === "scheduled" || value === "artifacts" ? value : null;
}
type AutoNameStatus =
  | { kind: "idle" }
  | { kind: "naming" }
  | { kind: "success" }
  | { kind: "error"; message: string };
const FILE_TREE_DEFAULT_WIDTH = 300;
const AGENT_PANEL_WIDTH = 420;
const EXECUTION_TAB = "execution:overview";
const REVIEW_TAB = "execution:review";
const OVERVIEW_DEFAULT_WIDTH = 360;
const FILE_TREE_MIN_WIDTH = 220;
const FILE_TREE_MAX_WIDTH = 520;
const FILE_TREE_PREVIEW_MIN_WIDTH = 240;
// Below this panel width the tree steps aside while a file or terminal is
// shown: the viewer's toolbar (path, mode switch, actions) needs ~320px, and a
// 220px tree beside it left the preview clipped.
const FILE_TREE_AUTO_COLLAPSE_WIDTH = FILE_TREE_MIN_WIDTH + 320;

function parkedNewSessionDraftKey(cwd: string): string {
  return `parked-new:${cwd}`;
}

export function AppShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [desktopMode] = useState(() => isTauriDesktop());
  const [persistedWorkspace] = useState(() => (
    desktopMode ? getPrefJson<PersistedWorkspace>(APP_PREF_KEYS.workspace) : null
  ));
  const [initialNavigation, setInitialNavigation] = useState(() => resolveInitialNavigation(searchParams, persistedWorkspace));
  // Subscribed for its side effects only: this hook installs the shared theme
  // store's listener for the app's lifetime, so an "auto" preference keeps
  // following OS scheme changes and the resolved palette keeps being mirrored
  // into the desktop config while the settings dialog is closed. The sidebar's
  // sun/moon toggle was removed — theme selection lives in Settings → General.
  useTheme();
  useFonts();
  const { locale, t: translate } = useI18n();
  const isMobile = useIsMobile();
  useViewportHeight();

  // Once the user has granted notification permission, register a Web Push
  // subscription so the server can notify backgrounded PWAs (notably iOS,
  // which suspends page JS and never receives the SSE completion event).
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    void setupPushSubscription(locale);
  }, [locale]);
  // Audio ownership lives here (not in ChatWindow) so the completion tone can
  // also fire for tasks finishing in a non-active workspace whose ChatWindow
  // is not mounted. ChatWindow receives the audio callbacks as props.
  const { soundEnabled, onSoundToggle, playDoneSound, unlockAudio, soundEnabledRef } = useAudio();
  const [quoteSelectionEnabled, setQuoteSelectionEnabled] = useState(true);
  useEffect(() => {
    // Opt-out pref: absent storage means enabled (default on).
    setQuoteSelectionEnabled(getPrefBool(APP_PREF_KEYS.quoteSelectionEnabled, true));
  }, []);
  const handleQuoteSelectionChange = useCallback((enabled: boolean) => {
    setQuoteSelectionEnabled(enabled);
    setPref(APP_PREF_KEYS.quoteSelectionEnabled, String(enabled));
  }, []);
  const notifiedAttentionRequestIdsRef = useRef(new Set<string>());
  const handleBackgroundTaskDone = useCallback(() => {
    if (soundEnabledRef.current) playDoneSound();
  }, [playDoneSound, soundEnabledRef]);
  const [selectedSession, setSelectedSession] = useState<SessionInfo | null>(null);
  const [chatWorkspaceCwd, setChatWorkspaceCwd] = useState<string | null>(null);
  const [newSessionWorkspaceKind, setNewSessionWorkspaceKind] = useState<SessionWorkspaceKind>("project");
  // Resolve the hidden chat cwd independently of the sidebar's session poll so
  // a chat URL or restored blank composer is classified on the first render.
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/chat-workspace", { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<{ cwd?: string }> : null)
      .then((data) => {
        if (data?.cwd) setChatWorkspaceCwd(data.cwd);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
      });
    return () => controller.abort();
  }, []);
  // The Scheduled and Artifacts pages cover the chat area without unmounting
  // it, so the open session keeps its state. At most one is open (`?view=`).
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>(() => parseWorkspaceView(searchParams?.get("view")));
  const [taskSessionId, setTaskSessionId] = useState<string | null>(null);
  const tasksOpen = workspaceView === "tasks";
  const scheduledOpen = workspaceView === "scheduled";
  const artifactsOpen = workspaceView === "artifacts";
  const pageOpen = workspaceView !== null;
  // Read by restoreWorkspaceContext and handleSelectSession; those identities
  // must not change when a page opens.
  const pageOpenRef = useRef(pageOpen);
  pageOpenRef.current = pageOpen;
  const [explorerUploadBusy, setExplorerUploadBusy] = useState(false);
  const fileExplorerRef = useRef<FileExplorerHandle>(null);
  // The panel is a preview surface; keep the file index hidden until asked for.
  const [fileTreeOpen, setFileTreeOpen] = useState(false);
  // Measured width of the panel body; drives the narrow-panel auto-collapse.
  const [panelBodyWidth, setPanelBodyWidth] = useState(0);
  const panelBodyObserverRef = useRef<ResizeObserver | null>(null);
  const panelBodyRef = useCallback((node: HTMLDivElement | null) => {
    panelBodyObserverRef.current?.disconnect();
    panelBodyObserverRef.current = null;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setPanelBodyWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    panelBodyObserverRef.current = observer;
  }, []);
  // The user reopened the tree while the panel is narrow; cleared whenever the
  // panel crosses the threshold, so widening and narrowing again re-collapses.
  const [fileTreeNarrowOverride, setFileTreeNarrowOverride] = useState(false);
  const [fileExplorerQuery, setFileExplorerQuery] = useState("");
  const [changesCount, setChangesCount] = useState(0);
  const [changesCollapsed, setChangesCollapsed] = useState(true);
  const [sessionCatalog, setSessionCatalog] = useState<SessionInfo[]>([]);
  const [recentWork, setRecentWork] = useState<RecentWork | null>(null);
  const [availableProjectRoots, setAvailableProjectRoots] = useState<string[]>([]);
  const handleSessionsChange = useCallback((sessions: SessionInfo[]) => {
    setSessionCatalog(sessions);
    // The sidebar hydrates metadata after the selected session has already
    // mounted. Merge that update into the active session without changing the
    // ChatWindow key or restarting its history load.
    setSelectedSession((current) => {
      if (!current) return current;
      const refreshed = sessions.find((session) => session.id === current.id);
      return refreshed ? mergeCatalogRow(current, refreshed) : current;
    });
  }, []);
  const sessionsWithSelection = useMemo(() => {
    if (!selectedSession) return sessionCatalog;
    return [
      ...sessionCatalog.filter((session) => session.id !== selectedSession.id),
      selectedSession,
    ];
  }, [selectedSession, sessionCatalog]);
  const activeSessionFamily = useMemo(
    () => getSessionFamily(sessionsWithSelection, selectedSession?.id),
    [selectedSession?.id, sessionsWithSelection],
  );
  const [runningSessionIds, setRunningSessionIds] = useState<Set<string>>(() => new Set());
  const handleRunningSessionIdsChange = useCallback((ids: Set<string>) => {
    setRunningSessionIds((previous) => {
      if (previous.size === ids.size && [...ids].every((id) => previous.has(id))) return previous;
      return ids;
    });
  }, []);
  // The temporary id distinguishes consecutive fresh composers in one cwd.
  const [newSessionCwd, setNewSessionCwd] = useState<string | null>(null);
  const [newSessionDraftId, setNewSessionDraftId] = useState("initial");
  const activeNewSessionDraftKeyRef = useRef<string | null>(null);
  const [initialCwdStatus, setInitialCwdStatus] = useState<"idle" | "validating" | "ready" | "error">(
    () => initialNavigation.requestedCwd ? "validating" : "idle",
  );
  const [initialCwdError, setInitialCwdError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sessionKey, setSessionKey] = useState(0);
  const sessionScrollPositionsRef = useRef(new Map<string, ChatScrollPosition>());
  const handleSessionScrollPositionChange = useCallback((sessionId: string, position: ChatScrollPosition) => {
    sessionScrollPositionsRef.current.set(sessionId, position);
  }, []);
  const [searchTarget, setSearchTarget] = useState<{ sessionId: string; entryId: string; blockIndex?: number } | null>(null);
  const handleSearchTargetHandled = useCallback((target: { sessionId: string; entryId: string }) => {
    setSearchTarget((current) => current === target ? null : current);
  }, []);
  const [explorerRefreshKey, setExplorerRefreshKey] = useState(0);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  // Shortcuts open their section; only the plain Settings button opens a phone's list of sections (P1).
  const [settingsOpenAtHome, setSettingsOpenAtHome] = useState(false);
  useNativeContextMenu();
  const [modelsRefreshKey, setModelsRefreshKey] = useState(0);
  const [topMoreOpen, setTopMoreOpen] = useState(false);
  const topMoreRef = useRef<HTMLDivElement>(null);
  const topMoreMenuRef = useRef<HTMLDivElement>(null);
  const [topMorePos, setTopMorePos] = useState<{ top: number; right: number } | null>(null);
  const [topMoreAnchor, setTopMoreAnchor] = useState<MenuAnchor | null>(null);
  useMenuNavigation(topMoreOpen && Boolean(topMorePos), topMoreMenuRef, () => setTopMoreOpen(false));
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const shortcutHelpDialogRef = useRef<HTMLDivElement | null>(null);
  const [projectTrust, setProjectTrust] = useState<ProjectTrustStatus | null>(null);
  const [projectTrustDialogOpen, setProjectTrustDialogOpen] = useState(false);
  const [projectTrustBusy, setProjectTrustBusy] = useState(false);
  const [projectTrustError, setProjectTrustError] = useState<ProjectTrustFailure | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => !initialNavigation.sidebarCollapsed);
  const desktopSidebarOpenRef = useRef(!initialNavigation.sidebarCollapsed);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [activeFileTabId, setActiveFileTabId] = useState<string | null>(null);
  const overviewActive = activeFileTabId === EXECUTION_TAB;
  const [rightPanelExpanded, setRightPanelExpanded] = useState(false);
  // Which pages and panels get opened, for "Send error reports and usage data" (lib/telemetry/).
  useEffect(() => { if (workspaceView) trackUsage(`page.${workspaceView}`); }, [workspaceView]);
  useEffect(() => { if (settingsSection) trackUsage(`settings.${settingsSection}`); }, [settingsSection]);
  useEffect(() => { if (rightPanelOpen) trackUsage("panel.right"); }, [rightPanelOpen]);
  const rightPanelFullWidth = rightPanelOpen && rightPanelExpanded && !isMobile;
  useEffect(() => {
    const preload = () => {
      // A failed speculative load must not make the on-demand loader's state
      // sticky; opening the panel below retries the same import.
      void preloadTerminalPanel().catch(() => {});
    };
    if (rightPanelOpen) {
      preload();
      return;
    }
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preload, { timeout: 2_000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(preload, 1_000);
    return () => window.clearTimeout(id);
  }, [rightPanelOpen]);
  // Settings once the page is idle, so its first open does not wait on the network.
  useEffect(() => {
    const preload = () => { void preloadSettingsPanel().catch(() => {}); };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preload, { timeout: 5_000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(preload, 2_000);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!rightPanelOpen || isMobile) setRightPanelExpanded(false);
  }, [rightPanelOpen, isMobile]);
  const [mobileSidebarReady, setMobileSidebarReady] = useState(false);
  const viewportCompactInitializedRef = useRef(false);
  // The desktop window has no native title bar. macOS keeps its traffic lights
  // and only needs the top bar inset for them; other platforms get the buttons
  // from <WindowControls />, which renders nothing in a browser build.
  const desktopChrome = useDesktopChrome();
  // The macOS traffic lights float over the window's top-left corner (Overlay
  // title bar), so whichever 48px row sits there makes room for them. The
  // sidebar header owns that corner while the sidebar is open; the top bar does
  // when it is hidden (or on the drawer layout); a file panel that covers the
  // window (full width, or the mobile layout) covers the top bar too, so its tab
  // strip takes over — and becomes the window's drag handle, since the top bar
  // it hides was the only other one.
  const macLightsOverTopbar = desktopChrome.isMacOS && (!sidebarOpen || isMobile);
  const macLightsOverPanel = desktopChrome.isMacOS && rightPanelOpen && (rightPanelFullWidth || isMobile);
  const windowDrag = useWindowDrag();
  const sidebarWidthRef = useRef(SIDEBAR_DEFAULT_WIDTH);
  const filePanelWidthRef = useRef(RIGHT_PANEL_FALLBACK_WIDTH);
  const overviewWidthRef = useRef(OVERVIEW_DEFAULT_WIDTH);
  const rightPanelWidthRef = overviewActive ? overviewWidthRef : filePanelWidthRef;
  const fileTreeWidthRef = useRef(FILE_TREE_DEFAULT_WIDTH);
  const getResponsiveRightPanelWidth = useCallback(
    () => typeof window === "undefined"
      ? RIGHT_PANEL_FALLBACK_WIDTH
      : getDefaultRightPanelWidth(window.innerWidth),
    [],
  );
  const getResponsiveSidebarMaxWidth = useCallback(
    () => typeof window === "undefined"
      ? SIDEBAR_MAX_WIDTH
      : getSidebarMaxWidth({
        viewportWidth: window.innerWidth,
        rightPanelOpen,
        rightPanelWidth: rightPanelWidthRef.current,
      }),
    [rightPanelOpen, rightPanelWidthRef],
  );
  const getResponsiveRightPanelMaxWidth = useCallback(
    () => typeof window === "undefined"
      ? RIGHT_PANEL_MAX_WIDTH
      : getRightPanelMaxWidth({
        viewportWidth: window.innerWidth,
        sidebarOpen,
        sidebarWidth: sidebarWidthRef.current,
      }),
    [sidebarOpen],
  );
  const sidebarResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeSidebar"),
    cssVariable: "--sidebar-width",
    defaultWidth: SIDEBAR_DEFAULT_WIDTH,
    getMaxWidth: getResponsiveSidebarMaxWidth,
    growthDirection: "right",
    maxWidth: SIDEBAR_MAX_WIDTH,
    minWidth: SIDEBAR_MIN_WIDTH,
    storageKey: "pi-sidebar-width",
    widthRef: sidebarWidthRef,
  });
  const filePanelResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeFilePanel"),
    cssVariable: "--right-panel-width",
    defaultWidth: RIGHT_PANEL_FALLBACK_WIDTH,
    getDefaultWidth: getResponsiveRightPanelWidth,
    getMaxWidth: getResponsiveRightPanelMaxWidth,
    growthDirection: "left",
    maxWidth: RIGHT_PANEL_MAX_WIDTH,
    minWidth: RIGHT_PANEL_MIN_WIDTH,
    persistClamp: false,
    storageKey: "pi-right-panel-width",
    widthRef: filePanelWidthRef,
  });
  // The narrow activity column must not overwrite the user's file/Diff width.
  const overviewResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeOverview"),
    cssVariable: "--right-panel-width",
    defaultWidth: OVERVIEW_DEFAULT_WIDTH,
    getMaxWidth: getResponsiveRightPanelMaxWidth,
    growthDirection: "left",
    maxWidth: RIGHT_PANEL_MAX_WIDTH,
    minWidth: RIGHT_PANEL_MIN_WIDTH,
    persistClamp: false,
    storageKey: "pi-execution-overview-width",
    widthRef: overviewWidthRef,
  });
  const rightPanelResizer = overviewActive ? overviewResizer : filePanelResizer;
  const getFileTreeMaxWidth = useCallback(
    () => {
      const availablePanelWidth = typeof window === "undefined"
        ? rightPanelWidthRef.current
        : window.innerWidth < MOBILE_MAX_WIDTH
          ? window.innerWidth
          : window.innerWidth < SPLIT_PANEL_MIN_WIDTH
            ? Math.min(560, window.innerWidth - 48)
            : rightPanelWidthRef.current;
      return Math.max(
        FILE_TREE_MIN_WIDTH,
        Math.min(
          FILE_TREE_MAX_WIDTH,
          availablePanelWidth - FILE_TREE_PREVIEW_MIN_WIDTH,
        ),
      );
    },
    [rightPanelWidthRef],
  );
  const fileTreeResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeFileTree"),
    cssVariable: "--file-tree-width",
    defaultWidth: FILE_TREE_DEFAULT_WIDTH,
    getMaxWidth: getFileTreeMaxWidth,
    // The tree sits at the panel's left edge (CSS order), so it grows rightward.
    growthDirection: "right",
    maxWidth: FILE_TREE_MAX_WIDTH,
    minWidth: FILE_TREE_MIN_WIDTH,
    storageKey: "pi-file-tree-width",
    widthRef: fileTreeWidthRef,
  });
  const reclampSidebarWidth = sidebarResizer.reclampWidth;
  const reclampRightPanelWidth = rightPanelResizer.reclampWidth;
  const reclampFileTreeWidth = fileTreeResizer.reclampWidth;
  const rightPanelWidth = rightPanelResizer.width;
  // On mobile the sidebar is an overlay drawer; hide it by default so the chat
  // is visible on load. Runs once the breakpoint resolves after hydration.
  useEffect(() => {
    setSidebarOpen(isMobile ? false : desktopSidebarOpenRef.current);
  }, [isMobile]);
  // Close an already-open panel when the viewport becomes too narrow for the
  // split layout. The initial check only records the starting layout: compact
  // reloads restore terminal state but intentionally start with the overlay
  // hidden, while later crossings close it rather than trapping the chat.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const compactQuery = window.matchMedia(`(max-width: ${SPLIT_PANEL_MIN_WIDTH - 1}px)`);
    const desktopQuery = window.matchMedia(`(min-width: ${SPLIT_PANEL_MIN_WIDTH}px)`);
    const checkWidth = () => {
      // A load starts with the panel closed. On desktop, this marks the
      // compact listeners initialized and leaves later resize events active.
      if (compactQuery.matches && viewportCompactInitializedRef.current) setRightPanelOpen(false);
      viewportCompactInitializedRef.current = compactQuery.matches;
    };
    checkWidth();
    compactQuery.addEventListener("change", checkWidth);
    desktopQuery.addEventListener("change", checkWidth);
    return () => {
      compactQuery.removeEventListener("change", checkWidth);
      desktopQuery.removeEventListener("change", checkWidth);
    };
  }, []);
  useEffect(() => {
    setMobileSidebarReady(true);
  }, []);
  useEffect(() => {
    if (!rightPanelOpen) return;
    reclampSidebarWidth();
    reclampRightPanelWidth();
    reclampFileTreeWidth();
  }, [reclampFileTreeWidth, reclampRightPanelWidth, reclampSidebarWidth, rightPanelOpen, rightPanelWidth]);
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  const [pendingQuotePrompt, setPendingQuotePrompt] = useState<{ sessionId: string; text: string } | null>(null);
  const topBarRef = useRef<HTMLDivElement>(null);
  // Branch navigator state — populated by ChatWindow via onBranchDataChange
  const [branchTree, setBranchTree] = useState<SessionTreeNode[]>([]);
  const [branchActiveLeafId, setBranchActiveLeafId] = useState<string | null>(null);
  const [branchSwitchLocked, setBranchSwitchLocked] = useState(false);
  const branchLeafChangeFnRef = useRef<((leafId: string | null, options?: LeafChangeOptions) => void) | null>(null);
  const sessionHasBranches = hasSessionBranches(branchTree);

  const handleBranchDataChange = useCallback((tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null, options?: LeafChangeOptions) => void, locked: boolean) => {
    setBranchTree(tree);
    setBranchActiveLeafId(activeLeafId);
    setBranchSwitchLocked(locked);
    branchLeafChangeFnRef.current = onLeafChange;
  }, []);

  const handleBranchLeafChange = useCallback((leafId: string | null, options?: LeafChangeOptions) => {
    branchLeafChangeFnRef.current?.(leafId, options);
  }, []);

  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [systemTools, setSystemTools] = useState<ToolEntry[] | null>(null);
  const [systemInfoLoading, setSystemInfoLoading] = useState(false);
  const systemInfoLoaderRef = useRef<((kind: "system" | "tools") => Promise<void>) | null>(null);
  const systemInfoLoadIdRef = useRef(0);

  const handleSystemPromptChange = useCallback((prompt: string | null) => {
    setSystemPrompt(prompt);
    setSystemInfoLoading(false);
  }, []);

  const handleSystemToolsChange = useCallback((tools: ToolEntry[] | null) => {
    setSystemTools(tools);
  }, []);

  const handleSystemInfoLoaderChange = useCallback((
    loader: ((kind: "system" | "tools") => Promise<void>) | null,
  ) => {
    systemInfoLoadIdRef.current += 1;
    systemInfoLoaderRef.current = loader;
    setSystemInfoLoading(false);
  }, []);

  // Session stats (tokens + cost) — populated by ChatWindow, used by the stats panel and ring hover summary
  const [sessionStats, setSessionStats] = useState<SessionStatsInfo | null>(null);
  const [autoNameStatus, setAutoNameStatus] = useState<AutoNameStatus>({ kind: "idle" });
  const autoNameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoNameInFlightRef = useRef(new Set<string>());
  const autoNameNoticeIdsRef = useRef(new Map<string, string>());
  const activeSessionIdRef = useRef<string | null>(selectedSession?.id ?? null);
  activeSessionIdRef.current = selectedSession?.id ?? null;
  const handleSessionStatsChange = useCallback((stats: SessionStatsInfo | null) => {
    setSessionStats(stats);
  }, []);

  useEffect(() => {
    if (desktopMode) {
      void setCloseQuitsNative(getPrefBool(APP_PREF_KEYS.closeQuits, false));
    }
  }, [desktopMode]);

  // Context usage — populated by ChatWindow, used by the stats panel and ring
  const [contextUsage, setContextUsage] = useState<{ percent: number | null; contextWindow: number; tokens: number | null } | null>(null);
  const handleContextUsageChange = useCallback((usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => {
    setContextUsage(usage);
  }, []);

  // Single active panel — only one dropdown open at a time
  const [activeTopPanel, setActiveTopPanel] = useState<"agents" | "branches" | "system" | "tools" | "session" | null>(null);
  const [topPanelPos, setTopPanelPos] = useState<{ top: number; left: number; width: number } | null>(null);

  useEffect(() => {
    if (!sessionHasBranches) {
      setActiveTopPanel((panel) => panel === "branches" ? null : panel);
    }
  }, [sessionHasBranches]);

  // The Agents panel stays open without members: its main row starts a side chat (C1).
  const hasAgentsFamily = Boolean(activeSessionFamily);
  useEffect(() => {
    if (!hasAgentsFamily) {
      setActiveTopPanel((panel) => panel === "agents" ? null : panel);
    }
  }, [hasAgentsFamily]);

  useEffect(() => {
    if (rightPanelFullWidth) setActiveTopPanel(null);
  }, [rightPanelFullWidth]);

  const toggleTopPanel = useCallback((
    panel: "agents" | "branches" | "system" | "tools" | "session",
  ) => {
    if (isMobile) setSidebarOpen(false);
    setTopMoreOpen(false);
    setActiveTopPanel((cur) => cur === panel ? null : panel);
  }, [isMobile]);

  const handleSystemInfoToggle = useCallback((
    panel: "system" | "tools",
  ) => {
    const opening = activeTopPanel !== panel;
    toggleTopPanel(panel);
    if (!opening || systemInfoLoading) return;

    const load = systemInfoLoaderRef.current;
    if (!load) return;
    const loadId = ++systemInfoLoadIdRef.current;
    setSystemInfoLoading(true);
    void load(panel).catch((error) => {
      console.error("Failed to load system information:", error);
    }).finally(() => {
      if (systemInfoLoadIdRef.current === loadId) {
        setSystemInfoLoading(false);
      }
    });
  }, [activeTopPanel, systemInfoLoading, toggleTopPanel]);

  // Cache warming moves on its own between runs (scheduled → refreshing → stopped), so the
  // panel asks the live wrapper again each time it opens. GET never starts a dormant session.
  const [panelCacheWarming, setPanelCacheWarming] = useState<CacheWarmingInfo | null>(null);
  const sessionPanelSessionId = activeTopPanel === "session" ? selectedSession?.id ?? null : null;
  useEffect(() => {
    setPanelCacheWarming(null);
    if (!sessionPanelSessionId) return;
    let cancelled = false;
    fetch(`/api/agent/${encodeURIComponent(sessionPanelSessionId)}`)
      .then((res) => res.json() as Promise<{ running?: boolean; state?: { cacheWarming?: CacheWarmingInfo } }>)
      .then((data) => {
        if (!cancelled && data.state?.cacheWarming) setPanelCacheWarming(data.state.cacheWarming);
      })
      .catch(() => { /* the snapshot from the last state sync stays */ });
    return () => { cancelled = true; };
  }, [sessionPanelSessionId]);

  const openSessionStatsPanel = useCallback(() => {
    if (isMobile) setSidebarOpen(false);
    setActiveTopPanel("session");
  }, [isMobile]);

  // The composer opens Settings too: a bare /mcp opens Settings › MCP (useAgentSession).
  const openSettingsSection = useCallback((section: SettingsSection) => {
    setSettingsSection(section);
  }, []);

  const handleSidebarToggle = useCallback(() => {
    if (isMobile) setActiveTopPanel(null);
    setSidebarOpen((open) => {
      const next = !open;
      if (!isMobile) desktopSidebarOpenRef.current = next;
      return next;
    });
  }, [isMobile]);

  // The panel is a preview layer; the composer remains the home base. The
  // overlay and backslash shortcut both use this same exit.
  // Also leaves full width, like the toggle: reopening into full width would
  // cover the topbar toggle again. Mobile skips the focus so closing the
  // panel does not pop the software keyboard.
  const handleRightPanelClose = useCallback(() => {
    if (isMobile) setActiveTopPanel(null);
    setTopMoreOpen(false);
    setRightPanelOpen(false);
    setRightPanelExpanded(false);
    if (!isMobile) chatInputRef.current?.focus();
  }, [isMobile]);

  const handleRightPanelExpandToggle = useCallback(() => {
    setActiveTopPanel(null);
    setRightPanelExpanded((expanded) => !expanded);
  }, []);

  // Position the portaled More menu under its trigger and follow window resizes.
  useEffect(() => {
    if (!topMoreOpen) return;
    const update = () => {
      const rect = topMoreRef.current?.getBoundingClientRect();
      if (!rect) return;
      setTopMorePos({ top: rect.bottom + 7, right: window.innerWidth - rect.right - 2 });
      setTopMoreAnchor({ top: rect.top, bottom: rect.bottom, right: rect.right + 2 });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [topMoreOpen]);

  // The menu is measured after rendering, so a short window flips it above
  // the trigger instead of letting its last entries fall off the screen.
  const placedTopMorePos = useMenuPlacement(topMoreOpen ? topMoreAnchor : null, topMoreMenuRef);

  useEffect(() => {
    if (!topMoreOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      // The menu is portaled to <body> (the open file panel's z-index 100 sits
      // above the topbar's z-index 90 stacking context and used to cover the
      // menu), so clicks inside it need this second containment check.
      const inside = topMoreRef.current?.contains(event.target as Node)
        || topMoreMenuRef.current?.contains(event.target as Node);
      if (!inside) setTopMoreOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isImeComposing(event)) setTopMoreOpen(false);
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [topMoreOpen]);

  useEffect(() => {
    setTopMoreOpen(false);
  }, [selectedSession?.id]);

  useEffect(() => {
    if (!activeTopPanel) return;

    const handlePointerDown = (event: MouseEvent) => {
      // Panel DOM lives under topBarRef (fixed-position child); treat the whole
      // top bar — including toggle buttons — as inside so toggles stay reliable.
      if (!topBarRef.current?.contains(event.target as Node)) setActiveTopPanel(null);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isImeComposing(event)) setActiveTopPanel(null);
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [activeTopPanel]);

  useEffect(() => {
    if (!activeTopPanel || !topBarRef.current) return;
    const update = () => {
      const topBarRect = topBarRef.current!.getBoundingClientRect();
      // The top bar spans exactly the center column: the sidebar and the
      // file panel are full-height siblings of the main column, so its rect is
      // already clear of both and the dropdowns can use it as-is.
      const left = topBarRect.left;
      const available = topBarRect.width;
      if (activeTopPanel === "agents") {
        setTopPanelPos({
          top: topBarRect.bottom,
          left,
          width: Math.min(AGENT_PANEL_WIDTH, available),
        });
        return;
      }
      setTopPanelPos({ top: topBarRect.bottom, left, width: available });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(topBarRef.current);
    return () => ro.disconnect();
  }, [activeTopPanel]);

  // Files unmount when inactive; workspace terminals stay mounted until closed.
  const [fileTabs, setFileTabs] = useState<Tab[]>([]);
  const [modelSettingsSlot, setModelSettingsSlot] = useState<HTMLDivElement | null>(null);
  const [reviewShortcutSlot, setReviewShortcutSlot] = useState<HTMLDivElement | null>(null);
  const [executionSlot, setExecutionSlot] = useState<HTMLDivElement | null>(null);
  const [reviewSlot, setReviewSlot] = useState<HTMLDivElement | null>(null);
  // The overview shares the viewer tab lifecycle but never denotes a file on disk.
  const persistedFileTabs = useMemo(() => fileTabs.filter(tab => tab.kind !== "execution"), [fileTabs]);
  const [terminalTabs, setTerminalTabs] = useState<TerminalTab[]>([]);
  const [terminalsRestored, setTerminalsRestored] = useState(false);
  // Terminals sit together, as right-panel tabs or in a dock below the chat.
  // The mobile layout always uses the right panel and leaves the choice alone.
  const [terminalPosition, setTerminalPosition] = useState<TerminalPosition>("right");
  const terminalsAtBottom = terminalPosition === "bottom" && !isMobile;
  const [terminalDockOpen, setTerminalDockOpen] = useState(false);
  const [dockTerminalId, setDockTerminalId] = useState<string | null>(null);
  const [terminalFocusRequest, setTerminalFocusRequest] = useState(0);
  const [panelTerminalSlot, setPanelTerminalSlot] = useState<HTMLDivElement | null>(null);
  const [dockTerminalSlot, setDockTerminalSlot] = useState<HTMLDivElement | null>(null);
  const centerColumnRef = useRef<HTMLDivElement>(null);
  // The terminals the right panel can show or fall back to.
  const panelTerminalTabs = useMemo(() => terminalsAtBottom ? [] : terminalTabs, [terminalsAtBottom, terminalTabs]);
  const [artifactTabs, setArtifactTabs] = useState<ArtifactTab[]>([]);
  // artifactPanelTab reads each tab's newest title; this re-renders when one changes.
  useArtifactTitles(artifactTabs);
  // A2: the order the user dragged the tabs into; tabs opened since go last.
  const [panelTabOrder, setPanelTabOrder] = useState<string[]>([]);
  // C1: side chats open as right-panel tabs, kept per main session in this
  // browser tab (sessionStorage); only the shown family's tabs are listed.
  const [sideTabs, setSideTabs] = useState<SideTab[]>([]);
  const [sideTabsRestored, setSideTabsRestored] = useState(false);
  // The first message a just-forked side chat's tab sends, once.
  const [sideChatPrompts, setSideChatPrompts] = useState<Record<string, string>>({});
  const familyRootId = activeSessionFamily?.root.id ?? null;
  const familyMembers = activeSessionFamily?.subagents;
  const visibleSideTabs = useMemo(
    () => sideTabs.filter((tab) => tab.parentId === familyRootId),
    [familyRootId, sideTabs],
  );
  // One order for every tab, so terminals keep theirs when they move.
  const allTabs: Tab[] = useMemo(() => orderPanelTabs([...fileTabs, ...terminalTabs.map((tab) => ({
    id: tab.id,
    label: getFileName(tab.cwd) || tab.cwd,
    filePath: tab.cwd,
    kind: "terminal" as const,
    closing: Boolean(tab.closing),
  })), ...artifactTabs.map(artifactPanelTab), ...visibleSideTabs.map((tab) => {
    const member = familyMembers?.find((session) => session.id === tab.sessionId);
    const label = member ? sideChatTitle(member, translate("sideChat.title"), familyMembers ?? []) : translate("sideChat.title");
    return { id: `agent:${tab.sessionId}`, label, filePath: label, kind: "side" as const };
  })], panelTabOrder), [fileTabs, terminalTabs, artifactTabs, visibleSideTabs, familyMembers, translate, panelTabOrder]);
  const panelTabs = useMemo(
    () => terminalsAtBottom ? allTabs.filter((tab) => tab.kind !== "terminal") : allTabs,
    [allTabs, terminalsAtBottom],
  );
  const dockTabs = useMemo(() => allTabs.filter((tab) => tab.kind === "terminal"), [allTabs]);
  const activeDockTerminalId = (dockTabs.find((tab) => tab.id === dockTerminalId) ?? dockTabs.at(-1))?.id ?? null;
  const activeDockTab = terminalTabs.find((tab) => tab.id === activeDockTerminalId) ?? null;
  const handleReorderTab = (source: string, target: string, after: boolean) => (
    setPanelTabOrder(movePanelTab(allTabs.map((tab) => tab.id), source, target, after))
  );
  const activeSideTab = visibleSideTabs.find((tab) => `agent:${tab.sessionId}` === activeFileTabId) ?? null;
  // A closed tab leaves the saved order, so reopening it appends it like any new tab.
  const openTabIds = allTabs.map((tab) => tab.id).join("\n");
  useEffect(() => {
    const open = new Set(openTabIds.split("\n"));
    setPanelTabOrder((order) => order.every((id) => open.has(id)) ? order : order.filter((id) => open.has(id)));
  }, [openTabIds]);
  const activeArtifactTab = artifactTabs.find((tab) => tab.id === activeFileTabId) ?? null;
  const handleRightPanelToggle = useCallback(() => {
    if (isMobile) {
      setSidebarOpen(false);
      setActiveTopPanel(null);
    }
    setTopMoreOpen(false);
    setRightPanelOpen((open) => {
      // A manual open with no tab lands on the project file tree, not a mostly
      // empty "No file open" state.
      if (!open && panelTabs.length === 0) setFileTreeOpen(true);
      if (open) setRightPanelExpanded(false);
      return !open;
    });
  }, [isMobile, panelTabs]);

  useEffect(() => {
    try {
      const saved = restoreTerminalTabs(window.sessionStorage.getItem(TERMINAL_TABS_KEY));
      setTerminalTabs(saved.tabs);
      if (getPref(APP_PREF_KEYS.terminalPosition) === "bottom") setTerminalPosition("bottom");
      setDockTerminalId(saved.dockActiveId);
      setTerminalDockOpen(saved.dockOpen);
      if (saved.activeId) {
        setActiveFileTabId(saved.activeId);
        setRightPanelOpen(saved.open);
      }
    } catch { /* storage is optional */ }
    setTerminalsRestored(true);
  }, []);

  useEffect(() => {
    if (!terminalsRestored) return;
    try {
      window.sessionStorage.setItem(TERMINAL_TABS_KEY, JSON.stringify({
        tabs: terminalTabs.map(({ id, cwd }) => ({ id, cwd })),
        activeId: activeFileTabId,
        open: rightPanelOpen,
        dockActiveId: activeDockTerminalId,
        dockOpen: terminalDockOpen,
      }));
    } catch { /* storage is optional */ }
  }, [terminalTabs, activeFileTabId, rightPanelOpen, activeDockTerminalId, terminalDockOpen, terminalsRestored]);

  // Terminals changed place, by the header button or by crossing the mobile
  // breakpoint: hand the selection over, so neither place points at a tab it
  // no longer lists. A layout effect, so no frame shows the stale selection.
  const placedAtBottomRef = useRef(false);
  useLayoutEffect(() => {
    if (placedAtBottomRef.current === terminalsAtBottom) return;
    placedAtBottomRef.current = terminalsAtBottom;
    if (!terminalsAtBottom) {
      setActiveFileTabId((current) => current ?? activeDockTerminalId);
      return;
    }
    if (!activeFileTabId || !terminalTabs.some((tab) => tab.id === activeFileTabId)) return;
    setDockTerminalId(activeFileTabId);
    if (rightPanelOpen) setTerminalDockOpen(true);
    setActiveFileTabId(panelTabs.at(-1)?.id ?? null);
    if (!panelTabs.length && !fileTreeOpen) setRightPanelOpen(false);
  }, [terminalsAtBottom, activeDockTerminalId, activeFileTabId, terminalTabs, panelTabs, rightPanelOpen, fileTreeOpen]);

  // The dock is behind a full-width right panel, and behind the drawer the
  // panel becomes in a compact window.
  const revealTerminalDock = useCallback(() => {
    setTerminalDockOpen(true);
    setTerminalFocusRequest((request) => request + 1);
    setRightPanelExpanded(false);
    if (window.innerWidth < SPLIT_PANEL_MIN_WIDTH) setRightPanelOpen(false);
  }, []);
  const handleMoveTerminals = (next: TerminalPosition) => {
    if (next === terminalPosition) return;
    setTerminalPosition(next);
    setPref(APP_PREF_KEYS.terminalPosition, next);
    if (next === "bottom") {
      revealTerminalDock();
      return;
    }
    setActiveFileTabId(activeDockTerminalId);
    setRightPanelOpen(true);
    setTerminalFocusRequest((request) => request + 1);
  };

  const handleFileViewerStateChange = useCallback((
    tabId: string,
    viewerRevision: number,
    viewerState: FileViewerState,
  ) => {
    setFileTabs((prev) => saveFileViewerState(prev, tabId, viewerRevision, viewerState));
  }, []);

  // Same plain path as the chat input's @ autocomplete inserts: pi's file tools
  // take a path as written, a leading @ included.
  const handleAtMention = useCallback((relativePath: string, isDir: boolean) => {
    chatInputRef.current?.insertText(buildAtMentionText(relativePath, isDir));
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  const handleAtMentions = useCallback((relativePaths: string[]) => {
    const mentions = buildFileAtMentionsText(relativePaths);
    if (mentions) chatInputRef.current?.insertText(mentions);
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  useEffect(() => {
    if (desktopMode) {
      void setCloseQuitsNative(getPrefBool(APP_PREF_KEYS.closeQuits, false));
    }
  }, [desktopMode]);

  const { state: connectionState, retry: retryConnection } = useDesktopConnection(desktopMode);

  const handleFileLineMention = useCallback((relativePath: string, startLine: number, endLine: number) => {
    chatInputRef.current?.insertText(buildFileLineMentionText(relativePath, startLine, endLine));
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  const initialSessionId = initialNavigation.sessionId;
  const [activeCwd, setActiveCwd] = useState<string | null>(null);
  const activeProjectKeyRef = useRef<string | null>(null);
  const activeWorkspaceKind: SessionWorkspaceKind = (() => {
    if (selectedSession) {
      return selectedSession.workspaceKind
        ?? (chatWorkspaceCwd && selectedSession.cwd === chatWorkspaceCwd ? "chat" : "project");
    }
    const cwd = newSessionCwd ?? activeCwd;
    if (cwd && chatWorkspaceCwd && cwd === chatWorkspaceCwd) return "chat";
    return newSessionWorkspaceKind;
  })();
  const isChatWorkspaceActive = activeWorkspaceKind === "chat";
  // Project-scoped chrome (trust, pickers, file tree, window title) must never
  // receive the hidden chat workspace path.
  const visibleProjectCwd = isChatWorkspaceActive ? null : activeCwd;
  // A chat that owns a folder shows that folder (file tree + viewer) in the right
  // panel so what it made can be opened. Terminals, trust and the rest of the
  // workbench stay project-only, so they keep using visibleProjectCwd.
  const chatFolderCwd = isChatWorkspaceActive && selectedSession?.chatFolder ? selectedSession.cwd : null;
  const workbenchCwd = visibleProjectCwd ?? chatFolderCwd;
  const projectPickerStartCwd = isChatWorkspaceActive
    ? null
    : selectedSession?.cwd ?? newSessionCwd ?? activeCwd;
  // Until the server tells us the hidden chat cwd, an invalid URL cwd cannot
  // be classified. Keep it out of the error card rather than risk showing the
  // internal Chat workspace path during the first paint.
  const showInitialRequestedCwd = Boolean(
    chatWorkspaceCwd
      && initialNavigation.requestedCwd
      && initialNavigation.requestedCwd !== chatWorkspaceCwd,
  );
  const selectedChatSessionId = selectedSession?.id ?? null;
  useEffect(() => {
    if (!isChatWorkspaceActive) return;
    const resetPanel = () => {
      setRightPanelOpen(false);
      setRightPanelExpanded(false);
      setFileTreeOpen(false);
      setFileTabs([]);
      setActiveFileTabId(null);
    };
    resetPanel();
    // A chat's files belong to its own folder: they never follow into another
    // chat or a project.
    return resetPanel;
  }, [isChatWorkspaceActive, selectedChatSessionId]);
  // True once the initial ?session= URL param has been resolved (or confirmed absent)
  const [initialSessionRestored, setInitialSessionRestored] = useState<boolean>(() => !initialSessionId);
  // sessionStorage is empty during SSR. Applying the tab's remembered session
  // in the useState initializer made the first client tree differ from the
  // server HTML (sidebar "select project" vs ""). Restore after mount instead.
  useLayoutEffect(() => {
    const next = withTabOpen(initialNavigation, getTabOpen());
    if (next === initialNavigation) return;
    setInitialNavigation(next);
    if (next.sessionId) setInitialSessionRestored(false);
  }, [initialNavigation]);
  // Suppresses sessionKey bump in handleCwdChange during the initial URL restore
  const suppressCwdBumpRef = useRef(false);
  // Guards the async workspace restore so a slow response from an earlier
  // switch cannot resurrect a session into a project the user already left.
  const workspaceRestoreTokenRef = useRef(0);

  const invalidateWorkspaceRestore = useCallback(() => {
    workspaceRestoreTokenRef.current += 1;
  }, []);

  // Persist every active-session transition, including new and forked sessions
  // that bypass the sidebar selection handler. Transient sessions do not yet
  // carry projectKey, so use the active project identity until hydration.
  // The workspace memory is shared by every tab; the tab memory keeps this
  // tab's own session so a reload does not follow another tab's last pick.
  // New session is a selection too: remember the composer cwd so reload stays
  // on that UI instead of resurrecting the previous chat.
  useEffect(() => {
    if (selectedSession) {
      const projectKey = selectedSession.projectKey
        ?? activeProjectKeyRef.current
        ?? workspaceKeyOf(selectedSession);
      setLastOpenSession(projectKey, selectedSession.id);
      setTabOpenSession(selectedSession.id);
      return;
    }
    if (newSessionCwd) setTabOpenNewSession(newSessionCwd);
  }, [newSessionCwd, selectedSession]);

  useEffect(() => {
    const requestedCwd = initialNavigation.requestedCwd;
    if (!requestedCwd) return;

    const controller = new AbortController();
    setInitialCwdStatus("validating");
    setInitialCwdError(null);

    void fetch("/api/cwd/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: requestedCwd }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({})) as {
          cwd?: string;
          error?: string;
          workspaceKind?: SessionWorkspaceKind;
        };
        if (!response.ok || !data.cwd) {
          throw new Error(data.error ?? `HTTP ${response.status}`);
        }

        // The sidebar will notify us when it adopts this cwd. Avoid remounting
        // the just-created empty chat during that initial synchronization.
        suppressCwdBumpRef.current = true;
        const draftId = `initial:${requestedCwd}`;
        setNewSessionDraftId(draftId);
        activeNewSessionDraftKeyRef.current = `new:${draftId}:${data.cwd}`;
        setNewSessionCwd(data.cwd);
        if (data.workspaceKind === "chat") {
          setChatWorkspaceCwd(data.cwd);
          setNewSessionWorkspaceKind("chat");
        }
        setInitialCwdStatus("ready");
        if (!new URLSearchParams(window.location.search).get("cwd")) {
          router.replace(`?cwd=${encodeURIComponent(data.cwd)}`, { scroll: false });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setInitialCwdError(error instanceof Error ? error.message : String(error));
        setInitialCwdStatus("error");
      });

    return () => controller.abort();
  }, [initialNavigation, router]);

  // Restore the workspace's last open session after switching to it. Called
  // from handleCwdChange once the outgoing context has been reset. The session
  // is looked up against the live list so a deleted or drifted session falls
  // back to the default welcome page instead of erroring.
  const restoreWorkspaceContext = useCallback((projectKey: string, cwd: string) => {
    const token = ++workspaceRestoreTokenRef.current;
    const lastOpenSessionId = getLastOpenSession(projectKey);
    if (!lastOpenSessionId) return;
    const adopt = (d: { sessions: SessionInfo[] } | null) => {
      if (token !== workspaceRestoreTokenRef.current) return; // stale switch
      const s = d?.sessions.find((x) => x.id === lastOpenSessionId);
      if (!s) {
        // The list loaded but the remembered session is gone — forget it.
        // When the list itself failed (d === null) keep the memory so a
        // later switch retries the restore.
        if (d) clearLastOpen(projectKey);
        return;
      }
      if (workspaceKeyOf(s) !== projectKey) {
        // Defensive: the remembered session drifted out of this workspace.
        clearLastOpen(projectKey);
        return;
      }
      // Keep the temporary composer's draft in its cwd, even when the
      // remembered session belongs to another worktree of this project.
      const activeDraftKey = activeNewSessionDraftKeyRef.current;
      if (activeDraftKey) {
        rekeyDraft(activeDraftKey, parkedNewSessionDraftKey(cwd));
      }
      activeNewSessionDraftKeyRef.current = null;
      // Selecting the session must remount the chat with the session
      // present: useAgentSession loads content in a mount-only effect, so
      // the null-session welcome mount from the switch would never load
      // the restored session's messages.
      setSelectedSession(s);
      setSessionKey((k) => k + 1);
      // A direct Scheduled / Artifacts URL can restore its hidden workspace while
      // sessions load. That fills the chat but must not switch the visible page.
      if (!pageOpenRef.current) {
        if (new URLSearchParams(window.location.search).get("session") !== s.id) {
          router.replace(`?session=${encodeURIComponent(s.id)}`, { scroll: false });
        }
      }
    };
    // Fast path: the sidebar already delivered the catalogue — restore
    // without waiting on a fresh /api/sessions round trip.
    if (sessionCatalog.length > 0) {
      adopt({ sessions: sessionCatalog });
      return;
    }
    void fetch("/api/sessions")
      .then((r) => (r.ok ? (r.json() as Promise<{ sessions: SessionInfo[] }>) : null))
      .then(adopt)
      .catch(() => {
        // Network hiccup: keep the remembered session for a later retry.
      });
  }, [router, sessionCatalog]);

  const handleCwdChange = useCallback((
    cwd: string | null,
    projectRoot?: string | null,
    projectKey?: string | null,
    workspaceKind?: SessionWorkspaceKind,
  ) => {
    invalidateWorkspaceRestore();
    const currentFreshCwd = newSessionCwd ?? activeCwd;
    setActiveCwd(cwd);
    if (workspaceKind) setNewSessionWorkspaceKind(workspaceKind);
    // Skip if cwd is null (initial mount).
    if (!cwd) return;
    const newProject = workspaceKind === "chat" ? cwd : projectKey ?? projectRoot ?? cwd;
    const currentProject = activeProjectKeyRef.current
      ?? (selectedSession ? workspaceKeyOf(selectedSession) : null);
    activeProjectKeyRef.current = newProject;

    // Keep the project identity in sync during the initial URL restore without
    // remounting the just-created or restored chat.
    if (suppressCwdBumpRef.current) {
      suppressCwdBumpRef.current = false;
      return;
    }
    // The server may hydrate a normalized key after a custom cwd is already
    // active. Updating identity for the exact same cwd is not a user switch.
    if (currentFreshCwd === cwd && currentProject !== newProject) return;
    // Existing sessions stay open when the worktree selector moves within the
    // same project. A fresh composer must remount when its effective cwd moves,
    // otherwise its already-created runtime would keep sending to the old cwd.
    if (
      currentProject === newProject
      && (selectedSession !== null || currentFreshCwd === cwd)
    ) {
      return;
    }
    // Clicking a session of another project also moves the effective cwd —
    // as a side effect of opening it, not as a project-picker switch. The
    // click has already committed, so `selectedSession` here IS the clicked
    // session: keep it open and only drop file tabs left over from the
    // previous project, instead of blanking the chat into a new session.
    if (selectedSession && (selectedSession.projectRoot ?? selectedSession.cwd) === newProject) {
      setFileTabs([]);
      setActiveFileTabId(null);
      setRightPanelOpen(false);
      return;
    }
    // Close any session that belongs to a different project — it no longer
    // matches the selected project directory.
    const previousDraftKey = activeNewSessionDraftKeyRef.current;
    if (previousDraftKey && currentFreshCwd) {
      rekeyDraft(previousDraftKey, parkedNewSessionDraftKey(currentFreshCwd));
    }
    const draftId = typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const draftKey = `new:${draftId}:${cwd}`;
    rekeyDraft(parkedNewSessionDraftKey(cwd), draftKey);
    setNewSessionDraftId(draftId);
    activeNewSessionDraftKeyRef.current = draftKey;
    setSelectedSession(null);
    setNewSessionCwd((prev) => {
      if (prev && prev !== cwd) return null;
      return prev;
    });
    setBranchTree([]);
    setBranchActiveLeafId(null);
    setBranchSwitchLocked(false);
    setSystemPrompt(null);
    setSystemTools(null);
    setSystemInfoLoading(false);
    setActiveTopPanel(null);
    if (currentProject !== newProject) {
      // File tabs are keyed by absolute path, so tabs opened in the previous
      // project must not linger. Same-project worktree switches keep them.
      // Without a previous project (page load) there is nothing to drop, and
      // this closure may predate the terminal tabs restored from sessionStorage.
      if (currentProject) {
        setFileTabs([]);
        if (!activeFileTabId || activeFileTabId.startsWith("file:") || activeFileTabId.startsWith("execution:")) {
          setActiveFileTabId(null);
          setRightPanelOpen(false);
        }
      }
      // Restore the workspace we switched to: its last open session, or keep
      // the default welcome page when none is remembered.
      restoreWorkspaceContext(newProject, cwd);
    }
    // This callback also runs when the sidebar picks its default project on a
    // direct Scheduled / Artifacts URL. There is no explicit navigation away
    // from that page yet, so retain the URL that made it visible.
    if (!pageOpenRef.current) {
      router.replace(typeof window !== "undefined" ? window.location.pathname : "/", { scroll: false });
    }
  }, [activeCwd, activeFileTabId, invalidateWorkspaceRestore, newSessionCwd, router, selectedSession, restoreWorkspaceContext]);

  const handleSelectSession = useCallback((session: SessionInfo, isRestore = false, entryId?: string, blockIndex?: number) => {
    // Picking a session means leaving Scheduled / Artifacts; a cold-start restore must not.
    if (!isRestore) {
      setWorkspaceView(null);
      setTaskSessionId(null);
    }
    setNewSessionWorkspaceKind(
      session.workspaceKind
      ?? (chatWorkspaceCwd && session.cwd === chatWorkspaceCwd ? "chat" : "project"),
    );
    setSearchTarget(entryId ? { sessionId: session.id, entryId, blockIndex } : null);
    invalidateWorkspaceRestore();
    const activeDraftKey = activeNewSessionDraftKeyRef.current;
    const activeDraftCwd = newSessionCwd ?? (selectedSession === null ? activeCwd : null);
    if (activeDraftKey && activeDraftCwd) {
      rekeyDraft(activeDraftKey, parkedNewSessionDraftKey(activeDraftCwd));
    }
    activeNewSessionDraftKeyRef.current = null;
    // Adopt an explicitly selected session before the sidebar reports its cwd.
    const projectKey = workspaceKeyOf(session);
    if (activeProjectKeyRef.current !== projectKey) {
      // As in handleCwdChange: a page load has no previous project's tabs to drop.
      if (activeProjectKeyRef.current) {
        setFileTabs([]);
        if (!activeFileTabId || activeFileTabId.startsWith("file:") || activeFileTabId.startsWith("execution:")) {
          setActiveFileTabId(null);
          setRightPanelOpen(false);
        }
      }
      setActiveTopPanel(null);
    }
    activeProjectKeyRef.current = projectKey;
    // Re-clicking the already-open session must not remount the chat and
    // re-run the full load/positioning cycle. Only skip when the effective
    // cwd context already matches — otherwise a pending cwd move still needs
    // the full re-select flow.
    if (!isRestore && selectedSession) {
      const sameProject =
        workspaceKeyOf(selectedSession) === workspaceKeyOf(session);
      if (selectedSession.id === session.id && sameProject) {
        if (pageOpenRef.current) router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
        if (isMobile) setSidebarOpen(false);
        return;
      }
    }
    setNewSessionCwd(null);
    setSelectedSession(session);
    // Do not bump sessionKey here — ChatWindow stays mounted and swaps
    // session data in place so the fixed input dock does not flash.
    setBranchTree([]);
    setBranchActiveLeafId(null);
    setBranchSwitchLocked(false);
    branchLeafChangeFnRef.current = null;
    setSystemPrompt(null);
    setSessionStats(null);
    setContextUsage(null);
    setActiveTopPanel(null);
    setTopMoreOpen(false);
    setSystemTools(null);
    setSystemInfoLoading(false);
    setInitialSessionRestored(true);
    // On mobile, collapse the overlay drawer so the chat is revealed after pick.
    if (isMobile && !isRestore) setSidebarOpen(false);
    if (isRestore) {
      // Suppress the redundant sessionKey bump that would come from the
      // onCwdChange effect firing after setSelectedCwd in the sidebar
      suppressCwdBumpRef.current = true;
    }
    // Skip router.replace when the URL already has this session — calling
    // replace in production Next.js triggers a Suspense remount loop.
    // Tab-memory restore lands on `/` and must write `?session=` so reload
    // and copy-link keep this session.
    if (isRestore && pageOpenRef.current) {
      // A cold-start restore behind the Scheduled / Artifacts page leaves `?view=` alone.
    } else if (!isRestore || new URLSearchParams(window.location.search).get("session") !== session.id) {
      router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
    }
  }, [activeCwd, activeFileTabId, chatWorkspaceCwd, invalidateWorkspaceRestore, router, isMobile, newSessionCwd, selectedSession]);

  const handleNewSession = useCallback((
    sessionId: string,
    cwd: string,
    workspaceKind?: SessionWorkspaceKind,
  ) => {
    const resolvedWorkspaceKind = workspaceKind
      ?? (chatWorkspaceCwd && cwd === chatWorkspaceCwd ? "chat" : newSessionWorkspaceKind);
    setWorkspaceView(null);
    setTaskSessionId(null);
    invalidateWorkspaceRestore();
    setNewSessionWorkspaceKind(resolvedWorkspaceKind);
    // "New task" is an explicit reset. A cwd-based blank-task draft would
    // otherwise be reloaded immediately when the composer remounts (legacy
    // key scheme kept for drafts written by older builds).
    clearDraft(`new:${cwd}`);
    const draftKey = `new:${sessionId}:${cwd}`;
    rekeyDraft(parkedNewSessionDraftKey(cwd), draftKey);
    activeNewSessionDraftKeyRef.current = draftKey;
    setNewSessionDraftId(sessionId);
    setSelectedSession(null);
    setNewSessionCwd(cwd);
    // A second click in the same cwd must still create a clean composer. The
    // cwd-derived session identity alone cannot distinguish those blank tasks.
    setSessionKey((key) => key + 1);
    setBranchTree([]);
    setBranchActiveLeafId(null);
    branchLeafChangeFnRef.current = null;

    setBranchSwitchLocked(false);
    setSystemPrompt(null);
    setSessionStats(null);
    setContextUsage(null);
    setSystemTools(null);
    setSystemInfoLoading(false);
    setActiveTopPanel(null);
    if (resolvedWorkspaceKind === "chat") {
      setFileTabs([]);
      setActiveFileTabId(null);
      setFileTreeOpen(false);
      setRightPanelOpen(false);
      setRightPanelExpanded(false);
    }
    if (isMobile) setSidebarOpen(false);
    router.replace(`?cwd=${encodeURIComponent(cwd)}`, { scroll: false });
  }, [chatWorkspaceCwd, invalidateWorkspaceRestore, router, isMobile, newSessionWorkspaceKind]);

  const handleProjectsChange = useCallback((projectRoots: string[]) => {
    setAvailableProjectRoots((previous) => (
      previous.length === projectRoots.length && previous.every((root, index) => root === projectRoots[index])
        ? previous
        : projectRoots
    ));
  }, []);

  // The keyboard shortcut and the app menu start a session in the active cwd,
  // which is an archived project while one of its sessions is open. Those stay
  // readable; a new one waits until the project is restored (sidebar rule).
  const blockArchivedNewSession = useCallback((cwd: string): boolean => {
    const root = archivedProjectRootFor(cwd, sessionCatalog);
    if (!root) return false;
    appNotify.info({ message: translate("sidebar.projectArchivedNewSession", { name: getProjectDisplayName(root, [root]) }) });
    return true;
  }, [sessionCatalog, translate]);

  const handleProjectChangeFromComposer = useCallback((projectRoot: string) => {
    if (selectedSession || isChatWorkspaceActive) return;
    handleNewSession(`project-${Date.now()}`, projectRoot, "project");
  }, [handleNewSession, isChatWorkspaceActive, selectedSession]);

  const handleSelectProjectFromComposer = useCallback(async () => {
    if (!desktopMode || isChatWorkspaceActive) return;
    try {
      const cwd = await selectProjectDirectoryNative(projectPickerStartCwd, "");
      if (!cwd) return;
      // Picking a folder is the explicit "add project" gesture: it restores an archived one.
      const archivedRoot = archivedProjectRootFor(cwd, sessionCatalog);
      if (archivedRoot) restoreProjectRoot(archivedRoot);
      handleNewSession(`project-${Date.now()}`, cwd, "project");
    } catch (error) {
      console.error("Failed to switch project:", error);
    }
  }, [desktopMode, handleNewSession, isChatWorkspaceActive, projectPickerStartCwd, sessionCatalog]);

  const handleNativeMenuAction = useCallback((payload: string) => {
    if (payload === "new-session") {
      const cwd = isChatWorkspaceActive ? chatWorkspaceCwd : activeCwd;
      if (cwd && (isChatWorkspaceActive || !blockArchivedNewSession(cwd))) {
        handleNewSession(
          `native-menu-${Date.now()}`,
          cwd,
          isChatWorkspaceActive ? "chat" : "project",
        );
      }
      return;
    }
    if (payload === "settings-general" || payload === "settings-models") {
      setActiveTopPanel(null);
      setTopMoreOpen(false);
      setSettingsSection(payload === "settings-general" ? "general" : "models");
    }
  }, [activeCwd, blockArchivedNewSession, chatWorkspaceCwd, handleNewSession, isChatWorkspaceActive]);

  const openSettingsAtLastSection = useCallback(() => {
    setActiveTopPanel(null);
    setTopMoreOpen(false);
    // P1: the plain Settings button opens a phone's Settings on its list of sections.
    setSettingsOpenAtHome(true);
    // A project-only section without a project falls back to General (SettingsPanel re-checks).
    setSettingsSection(getLastSettingsSection(
      isChatWorkspaceActive ? null : selectedSession?.cwd ?? newSessionCwd ?? activeCwd,
    ));
  }, [activeCwd, isChatWorkspaceActive, newSessionCwd, selectedSession]);

  const toggleShortcutHelp = useCallback(() => {
    setShortcutHelpOpen((open) => {
      if (!open) {
        setActiveTopPanel(null);
        setTopMoreOpen(false);
      }
      return !open;
    });
  }, []);

  // The native macOS menu is the only reliable route when the webview has no
  // focused element. Route its custom items back through the same app state.
  useNativeAppMenu(handleNativeMenuAction);

  // Global keyboard shortcuts (handles Esc, Ctrl+Alt+N etc.)
  useEditHistoryShortcut();
  useGlobalKeyboardShortcuts({
    onNewSession: settingsSection || shortcutHelpOpen
      ? undefined
      : (cwd: string) => {
        if (!isChatWorkspaceActive && blockArchivedNewSession(cwd)) return;
        handleNewSession(
          `kb-${Date.now()}`,
          cwd,
          isChatWorkspaceActive ? "chat" : "project",
        );
      },
    activeCwd: isChatWorkspaceActive ? chatWorkspaceCwd : activeCwd,
    // Only while open: a closed panel must leave \ and focus alone.
    onCloseRightPanel: rightPanelOpen && !shortcutHelpOpen ? handleRightPanelClose : undefined,
    // Already open: leave it where it is.
    onOpenSettings: settingsSection ? undefined : openSettingsAtLastSection,
    onShortcutHelp: settingsSection ? undefined : toggleShortcutHelp,
    onToggleSidebar: settingsSection || shortcutHelpOpen ? undefined : handleSidebarToggle,
    onFocusComposer: settingsSection || shortcutHelpOpen ? undefined : () => chatInputRef.current?.focus(),
  });

  useEffect(() => {
    if (!shortcutHelpOpen) return;
    const dialog = shortcutHelpDialogRef.current;
    const opener = document.activeElement;
    dialog?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setShortcutHelpOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = dialog?.querySelectorAll<HTMLElement>(`
        button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])
      `);
      if (!focusable?.length) return;
      event.preventDefault();
      const next = event.shiftKey ? focusable[focusable.length - 1] : focusable[0];
      next.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      const focusable = opener as (Element & Partial<HTMLElement>) | null;
      if (focusable?.isConnected && typeof focusable.focus === "function") {
        focusable.focus({ preventScroll: true });
      }
    };
  }, [shortcutHelpOpen]);

  // Client-built transient SessionInfo (new session / fork) lacks the
  // server-computed projectKey, which the same-project check in
  // handleCwdChange relies on. Hydrate it from the session list so switching
  // worktrees right after creating a session doesn't close the chat.
  const hydrateSelectedSession = useCallback((sessionId: string) => {
    void fetch("/api/sessions", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ sessions: SessionInfo[] }>) : null))
      .then((d) => {
        const full = d?.sessions.find((s) => s.id === sessionId);
        if (!full) return;
        setSelectedSession((prev) => (
          prev?.id === sessionId
            ? { ...prev, ...full, transient: full.transient ?? false }
            : prev
        ));
      })
      .catch(() => {});
  }, []);

  const handleOpenSession = useCallback(async (sessionId: string, entryId?: string, fromTasks = false) => {
    // Prefer the catalogue the sidebar already delivered: selecting from it
    // avoids a full detail round trip just to obtain the SessionInfo.
    const catalogued = sessionCatalog.find((s) => s.id === sessionId);
    if (catalogued && !catalogued.transient) {
      handleSelectSession(catalogued, false, entryId);
      if (fromTasks) setTaskSessionId(sessionId);
      return;
    }
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" });
      const data = await response.json() as { info?: SessionInfo; error?: string };
      if (!response.ok || !data.info) throw new Error(data.error ?? `HTTP ${response.status}`);
      handleSelectSession(data.info, false, entryId);
      if (fromTasks) setTaskSessionId(sessionId);
    } catch (error) {
      console.error("[pi-web] failed to open session:", error instanceof Error ? error.message : error);
    }
  }, [handleSelectSession, sessionCatalog]);

  const openWorkspaceView = useCallback((view: Exclude<WorkspaceView, null>) => {
    setWorkspaceView(view);
    if (isMobile) setSidebarOpen(false);
    // Skip the replace when the URL already says so (see handleSelectSession).
    if (new URLSearchParams(window.location.search).get("view") !== view) {
      router.replace(`?view=${view}`, { scroll: false });
    }
  }, [isMobile, router]);
  const [waitingTasksKey, setWaitingTasksKey] = useState("[]");
  const [tasksFocus, setTasksFocus] = useState({ waiting: false, seq: 0 });
  const handleOpenTasks = useCallback((waiting: boolean) => {
    // A waiting badge is a one-time shortcut, not a change to the preferred list/calendar mode.
    setTasksFocus((current) => ({ waiting, seq: current.seq + (waiting ? 1 : 0) }));
    openWorkspaceView("tasks");
  }, [openWorkspaceView]);
  // The task the Scheduled page opens on; null opens its list. Bumped per open so
  // picking the same task again from the Tasks calendar still remounts on it.
  const [scheduledFocus, setScheduledFocus] = useState<{ taskId: string; seq: number } | null>(null);
  const handleOpenScheduled = useCallback(() => {
    setScheduledFocus(null);
    openWorkspaceView("scheduled");
  }, [openWorkspaceView]);
  const handleOpenScheduledTask = useCallback((taskId: string) => {
    setScheduledFocus((current) => ({ taskId, seq: (current?.seq ?? 0) + 1 }));
    openWorkspaceView("scheduled");
  }, [openWorkspaceView]);
  const handleOpenArtifacts = useCallback(() => openWorkspaceView("artifacts"), [openWorkspaceView]);

  // Validated and allow-listed like any project pick, which /api/models needs for the new folder.
  const handleBrowseScheduledFolder = useCallback(
    () => selectProjectDirectoryNative(projectPickerStartCwd, ""),
    [projectPickerStartCwd],
  );

  // Called by ChatWindow when a new session gets its real id from pi
  const handleSessionCreated = useCallback((session: SessionInfo, sourceDraftKey: string) => {
    setRefreshKey((k) => k + 1);
    if (activeNewSessionDraftKeyRef.current !== sourceDraftKey) return;
    invalidateWorkspaceRestore();
    activeNewSessionDraftKeyRef.current = null;
    setNewSessionCwd(null);
    setSelectedSession(session);
    hydrateSelectedSession(session.id);
    router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
  }, [invalidateWorkspaceRestore, router, hydrateSelectedSession]);

  const deliverSessionNotification = useCallback(({
    targetSession,
    title,
    body,
    tag,
  }: {
    targetSession: SessionInfo | null;
    title: string;
    body: string;
    tag?: string;
  }) => {
    if (!("Notification" in window)) return;

    const fire = () => {
      const sessionUrl = targetSession ? `/?session=${encodeURIComponent(targetSession.id)}` : "/";
      void showBrowserNotification({
        title,
        body,
        sessionUrl,
        tag,
        onClick: () => {
          window.focus();
          if (targetSession) handleSelectSession(targetSession);
        },
      });
    };

    if (Notification.permission === "granted") {
      fire();
      void setupPushSubscription(locale);
    } else if (Notification.permission === "default") {
      void Notification.requestPermission().then((p) => {
        if (p === "granted") {
          fire();
          void setupPushSubscription(locale);
        }
      });
    }
  }, [handleSelectSession, locale]);

  const [starPromptOpen, setStarPromptOpen] = useState(false);
  // Record the first-seen time on the first launch so the 7-day clock starts.
  useEffect(() => { loadStarPromptState(); }, []);

  const handleAgentEnd = useCallback((end?: AgentEndInfo) => {
    setRefreshKey((k) => k + 1);
    setExplorerRefreshKey((k) => k + 1);
    // Ask for a GitHub star once: after 7 days of use, right after a run that did real work.
    // An open update reminder holds the same corner; the next complex run tries again.
    if (
      end
      && !isHiddenRelation(selectedSession?.relation)
      && !document.querySelector(".native-update-reminder")
      && shouldShowStarPrompt(loadStarPromptState(), end, Date.now())
    ) {
      setStarPromptOpen(true);
    }
    if (selectedSession) hydrateSelectedSession(selectedSession.id);

    // A stopped run did not finish a task: refresh, but announce nothing.
    if (end?.aborted) return;
    if (isHiddenRelation(selectedSession?.relation)) return;
    if (!shouldShowBrowserNotification()) return;
    const targetSession = selectedSession;
    deliverSessionNotification({
      targetSession,
      title: targetSession?.name ?? translate("i18n.sessionComplete"),
      body: translate("i18n.taskFinished"),
      tag: targetSession ? `pi-session-complete:${targetSession.id}` : "pi-session-complete",
    });
  }, [deliverSessionNotification, hydrateSelectedSession, selectedSession, translate]);

  // Scheduled runs have their own notification (success or failure, which task, why).
  // The desktop app shows it natively; a browser tab uses the same path as session completion.
  useScheduledRunNotifications({
    onSound: handleBackgroundTaskDone,
    deliverInBrowser: (notification) => {
      if (!shouldShowBrowserNotification()) return;
      void (async () => {
        const { sessionId } = notification;
        let targetSession: SessionInfo | null = sessionId ? sessionCatalog.find((s) => s.id === sessionId) ?? null : null;
        if (!targetSession && sessionId) {
          const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" }).catch(() => null);
          const data = response?.ok ? await response.json().catch(() => null) as { info?: SessionInfo } | null : null;
          targetSession = data?.info ?? null;
        }
        deliverSessionNotification({ targetSession, title: notification.title, body: notification.body, tag: notification.tag });
      })();
    },
  });

  const handleAttentionNeeded = useCallback((request: BlockingExtensionUiRequest) => {
    if (isHiddenRelation(selectedSession?.relation)) return;
    if (!shouldShowBrowserNotification()) return;
    if (!claimExtensionAttentionNotification(request, notifiedAttentionRequestIdsRef.current)) return;

    deliverSessionNotification({
      targetSession: selectedSession,
      title: translate("i18n.attentionNeeded"),
      body: request.method === "custom"
        ? translate("i18n.extensionInputNeeded")
        : request.title,
      tag: `pi-extension-ui:${request.id}`,
    });
  }, [deliverSessionNotification, selectedSession, translate]);

  const handleAutoName = useCallback(async () => {
    const sessionId = selectedSession?.id;
    if (!sessionId || autoNameInFlightRef.current.has(sessionId)) return;
    autoNameInFlightRef.current.add(sessionId);
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setAutoNameStatus({ kind: "naming" });
    const progress = { message: translate("title.generatingNotice"), type: "info" as const, persistent: true, action: undefined };
    const previousNoticeId = autoNameNoticeIdsRef.current.get(sessionId);
    const noticeId = previousNoticeId && updateAppNotice(previousNoticeId, progress)
      ? previousNoticeId
      : appNotify.info(progress);
    autoNameNoticeIdsRef.current.set(sessionId, noticeId);

    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/auto-name`, {
        method: "POST",
        signal: AbortSignal.timeout(105_000),
      });
      const body = (await response.json().catch(() => ({}))) as { title?: string; error?: string };
      if (!response.ok || !body.title) {
        throw new Error(body.error || `HTTP ${response.status}`);
      }

      const title = body.title.trim();
      if (!title) throw new Error(translate("title.emptyResponse"));
      const completed = { message: translate("title.updatedNotice", { title }), type: "success" as const, persistent: false };
      if (!updateAppNotice(noticeId, completed)) appNotify.success(completed);
      setRefreshKey((key) => key + 1);
      if (activeSessionIdRef.current !== sessionId) return;
      setSelectedSession((current) => current?.id === sessionId ? { ...current, name: title } : current);
      setSessionStats((current) => current?.sessionId === sessionId ? { ...current, sessionName: title } : current);
      setAutoNameStatus({ kind: "success" });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 1800);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const authenticationFailed = /\b401\b|authentication[_ ](?:error|fails?)|invalid[_ ]api[_ ]?key/i.test(detail);
      const message = authenticationFailed
        ? translate("title.authError")
        : error instanceof Error && error.name === "TimeoutError"
          ? translate("title.timeoutNotice")
          : translate("title.errorNotice", { error: detail });
      const failed = {
        message, type: "error" as const, persistent: true,
        action: { label: translate("title.modelSettings"), run: () => setSettingsSection("models") },
      };
      if (!updateAppNotice(noticeId, failed)) appNotify.error(failed);
      if (activeSessionIdRef.current !== sessionId) return;
      setAutoNameStatus({ kind: "error", message });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 5000);
    } finally {
      autoNameInFlightRef.current.delete(sessionId);
    }
  }, [selectedSession?.id, translate]);

  useEffect(() => {
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setAutoNameStatus(selectedSession?.id && autoNameInFlightRef.current.has(selectedSession.id) ? { kind: "naming" } : { kind: "idle" });
  }, [selectedSession?.id]);

  const handleSessionForked = useCallback((newSessionId: string) => {
    invalidateWorkspaceRestore();
    activeNewSessionDraftKeyRef.current = null;
    setRefreshKey((k) => k + 1);
    setNewSessionCwd(null);
    setSelectedSession((prev) => ({
      ...(prev ?? { path: "", cwd: "", created: "", modified: "", messageCount: 0, firstMessage: "" }),
      id: newSessionId,
      transient: false,
    }));
    hydrateSelectedSession(newSessionId);
    router.replace(`?session=${encodeURIComponent(newSessionId)}`, { scroll: false });
  }, [invalidateWorkspaceRestore, router, hydrateSelectedSession]);

  // The Artifacts page's "continue in new chat": like the quote flow, a fork at
  // the artifact's entry that sends the prompt once it opens. The source may
  // not be the session shown, so the fork is opened from its own info.
  const handleContinueArtifact = useCallback(async (
    sourceSessionId: string,
    sourceEntryId: string,
    prompt: string,
  ) => {
    const result = await sendAgentCommand<{ newSessionId?: string }>(sourceSessionId, {
      type: "fork_branch",
      entryId: sourceEntryId,
    });
    if (!result?.newSessionId) throw new Error(translate("chat.quoteForkFailed"));
    const response = await fetch(`/api/sessions/${encodeURIComponent(result.newSessionId)}`, { cache: "no-store" });
    const data = await response.json().catch(() => ({})) as { info?: SessionInfo; error?: string };
    if (!response.ok || !data.info) throw new Error(data.error ?? translate("chat.quoteForkFailed"));
    setPendingQuotePrompt({ sessionId: result.newSessionId, text: prompt });
    setRefreshKey((k) => k + 1);
    handleSelectSession(data.info);
  }, [handleSelectSession, translate]);

  const handleInitialRestoreDone = useCallback(() => {
    setInitialSessionRestored(true);
  }, []);

  const handleSessionDeleted = useCallback((sessionId: string) => {
    invalidateWorkspaceRestore();
    setRefreshKey((k) => k + 1);
    if (selectedSession?.id === sessionId) {
      clearTabOpenSession(sessionId);
      const cwd = selectedSession.cwd;
      const wasChat = isChatWorkspaceActive || selectedSession.workspaceKind === "chat";
      const draftId = typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      setNewSessionDraftId(draftId);
      activeNewSessionDraftKeyRef.current = cwd ? `new:${draftId}:${cwd}` : null;
      setSelectedSession(null);
      setNewSessionCwd(cwd ?? null);
      if (wasChat) {
        setNewSessionWorkspaceKind("chat");
        setFileTabs([]);
        setActiveFileTabId(null);
        setFileTreeOpen(false);
        setRightPanelOpen(false);
        setRightPanelExpanded(false);
      }
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setBranchSwitchLocked(false);
      setSystemPrompt(null);
      setSystemTools(null);
      setSystemInfoLoading(false);
      setActiveTopPanel(null);
      router.replace(cwd ? `?cwd=${encodeURIComponent(cwd)}` : (typeof window !== "undefined" ? window.location.pathname : "/"), { scroll: false });
    }
  }, [invalidateWorkspaceRestore, isChatWorkspaceActive, selectedSession, router]);

  const handleOpenFile = useCallback((
    filePath: string,
    fileName: string,
    options?: { sourceSessionId?: string | null; modeHint?: "diff"; target?: FileLinkTarget },
  ) => {
    if (isChatWorkspaceActive && !(chatFolderCwd && isPathInside(filePath, chatFolderCwd))) return;
    const sourceSessionId = options?.sourceSessionId;
    const modeHint = options?.modeHint;
    const tabId = `file:${filePath}`;
    setFileTabs((prev) => openFileTab(prev, {
      fileName,
      filePath,
      modeHint,
      page: options?.target?.page,
      lines: options?.target?.lines,
      sourceSessionId,
      tabId,
    }));
    setActiveFileTabId(tabId);
    setRightPanelOpen(true);
    // On mobile the file panel is full-screen; close the drawer so it shows.
    if (isMobile) setSidebarOpen(false);
  }, [chatFolderCwd, isChatWorkspaceActive, isMobile]);

  const [copiedSessionField, setCopiedSessionField] = useState<SessionCopyField | null>(null);
  const sessionCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleCopySessionField = useCallback((field: SessionCopyField, value: string) => {
    void copyText(value).then(() => {
      if (sessionCopyTimerRef.current) clearTimeout(sessionCopyTimerRef.current);
      setCopiedSessionField(field);
      sessionCopyTimerRef.current = setTimeout(() => setCopiedSessionField(null), 1400);
    }).catch(() => {});
  }, []);

  const handleOpenLinkedFile = useCallback((filePath: string, target?: FileLinkTarget) => {
    handleOpenFile(filePath, getFileName(filePath), { sourceSessionId: selectedSession?.id ?? null, target });
  }, [handleOpenFile, selectedSession?.id]);

  const handleOpenTerminal = useCallback((cwd: string) => {
    if (isChatWorkspaceActive) return;
    const existing = terminalTabs.find((tab) => tab.cwd === cwd);
    const tab = existing ?? newTerminalTab(cwd);
    if (!existing) setTerminalTabs((tabs) => [...tabs, tab]);
    if (terminalsAtBottom) {
      setDockTerminalId(tab.id);
      revealTerminalDock();
      return;
    }
    setActiveFileTabId(tab.id);
    setRightPanelOpen(true);
    if (isMobile) setSidebarOpen(false);
  }, [isChatWorkspaceActive, terminalTabs, terminalsAtBottom, revealTerminalDock, isMobile]);

  // A chat shows no terminals; the dock comes back with the next project.
  const terminalDockVisible = terminalsAtBottom && terminalDockOpen && terminalTabs.length > 0 && !isChatWorkspaceActive;
  const restartTerminal = (id: string) => setTerminalTabs((tabs) => tabs.map((item) => item.id === id ? { ...item, closing: "restart" } : item));
  const handleTerminalDockToggle = () => {
    if (terminalDockVisible) {
      setTerminalDockOpen(false);
      chatInputRef.current?.focus();
    } else if (terminalTabs.length) {
      revealTerminalDock();
    } else if (visibleProjectCwd) {
      handleOpenTerminal(visibleProjectCwd);
    }
  };

  // Message cards open artifacts through lib/artifact-store. An automatic open
  // (a streamed artifact just finished) is skipped on mobile, where the panel
  // would cover the reply that is still being read.
  useEffect(() => setArtifactOpener((request) => {
    if (isChatWorkspaceActive) return;
    if (request.auto && isMobile) return;
    setArtifactTabs((tabs) => upsertArtifactTab(tabs, request, Date.now()));
    setActiveFileTabId(artifactTabId(request.sessionId, request.identifier));
    if (request.reveal !== false) setRightPanelOpen(true);
  }), [isChatWorkspaceActive, isMobile]);

  const selectedSessionId = selectedSession?.id ?? null;
  // Read by the effect below without re-running it on every tab change.
  const panelTabsRef = useRef({ fileTabs, terminalTabs: panelTerminalTabs });
  useEffect(() => {
    panelTabsRef.current = { fileTabs, terminalTabs: panelTerminalTabs };
  });
  useEffect(() => {
    setArtifactTabs((tabs) => artifactTabsForSession(tabs, selectedSessionId));
    setActiveFileTabId((current) => (
      current?.startsWith("artifact:") && !current.startsWith(`artifact:${selectedSessionId}:`)
        ? panelTabsRef.current.fileTabs.at(-1)?.id ?? panelTabsRef.current.terminalTabs.at(-1)?.id ?? null
        : current
    ));
  }, [selectedSessionId]);

  const handleTerminalClosed = (tab: TerminalTab) => {
    const replacement = tab.closing === "restart" ? newTerminalTab(tab.cwd) : null;
    const remaining = terminalTabs.filter((item) => item.id !== tab.id);
    setTerminalTabs((tabs) => tabs.flatMap((item) => item.id !== tab.id ? [item] : replacement ? [replacement] : []));
    if (terminalsAtBottom) {
      setDockTerminalId((current) => current !== tab.id ? current : replacement?.id ?? null);
      if (!replacement && !remaining.length) setTerminalDockOpen(false);
      return;
    }
    setActiveFileTabId((current) => current !== tab.id ? current : replacement?.id ?? remaining.at(-1)?.id ?? fileTabs.at(-1)?.id ?? null);
    if (!replacement && !remaining.length && !fileTabs.length && !artifactTabs.length) setRightPanelOpen(false);
  };

  const showExecutionPanel = (reviewCount?: number) => {
    if (!selectedSession || isChatWorkspaceActive) return;
    setTopMoreOpen(false);
    setActiveTopPanel(null);
    const label = translate("execution.title");
    setFileTabs(tabs => {
      const next = tabs.slice();
      if (!next.some(tab => tab.id === EXECUTION_TAB)) {
        next.push({ id: EXECUTION_TAB, kind: "execution", label, filePath: label });
      }
      if (reviewCount) {
        const title = translate("review.changes", { count: reviewCount });
        const review: Tab = { id: REVIEW_TAB, kind: "execution", label: title, filePath: title, sourceSessionId: selectedSession.id };
        const index = next.findIndex(tab => tab.id === REVIEW_TAB);
        if (index === -1) next.push(review);
        else next[index] = review;
      }
      return next;
    });
    setActiveFileTabId(reviewCount ? REVIEW_TAB : EXECUTION_TAB);
    setFileTreeNarrowOverride(false);
    setRightPanelOpen(true);
    if (isMobile) setSidebarOpen(false);
  };

  const openExecution = () => showExecutionPanel();

  const handleCloseFileTab = useCallback((tabId: string) => {
    if (tabId.startsWith("agent:")) {
      const sessionId = tabId.slice("agent:".length);
      const remaining = visibleSideTabs.filter((tab) => tab.sessionId !== sessionId);
      setSideTabs((tabs) => tabs.filter((tab) => tab.sessionId !== sessionId));
      setActiveFileTabId((cur) => cur !== tabId ? cur : fileTabs.at(-1)?.id ?? panelTerminalTabs.at(-1)?.id ?? artifactTabs.at(-1)?.id ?? (remaining.at(-1) ? `agent:${remaining.at(-1)!.sessionId}` : null));
      if (!remaining.length && !fileTabs.length && !panelTerminalTabs.length && !artifactTabs.length) setRightPanelOpen(false);
      return;
    }
    if (artifactTabs.some((tab) => tab.id === tabId)) {
      const remaining = artifactTabs.filter((tab) => tab.id !== tabId);
      setArtifactTabs(remaining);
      setActiveFileTabId((cur) => cur !== tabId ? cur : remaining.at(-1)?.id ?? fileTabs.at(-1)?.id ?? panelTerminalTabs.at(-1)?.id ?? null);
      if (!remaining.length && !fileTabs.length && !panelTerminalTabs.length && !visibleSideTabs.length) setRightPanelOpen(false);
      return;
    }
    if (terminalTabs.some((tab) => tab.id === tabId)) {
      setTerminalTabs((tabs) => tabs.map((tab) => tab.id === tabId && !tab.closing ? { ...tab, closing: "close" } : tab));
      return;
    }
    setFileTabs((prev) => {
      const next = prev.filter((t) => t.id !== tabId);
      if (next.length === 0 && panelTerminalTabs.length === 0 && artifactTabs.length === 0 && visibleSideTabs.length === 0) setRightPanelOpen(false);
      return next;
    });
    setActiveFileTabId((cur) => {
      if (cur !== tabId) return cur;
      const remaining = fileTabs.filter((t) => t.id !== tabId);
      return remaining.at(-1)?.id ?? panelTerminalTabs.at(-1)?.id ?? artifactTabs.at(-1)?.id ?? null;
    });
  }, [fileTabs, terminalTabs, panelTerminalTabs, artifactTabs, visibleSideTabs]);

  useEffect(() => {
    const review = fileTabs.find(tab => tab.id === REVIEW_TAB);
    if (review && review.sourceSessionId !== selectedSession?.id) handleCloseFileTab(REVIEW_TAB);
    else if (!selectedSession && fileTabs.some(tab => tab.id === EXECUTION_TAB)) handleCloseFileTab(EXECUTION_TAB);
  }, [selectedSession, fileTabs, handleCloseFileTab]);

  // An extension's ctx.shutdown() ended the session's runtime, as pi quits: leave it the
  // way a deleted session is left (the refreshed list shows whether its file remains).
  const handleSessionEnded = useCallback((sessionId: string) => {
    handleSessionDeleted(sessionId);
    handleCloseFileTab(`agent:${sessionId}`);
  }, [handleSessionDeleted, handleCloseFileTab]);

  // --- C1: side chats in right-panel tabs ---
  // Restored once from this browser tab, then written back on every change.
  useEffect(() => {
    try {
      setSideTabs(readSideTabs(window.sessionStorage.getItem(SIDE_TABS_KEY)));
    } catch {
      // Private mode or blocked storage: tabs live for this page only.
    }
    setSideTabsRestored(true);
  }, []);
  useEffect(() => {
    if (!sideTabsRestored) return;
    try {
      const value = writeSideTabs(sideTabs);
      if (value === null) window.sessionStorage.removeItem(SIDE_TABS_KEY);
      else window.sessionStorage.setItem(SIDE_TABS_KEY, value);
    } catch {
      // Best-effort, as above.
    }
  }, [sideTabs, sideTabsRestored]);

  // A deleted side chat's tab goes once the catalog no longer lists it; a
  // just-forked one waits until the catalog has shown it.
  const seenSideIdsRef = useRef(new Set<string>());
  useEffect(() => {
    if (sessionCatalog.length === 0) return;
    const ids = new Set(sessionCatalog.map((session) => session.id));
    for (const tab of sideTabs) if (ids.has(tab.sessionId)) seenSideIdsRef.current.add(tab.sessionId);
    setSideTabs((tabs) => pruneSideTabs(tabs, ids, seenSideIdsRef.current));
  }, [sessionCatalog, sideTabs]);

  // One session, one chat: the main chat showing a side chat closes its tab.
  useEffect(() => {
    if (!selectedSessionId || !sideTabs.some((tab) => tab.sessionId === selectedSessionId)) return;
    setSideTabs((tabs) => tabs.filter((tab) => tab.sessionId !== selectedSessionId));
  }, [selectedSessionId, sideTabs]);

  // Another family's side tab is not listed: leave it for the latest other tab.
  useEffect(() => {
    if (!activeFileTabId?.startsWith("agent:") || activeSideTab) return;
    setActiveFileTabId(panelTabsRef.current.fileTabs.at(-1)?.id ?? panelTabsRef.current.terminalTabs.at(-1)?.id ?? null);
  }, [activeFileTabId, activeSideTab]);

  const openSideTab = useCallback((sessionId: string, parentId: string) => {
    setSideTabs((tabs) => addSideTab(tabs, { sessionId, parentId }));
    setActiveFileTabId(`agent:${sessionId}`);
    setRightPanelOpen(true);
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);

  // `/side`, the composer's Side chat button, "Ask in side chat" and the Agents panel.
  const handleSideSession = useCallback((session: SessionInfo, prompt: string | null) => {
    const parentId = session.relation?.kind === "side" ? session.relation.parentSessionId : null;
    if (!parentId) return;
    if (prompt) setSideChatPrompts((prompts) => ({ ...prompts, [session.id]: prompt }));
    // The sidebar reloads, so the family (and the Agents panel) lists it.
    setRefreshKey((key) => key + 1);
    // A fork that returns after the main chat moved on joins its parent's saved
    // tabs instead of opening beside the session now shown.
    if (parentId === familyRootId) openSideTab(session.id, parentId);
    else setSideTabs((tabs) => addSideTab(tabs, { sessionId: session.id, parentId }));
  }, [familyRootId, openSideTab]);

  const handleToggleSideTab = useCallback((sessionId: string) => {
    if (!familyRootId) return;
    const tabId = `agent:${sessionId}`;
    if (rightPanelOpen && activeFileTabId === tabId) handleCloseFileTab(tabId);
    else openSideTab(sessionId, familyRootId);
  }, [activeFileTabId, familyRootId, handleCloseFileTab, openSideTab, rightPanelOpen]);

  const handleNewSideChat = useCallback(async (): Promise<string | null> => {
    if (!familyRootId) return translate("sideChat.error.noSession");
    const result = await createSideChat(familyRootId, translate);
    if ("error" in result) return result.error;
    handleSideSession(result.session, null);
    return null;
  }, [familyRootId, handleSideSession, translate]);

  const handleDeleteSideChat = useCallback(async (sessionId: string): Promise<string | null> => {
    const failure = await deleteSideChat(sessionId);
    if (failure) return failure.error;
    if (sideTabs.some((tab) => tab.sessionId === sessionId)) handleCloseFileTab(`agent:${sessionId}`);
    setRefreshKey((key) => key + 1);
    // The main chat showing it goes back to the parent, as the Main agent row does.
    if (selectedSession?.id === sessionId && activeSessionFamily) handleSelectSession(activeSessionFamily.root);
    return null;
  }, [activeSessionFamily, handleCloseFileTab, handleSelectSession, selectedSession?.id, sideTabs]);

  const handleViewFullHistory = useCallback(() => {
    if (!selectedSession) return;
    // Absolute URL so Tauri's open_external_url (http/https only) can hand the
    // page to the system browser for inline viewing — not a save dialog.
    const exportUrl = new URL(
      `/api/sessions/${encodeURIComponent(selectedSession.id)}/export?inline=1`,
      window.location.origin,
    ).href;
    void import("@/lib/desktop-native").then(({ openExternal }) => {
      void openExternal(exportUrl).catch((error) => {
        console.error("Failed to open full history:", error);
      });
    });
  }, [selectedSession]);

  // Show chat area if a session is selected, or if we have a cwd to start a new session in
  const effectiveNewSessionCwd = newSessionCwd ?? (selectedSession === null && activeCwd ? activeCwd : null);
  const newSessionDraftKey = selectedSession === null && effectiveNewSessionCwd
    ? `new:${newSessionDraftId}:${effectiveNewSessionCwd}`
    : null;
  useLayoutEffect(() => {
    activeNewSessionDraftKeyRef.current = newSessionDraftKey;
  }, [newSessionDraftKey]);
  const showChat = selectedSession !== null || effectiveNewSessionCwd !== null;
  const fromTasks = selectedSession?.id === taskSessionId;
  const returnToChat = () => {
    setWorkspaceView(null);
    const url = selectedSession ? `?session=${encodeURIComponent(selectedSession.id)}`
      : effectiveNewSessionCwd ? `?cwd=${encodeURIComponent(effectiveNewSessionCwd)}` : window.location.pathname;
    router.replace(url, { scroll: false });
  };
  const projectTrustCwd = isChatWorkspaceActive
    ? null
    : selectedSession?.cwd ?? effectiveNewSessionCwd;
  // While restoring initial session from URL, don't show the placeholder
  const showPlaceholder = initialSessionRestored && !showChat;
  // No chat to wait for: the placeholder is the final first screen. (A restored
  // chat reports from ChatWindow once its history has loaded.)
  useReportDesktopReady(showPlaceholder, "placeholder");

  useDesktopWorkspaceTabs({
    desktopMode,
    initialSessionRestored,
    persistedWorkspace,
    sessionId: selectedSession?.id ?? null,
    cwd: isChatWorkspaceActive ? null : selectedSession?.cwd ?? newSessionCwd ?? activeCwd,
    showPlaceholder,
    fileTabs: persistedFileTabs,
    activeFileTabId: activeFileTabId?.startsWith("execution:") ? null : activeFileTabId,
    rightPanelOpen,
    setFileTabs,
    setActiveFileTabId,
    setRightPanelOpen,
  });

  const { workspaceAvailability, unavailableWorkspace, recheckWorkspace } = useWorkspaceAvailability(projectTrustCwd, setModelsRefreshKey);

  useEffect(() => {
    setProjectTrust(null);
    setProjectTrustDialogOpen(false);
    setProjectTrustError(null);
    if (!projectTrustCwd) return;
    // Wait for the folder check: a cwd that is gone is refused here as `cwd-denied`,
    // which is not a trust problem worth reporting.
    if (workspaceAvailability === null) return;
    if (workspaceAvailability !== "available" && workspaceAvailability !== "unknown") return;

    const controller = new AbortController();
    // The answer also lists the project's MCP servers (`mcpFile`, `mcpServers`), unused here: the
    // trust dialog fetches the listing again when it opens, since the file can change in between.
    fetch(`/api/project-trust?cwd=${encodeURIComponent(projectTrustCwd)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json() as ProjectTrustStatus & { error?: string };
        if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
        setProjectTrust(data);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error("Failed to load project trust:", error);
      });
    return () => controller.abort();
  }, [projectTrustCwd, workspaceAvailability]);

  const handleTrustProject = useCallback(async () => {
    if (!projectTrustCwd || projectTrustBusy) return;
    setProjectTrustBusy(true);
    setProjectTrustError(null);
    try {
      const response = await fetch("/api/project-trust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: projectTrustCwd }),
      });
      const data = await response.json() as ProjectTrustStatus & Partial<McpErrorResponse>;
      if (!response.ok || data.error) {
        // The dialog translates the reason; the English error is only its diagnostic.
        setProjectTrustError({ error: data.error ?? `HTTP ${response.status}`, ...(data.reason ? { reason: data.reason } : {}) });
        return;
      }
      setProjectTrust(data);
      setProjectTrustDialogOpen(false);
      setModelsRefreshKey((key) => key + 1);
      setSessionKey((key) => key + 1);
    } catch (error) {
      setProjectTrustError({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      setProjectTrustBusy(false);
    }
  }, [projectTrustBusy, projectTrustCwd]);

  // The restricted-mode banner and Settings › MCP's trust notice open the same dialog.
  const openProjectTrustDialog = useCallback(() => {
    setProjectTrustError(null);
    setProjectTrustDialogOpen(true);
  }, []);

  // Settings › MCP added a project server: `.pi/mcp.json` alone makes a folder require trust, and a
  // fresh folder was trusted in the same step. Every mounted section reloads in place on the new
  // status (projectTrustReloadKey); nothing was rebuilt, so the chat needs no new session key.
  const handleProjectTrustChanged = useCallback((cwd: string, status: ProjectTrustStatus) => {
    if (cwd === projectTrustCwd) setProjectTrust(status);
  }, [projectTrustCwd]);

  const activeFileTab = fileTabs.find((tab) => tab.id === activeFileTabId) ?? null;
  // A narrow panel collapses the tree only while something is being viewed;
  // with nothing open the tree is the panel's whole content. The preference
  // (fileTreeOpen) is untouched, so a wider panel brings the tree back.
  const fileTreeNarrow = panelBodyWidth > 0 && panelBodyWidth < FILE_TREE_AUTO_COLLAPSE_WIDTH;
  const [fileTreeNarrowSeen, setFileTreeNarrowSeen] = useState(fileTreeNarrow);
  if (fileTreeNarrowSeen !== fileTreeNarrow) {
    setFileTreeNarrowSeen(fileTreeNarrow);
    setFileTreeNarrowOverride(false);
  }
  const panelTerminalActive = panelTerminalTabs.some((tab) => tab.id === activeFileTabId);
  // The topbar's terminal switch brings back the terminal last shown in the panel.
  const lastPanelTerminalRef = useRef<string | null>(null);
  useEffect(() => {
    if (panelTerminalActive) lastPanelTerminalRef.current = activeFileTabId;
  }, [panelTerminalActive, activeFileTabId]);
  const panelHasViewer = Boolean(activeFileTabId && panelTabs.some((tab) => tab.id === activeFileTabId));
  const fileTreeAutoCollapsed = fileTreeNarrow && panelHasViewer && !fileTreeNarrowOverride;
  const fileTreeShown = fileTreeOpen && !fileTreeAutoCollapsed;
  const handleFileTreeToggle = () => {
    if (fileTreeShown) {
      setFileTreeOpen(false);
      setFileTreeNarrowOverride(false);
    } else {
      setFileTreeOpen(true);
      if (fileTreeAutoCollapsed) setFileTreeNarrowOverride(true);
    }
  };
  const activeCwdName = visibleProjectCwd ? getFileName(visibleProjectCwd) || visibleProjectCwd : null;
  const topBarTitle = tasksOpen
    ? translate("tasks.title")
    : scheduledOpen
    ? translate("scheduled.title")
    : artifactsOpen
      ? translate("artifacts.page.title")
    : selectedSession
      ? selectedSession.name || selectedSession.firstMessage || translate("appshell.untitledTask")
      : showChat
        ? translate(isChatWorkspaceActive ? "sidebar.newChatTitle" : "appshell.newTask")
        : PRODUCT_NAME;
  const showProjectCrumb = !pageOpen && !isChatWorkspaceActive && Boolean(activeCwdName);
  const topBarBranch = showProjectCrumb ? selectedSession?.branch : undefined;
  const topBarSubtitle = pageOpen
    ? ""
    : isChatWorkspaceActive
      ? translate("workspace.chatTitle")
      : activeCwdName ?? translate("appshell.subtitle");
  const windowTitle = isChatWorkspaceActive
    ? `${topBarTitle} - ${PRODUCT_NAME}`
    : activeCwdName
      ? `${activeCwdName} - ${PRODUCT_NAME}`
      : PRODUCT_NAME;

  useEffect(() => keepDocumentTitle(document, windowTitle), [windowTitle]);

  const sidebarHeaderControls = (
    <>
      {!desktopChrome.isMacOS && <span className="sidebar-brand"><span aria-hidden="true" />Pi Agent</span>}
      <button
        className="sidebar-chrome-button"
        onClick={handleSidebarToggle}
        title={translate("sidebar.hide")}
        aria-label={translate("sidebar.hide")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" />
        </svg>
      </button>
    </>
  );

  const sidebarContent = (
    <>
      <SessionSidebar
        selectedSessionId={selectedSession?.id ?? null}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        initialSessionId={initialSessionId}
        skipInitialProjectSelection={initialNavigation.requestedCwd !== null}
        onInitialRestoreDone={handleInitialRestoreDone}
        refreshKey={refreshKey}
        onSessionDeleted={handleSessionDeleted}
        selectedCwd={selectedSession?.cwd ?? newSessionCwd ?? null}
        onCwdChange={handleCwdChange}
        onProjectsChange={handleProjectsChange}
        headerControls={sidebarHeaderControls}
        onOpenTerminal={handleOpenTerminal}
        onBackgroundTaskDone={handleBackgroundTaskDone}
        onRunningSessionIdsChange={handleRunningSessionIdsChange}
        onSessionsChange={handleSessionsChange}
        recentCwd={selectedSession ? null : effectiveNewSessionCwd}
        onRecentWork={setRecentWork}
        onOpenTasks={handleOpenTasks}
        onWaitingTasksChange={setWaitingTasksKey}
        tasksOpen={tasksOpen}
        onOpenScheduled={handleOpenScheduled}
        scheduledOpen={scheduledOpen}
        onOpenArtifacts={handleOpenArtifacts}
        artifactsOpen={artifactsOpen}
        onChatWorkspaceCwdChange={setChatWorkspaceCwd}
      />
      <button
        type="button"
        className="sidebar-header-row sidebar-settings"
        onClick={openSettingsAtLastSection}
        title={translate("common.settings")}
        aria-label={translate("common.settings")}
        aria-haspopup="dialog"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
        {translate("common.settings")}
      </button>
    </>
  );

  const renderProjectTrustWarning = (mobileBanner: boolean) => {
    if (isChatWorkspaceActive || !showChat || !projectTrust?.requiresTrust || projectTrust.trusted) return null;
    return (
      <button
        type="button"
        onClick={openProjectTrustDialog}
        title={translate("trust.resourcesNotLoaded")}
        aria-label={translate("trust.resourcesNotLoaded")}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: mobileBanner ? "flex-start" : "center",
          gap: 6,
          width: mobileBanner ? "100%" : undefined,
          minHeight: mobileBanner ? 32 : undefined,
          height: mobileBanner ? undefined : "100%",
          padding: mobileBanner ? "6px 12px" : "0 12px",
          background: mobileBanner ? "color-mix(in srgb, var(--warning) 8%, var(--bg-panel))" : "none",
          border: "none",
          borderRight: mobileBanner ? "none" : "1px solid var(--border)",
          borderBottom: mobileBanner ? "1px solid var(--border)" : "none",
          color: "var(--warning)",
          cursor: "pointer",
          flexShrink: 0,
          fontSize: "var(--fs-micro)",
          lineHeight: 1.35,
          textAlign: "left",
        }}
        data-mobile-trust-banner={mobileBanner ? "true" : undefined}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          style={{ flexShrink: 0 }}
        >
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          <path d="M12 8v4" />
          <path d="M12 16h.01" />
        </svg>
        <span>{translate("trust.resourcesNotLoaded")}</span>
      </button>
    );
  };


  // The workspace can still show a terminal or artifact while a page is open,
  // and the overlay always needs its own visible way back to the page.
  const showFilePanelToggle = (!isChatWorkspaceActive || Boolean(chatFolderCwd)) && (isMobile || !pageOpen || rightPanelOpen);

  // One switch for the terminals wherever they sit: the dock below the chat, or
  // the right panel's terminal tab. Shown with a terminal to show or a project
  // to open one in; the mobile topbar has no room and keeps the panel's "+".
  const terminalsShown = terminalsAtBottom ? terminalDockVisible : rightPanelOpen && panelTerminalActive;
  const showTerminalToggle = !isMobile && !isChatWorkspaceActive
    && (terminalTabs.length > 0 || (!pageOpen && Boolean(visibleProjectCwd)));
  const terminalToggleLabel = translate(
    terminalsShown ? "terminal.hideDock" : terminalTabs.length ? "terminal.showDock" : "terminal.newTerminal",
  );
  const handleTerminalToggle = () => {
    if (terminalsAtBottom) return handleTerminalDockToggle();
    if (terminalsShown) {
      setRightPanelOpen(false);
      setRightPanelExpanded(false);
      chatInputRef.current?.focus();
      return;
    }
    const target = panelTerminalTabs.find((tab) => tab.id === lastPanelTerminalRef.current) ?? panelTerminalTabs.at(-1);
    if (!target) {
      if (visibleProjectCwd) handleOpenTerminal(visibleProjectCwd);
      return;
    }
    setActiveFileTabId(target.id);
    setRightPanelOpen(true);
    setTerminalFocusRequest((request) => request + 1);
  };

  const renderMainFileToggle = () => {
    return (
      <button
        type="button"
        className="main-file-toggle"
        onClick={handleRightPanelToggle}
        aria-controls="file-panel"
        aria-expanded={rightPanelOpen}
        title={rightPanelOpen ? translate("workspace.hidePanelHint") : translate("workspace.showPanel")}
        aria-label={rightPanelOpen ? translate("workspace.hidePanel") : translate("workspace.showPanel")}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="15" y1="3" x2="15" y2="21" />
        </svg>
      </button>
    );
  };

  return (
    <>
    <style>{`
      @keyframes session-info-pop {
        from {
          opacity: 0;
          transform: translateY(-4px) scale(0.99);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }
      .session-info-popover {
        position: relative;
        overflow: hidden;
        transform-origin: top right;
        animation: session-info-pop 160ms var(--ease-native) both;
        will-change: transform, opacity;
      }
      .session-info-popover::after {
        display: none;
      }
      @media (prefers-reduced-motion: reduce) {
        .session-info-popover,
        .session-info-popover::after {
          animation: none;
        }
      }
      .mobile-session-stats {
        container-type: inline-size;
      }
      @container (max-width: 158px) {
        .mobile-session-stat-io {
          display: none !important;
        }
      }
      @container (max-width: 88px) {
        .mobile-session-stat-cost {
          display: none !important;
        }
      }
      @media (max-width: 640px) {
        .sidebar-overlay-backdrop.sidebar-mobile-pending {
          opacity: 0 !important;
          pointer-events: none !important;
        }
        .sidebar-container.sidebar-mobile-pending.sidebar-open {
          transform: translateX(calc(-100% - env(safe-area-inset-left)));
          box-shadow: none;
        }
      }
    `}</style>
    <div
      className="app-shell"
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "var(--app-viewport-height, 100dvh)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        overflow: "hidden",
        background: "var(--bg)",
      } as React.CSSProperties}
    >
      {connectionState === "offline" && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            flexShrink: 0,
            padding: "7px 12px",
            background: "color-mix(in srgb, var(--danger) 14%, var(--bg-panel))",
            borderBottom: "var(--hairline) solid color-mix(in srgb, var(--danger) 35%, var(--border))",
            color: "var(--text)",
            fontSize: "var(--fs-caption)",
            zIndex: 300,
          }}
        >
          <span>{translate("connection.offline")}</span>
          <button
            type="button"
            onClick={retryConnection}
            style={{
              height: 24,
              padding: "0 10px",
              border: "var(--hairline) solid var(--border)",
              borderRadius: "var(--radius-sm)",
              background: "var(--bg)",
              color: "var(--accent)",
              cursor: "pointer",
              fontSize: "var(--fs-micro)",
              fontWeight: "var(--fw-semibold)",
            }}
          >
            {translate("connection.retry")}
          </button>
        </div>
      )}
      <div data-modal-background="" style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
      {/* Mobile overlay backdrop */}
      <div
        className={`sidebar-overlay-backdrop${mobileSidebarReady ? "" : " sidebar-mobile-pending"}`}
        onClick={() => setSidebarOpen(false)}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 199,
          background: "rgba(0,0,0,0.4)",
          opacity: sidebarOpen ? 1 : 0,
          pointerEvents: sidebarOpen ? "auto" : "none",
          transition: "opacity 0.25s var(--ease-native)",
        }}
      />

      {/* Left sidebar */}
      <div
        ref={sidebarResizer.panelRef}
        id="session-sidebar"
        className={`app-sidebar sidebar-container${sidebarOpen ? " sidebar-open" : " sidebar-closed"}${mobileSidebarReady ? "" : " sidebar-mobile-pending"}${sidebarResizer.isResizing ? " sidebar-resizing" : ""}`}
        // A closed sidebar is only slid off-canvas (phone) or squeezed to 0px
        // (desktop): without inert its rows stay in the Tab order and are read
        // out by screen readers. A phone also hides it while mobile-pending.
        inert={rightPanelFullWidth || !sidebarOpen || (isMobile && !mobileSidebarReady)}
        style={{
          "--sidebar-width": `${sidebarResizer.width}px`,
          background: "var(--bg-panel)",
          borderRight: "var(--hairline) solid var(--border)",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          zIndex: 200,
        } as React.CSSProperties}
      >
        {sidebarContent}
      </div>
      {sidebarOpen && (
        <div
          {...sidebarResizer.separatorProps}
          inert={rightPanelFullWidth}
          aria-controls="session-sidebar"
          className={`panel-resize-handle sidebar-resize-handle${sidebarResizer.isResizing ? " is-resizing" : ""}`}
          data-resize-handle="sidebar"
          title={`${translate("layout.resizeSidebar")}: ${translate("layout.resizeHint")}`}
        />
      )}

      {/* Main column: everything right of the sidebar. The topbar starts at the
          center column so the sidebar runs the full window height. */}
      <div className="app-main-column" style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, overflow: "hidden" }}>
        {/* Top bar with sidebar toggle */}
        <div
          ref={topBarRef}
          className={`app-topbar${macLightsOverTopbar ? " app-topbar--mac-inset" : ""}${!rightPanelOpen ? " app-topbar--panel-closed" : ""}`}
          {...desktopChrome.dragRegionProps}
          {...windowDrag}
          style={{ display: "flex", alignItems: "center", flexShrink: 0, height: "calc(36px + env(safe-area-inset-top))", paddingTop: "env(safe-area-inset-top)", background: "var(--bg-panel)" }}
        >
          {/* Sidebar reopen — while the sidebar (and its own toggle) is hidden.
              A wide-panel split keeps this reachable; the full-width panel covers
              the window, so there the sidebar stays closed until it is restored. */}
          {!sidebarOpen && !rightPanelFullWidth && (
            <button
              className="native-icon-button"
              onClick={handleSidebarToggle}
              title={translate("sidebar.show")}
              aria-label={translate("sidebar.show")}
              // Size, hover colour and background come from .native-icon-button, which
              // declares them with !important — inline overrides here would be dead.
              style={{ order: -2, flexShrink: 0 }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" />
              </svg>
            </button>
          )}
          <div className="app-topbar-title" title={topBarTitle} data-project={showProjectCrumb || undefined}>
            {topBarSubtitle && <small title={topBarSubtitle}>
              {showProjectCrumb && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>}
              <bdi>{topBarSubtitle}</bdi>
              {showProjectCrumb && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>}
            </small>}
            <span dir="auto">{topBarTitle}</span>
          </div>
          {pageOpen && (
            <div className="app-topbar-actions">
              <button type="button" className="native-toolbar-button workspace-return" onClick={returnToChat}>
                <span aria-hidden="true">‹</span>{translate("execution.return")}
              </button>
            </div>
          )}
          {showChat && !pageOpen && (
            <div className="app-topbar-actions" style={{ display: "flex", alignItems: "stretch", height: "100%" }}>
              {fromTasks && (
                <button type="button" className="native-toolbar-button workspace-return" onClick={() => handleOpenTasks(tasksFocus.waiting)}
                  title={translate("tasks.back")} aria-label={translate("tasks.back")}>
                  <span aria-hidden="true">‹</span>{!isMobile && translate("tasks.back")}
                </button>
              )}
              {topBarBranch && (
                <span className="workbench-branch" title={`${translate("session.gitBranch")}: ${topBarBranch}`}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                    <circle cx="6" cy="5" r="2.5" /><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="6" r="2.5" />
                    <path d="M6 7.5v9m12-8c0 6-12 1-12 8" />
                  </svg>
                  <bdi>{topBarBranch}</bdi>
                </span>
              )}
              {selectedSession && !isChatWorkspaceActive && (
                <button type="button" className="native-toolbar-button workbench-overview-toggle"
                  aria-label={translate("execution.title")} title={translate("execution.title")}
                  aria-controls="file-panel" aria-pressed={rightPanelOpen && overviewActive}
                  onClick={rightPanelOpen && overviewActive ? handleRightPanelClose : openExecution}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m3 6 2 2 4-5M3 16l2 2 4-5M13 6h8m-8 10h8" />
                  </svg>
                </button>
              )}
              {/* Branches opens from the More menu; this instance only hosts its dropdown. */}
              {!isChatWorkspaceActive && sessionHasBranches && (
                <BranchNavigator
                  tree={branchTree}
                  activeLeafId={branchActiveLeafId}
                  onLeafChange={handleBranchLeafChange}
                  locked={branchSwitchLocked}
                  inline
                  compact
                  containerRef={topBarRef}
                  open={activeTopPanel === "branches"}
                  onToggle={() => toggleTopPanel("branches")}
                  hasSession
                  hideInlineButton
                />
              )}
              {(() => {
                // Persisted stats win so compressed sessions can still name
                // themselves; the file message count covers sessions whose
                // stats were never computed. Transient (not-yet-flushed)
                // sessions must never trigger JSONL-dependent naming.
                const hasMessages = Boolean(
                  selectedSession
                  && ((sessionStats?.userMessages ?? 0) > 0 || selectedSession.messageCount > 0),
                );
                const nameDisabled = !selectedSession || selectedSession.transient || !hasMessages || autoNameStatus.kind === "naming";
                const isSuccess = autoNameStatus.kind === "success";
                const isError = autoNameStatus.kind === "error";
                const nameLabel = autoNameStatus.kind === "naming"
                  ? translate("title.generating")
                  : isSuccess
                    ? translate("title.updated")
                    : isError
                      ? translate("title.failed")
                      : translate("title.generate");
                const nameDescription = !hasMessages
                  ? translate("appshell.afterFirstMessage")
                  : isError
                    ? autoNameStatus.message
                    : translate("title.generateSession");

                const statsSummary = (() => {
                  const fmt = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n);
                  const t = sessionStats?.tokens;
                  const c = sessionStats?.cost ?? 0;
                  const parts: string[] = [];
                  if (t && t.input > 0) parts.push(`↑${fmt(t.input)}`);
                  if (t && t.output > 0) parts.push(`↓${fmt(t.output)}`);
                  if (c > 0) parts.push(c >= 0.01 ? `$${c.toFixed(2)}` : "<$0.01");
                  if (contextUsage?.contextWindow && contextUsage.percent !== null) {
                    parts.push(`${contextUsage.percent.toFixed(1)}% ctx`);
                  }
                  return parts.length > 0 ? parts.join(" · ") : translate("appshell.statsHint");
                })();

                // Desktop shell: the same five actions as a native popup. A
                // native item holds one line, so the DOM menu's caption is
                // appended to the label where it carries live state.
                const historyDisabled = !selectedSession || selectedSession.transient;
                const showBranches = !isChatWorkspaceActive;

                const openNativeMore = (anchor: Element) => {
                  void showNativeMenu([
                    ...(showBranches ? [{
                      label: translate("i18n.branches"),
                      disabled: !sessionHasBranches,
                      checked: activeTopPanel === "branches" ? true : undefined,
                      onSelect: () => toggleTopPanel("branches"),
                    }] : []),
                    { label: translate("history.full"), disabled: historyDisabled, onSelect: handleViewFullHistory },
                    ...(selectedSession && !isChatWorkspaceActive ? [{ label: translate("execution.title"), onSelect: openExecution }] : []),
                    { kind: "separator" as const },
                    { label: nameLabel, disabled: nameDisabled, onSelect: () => void handleAutoName() },
                    {
                      label: `${translate("system.prompt")}${systemPrompt === null ? "" : systemPrompt ? "" : ` (${translate("appshell.toolsDisabled")})`}`,
                      checked: activeTopPanel === "system" ? true : undefined,
                      onSelect: () => handleSystemInfoToggle("system"),
                    },
                    {
                      label: translate("agentSwitcher.title"),
                      checked: activeTopPanel === "agents" ? true : undefined,
                      onSelect: () => toggleTopPanel("agents"),
                    },
                    {
                      label: translate("tools.label"),
                      checked: activeTopPanel === "tools" ? true : undefined,
                      onSelect: () => handleSystemInfoToggle("tools"),
                    },
                    { kind: "separator" },
                    {
                      label: `${translate("appshell.sessionStats")} — ${statsSummary}`,
                      disabled: !sessionStats && !contextUsage,
                      checked: activeTopPanel === "session" ? true : undefined,
                      onSelect: () => toggleTopPanel("session"),
                    },
                  ], menuPointBelow(anchor, "right")).then((shown) => { if (!shown) setTopMoreOpen(true); });
                };

                return (
                  <div className="app-topbar-more" ref={topMoreRef}>
                    <button
                      className="native-toolbar-button app-topbar-more-trigger"
                      type="button"
                      onClick={(event) => {
                        setActiveTopPanel(null);
                        if (canUseNativeMenu()) {
                          openNativeMore(event.currentTarget);
                          return;
                        }
                        setTopMoreOpen((open) => !open);
                      }}
                      title={translate("appshell.moreActions")}
                      aria-label={translate("appshell.moreActions")}
                      aria-expanded={topMoreOpen}
                      aria-haspopup="menu"
                      style={{
                        display: "flex", alignItems: "center", gap: 5,
                        height: "100%", padding: "0 12px",
                        background: topMoreOpen ? "var(--bg-selected)" : "none",
                        border: "none",
                        borderTop: topMoreOpen ? "2px solid var(--accent)" : "2px solid transparent",
                        color: topMoreOpen ? "var(--text)" : "var(--text-muted)",
                        cursor: "pointer",
                        fontSize: "var(--fs-micro)", whiteSpace: "nowrap",
                        transition: "color var(--dur-fast) var(--ease-native), background var(--dur-fast) var(--ease-native)",
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <circle cx="5" cy="12" r="1.65" />
                        <circle cx="12" cy="12" r="1.65" />
                        <circle cx="19" cy="12" r="1.65" />
                      </svg>
                    </button>
                    {topMoreOpen && topMorePos && createPortal(
                      <div
                        ref={topMoreMenuRef}
                        className="native-popover app-menu app-topbar-more-menu"
                        role="menu"
                        aria-label={translate("appshell.moreActions")}
                        style={{
                          position: "fixed", zIndex: 700,
                          ...(placedTopMorePos
                            ? { top: placedTopMorePos.top, left: placedTopMorePos.left }
                            : { top: topMorePos.top, right: topMorePos.right }),
                        }}
                      >
                        {selectedSession && !isChatWorkspaceActive && (
                          <button className="app-topbar-more-item" type="button" role="menuitem" onClick={openExecution}>
                            <span className="app-topbar-more-icon">
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                                <path d="M2 12h4l4-9 4 18 4-9h4" />
                              </svg>
                            </span>
                            <span className="app-topbar-more-copy">
                              <span>{translate("execution.title")}</span>
                              <small>{translate("execution.hint")}</small>
                            </span>
                          </button>
                        )}
                        {showBranches && (
                          <button
                            className="app-topbar-more-item"
                            type="button"
                            role="menuitem"
                            disabled={!sessionHasBranches}
                            onClick={() => toggleTopPanel("branches")}
                          >
                            <span
                              className="app-topbar-more-icon"
                              style={{ color: activeTopPanel === "branches" ? "var(--accent)" : "var(--text-muted)" }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <line x1="6" y1="3" x2="6" y2="15" />
                                <circle cx="18" cy="6" r="3" />
                                <circle cx="6" cy="18" r="3" />
                                <path d="M18 9a9 9 0 0 1-9 9" />
                              </svg>
                            </span>
                            <span className="app-topbar-more-copy">
                              <span>{translate("i18n.branches")}</span>
                              <small>{sessionHasBranches ? translate("appshell.branchesHint") : translate("i18n.noBranches")}</small>
                            </span>
                          </button>
                        )}
                        <button
                          className="app-topbar-more-item"
                          type="button"
                          role="menuitem"
                          disabled={historyDisabled}
                          onClick={() => {
                            setTopMoreOpen(false);
                            handleViewFullHistory();
                          }}
                        >
                          <span className="app-topbar-more-icon" style={{ color: historyDisabled ? "var(--text-dim)" : "var(--text-muted)" }}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                              <path d="M3 3v5h5" />
                              <path d="M12 7v5l3 2" />
                            </svg>
                          </span>
                          <span className="app-topbar-more-copy">
                            <span>{translate("history.full")}</span>
                            <small>{historyDisabled ? translate("history.unsaved") : translate("appshell.historyHint")}</small>
                          </span>
                        </button>
                        <div className="app-topbar-more-separator" role="separator" />
                        <button
                          className="app-topbar-more-item app-topbar-more-title"
                          type="button"
                          role="menuitem"
                          disabled={nameDisabled}
                          onClick={() => {
                            setTopMoreOpen(false);
                            void handleAutoName();
                          }}
                        >
                          <span
                            className="app-topbar-more-icon"
                            style={{
                              color: isError
                                ? "var(--danger)"
                                : isSuccess
                                  ? "var(--accent)"
                                  : nameDisabled
                                    ? "var(--text-dim)"
                                    : "var(--text-muted)",
                            }}
                          >
                            {autoNameStatus.kind === "naming" ? (
                              <svg className="animate-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" opacity="0.25" />
                                <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                              </svg>
                            ) : isSuccess ? (
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                            ) : (
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="m15 4 5 5L7 22l-5-5Z" />
                                <path d="m14 5 5 5" />
                                <path d="M6 4V2M5 3H3M19 19v3M17.5 20.5h3" />
                              </svg>
                            )}
                          </span>
                          <span className="app-topbar-more-copy">
                            <span>{nameLabel}</span>
                            <small>{nameDescription}</small>
                          </span>
                        </button>
                        <button
                          className="app-topbar-more-item"
                          type="button"
                          role="menuitem"
                          onClick={() => handleSystemInfoToggle("system")}
                        >
                          <span
                            className="app-topbar-more-icon"
                            style={{ color: systemPrompt !== null ? "var(--accent)" : "var(--text-muted)" }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                              <polyline points="14 2 14 8 20 8" />
                              <line x1="8" y1="13" x2="16" y2="13" />
                              <line x1="8" y1="17" x2="13" y2="17" />
                            </svg>
                          </span>
                          <span className="app-topbar-more-copy">
                            <span>{translate("system.prompt")}</span>
                            <small>{systemPrompt === null ? translate("appshell.systemLoads") : systemPrompt ? translate("appshell.viewInstructions") : translate("appshell.toolsDisabled")}</small>
                          </span>
                        </button>
                        <button
                          className="app-topbar-more-item"
                          type="button"
                          role="menuitem"
                          onClick={() => toggleTopPanel("agents")}
                        >
                          <span
                            className="app-topbar-more-icon"
                            style={{ color: activeTopPanel === "agents" ? "var(--accent)" : "var(--text-muted)" }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <rect x="5" y="7" width="14" height="11" rx="2" />
                              <path d="M9 11h.01M15 11h.01M9 15h6M12 7V4M10 4h4" />
                            </svg>
                          </span>
                          <span className="app-topbar-more-copy">
                            <span>{translate("agentSwitcher.title")}</span>
                            <small>{translate("agentSwitcher.subagent")}</small>
                          </span>
                        </button>
                        <button
                          className="app-topbar-more-item"
                          type="button"
                          role="menuitem"
                          onClick={() => handleSystemInfoToggle("tools")}
                        >
                          <span
                            className="app-topbar-more-icon"
                            style={{ color: activeTopPanel === "tools" ? "var(--accent)" : "var(--text-muted)" }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z" />
                            </svg>
                          </span>
                          <span className="app-topbar-more-copy">
                            <span>{translate("tools.label")}</span>
                            <small>{translate("tools.title")}</small>
                          </span>
                        </button>
                        {(() => {
                          const summary = statsSummary;
                          return (
                            <button
                              className="app-topbar-more-item"
                              type="button"
                              role="menuitem"
                              disabled={!sessionStats && !contextUsage}
                              onClick={() => toggleTopPanel("session")}
                            >
                              <span
                                className="app-topbar-more-icon"
                                style={{ color: activeTopPanel === "session" ? "var(--accent)" : "var(--text-muted)" }}
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <line x1="18" y1="20" x2="18" y2="10" />
                                  <line x1="12" y1="20" x2="12" y2="4" />
                                  <line x1="6" y1="20" x2="6" y2="14" />
                                </svg>
                              </span>
                              <span className="app-topbar-more-copy">
                                <span>{translate("appshell.sessionStats")}</span>
                                <small>{summary}</small>
                              </span>
                            </button>
                          );
                        })()}
                      </div>,
                      document.body,
                    )}
                  </div>
                );
              })()}
            </div>
          )}
          {!isMobile && renderProjectTrustWarning(false)}
          {showTerminalToggle && (
            <button
              type="button"
              className="main-file-toggle terminal-toggle"
              onClick={handleTerminalToggle}
              aria-controls={terminalsAtBottom ? "terminal-dock" : "file-panel"}
              aria-expanded={terminalsShown}
              title={terminalToggleLabel}
              aria-label={terminalToggleLabel}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" />
              </svg>
            </button>
          )}
          {!isMobile && showFilePanelToggle && renderMainFileToggle()}
          {/* Top panel dropdown — shared, only one active at a time */}
          {activeTopPanel && topPanelPos && (
            // Inside the topbar's drag region, but its text is there to be
            // copied: data-no-drag stops useWindowDrag (Windows/Linux), "false"
            // stops Tauri's own listener (macOS).
            <div className="app-topbar-panel" data-no-drag data-tauri-drag-region="false" style={{
              position: "fixed",
              top: topPanelPos.top,
              left: topPanelPos.left,
              width: topPanelPos.width,
              maxHeight: `calc(100dvh - ${topPanelPos.top}px)`,
              overflowY: "auto",
              zIndex: 500,
            }}>
              {activeTopPanel === "agents" && activeSessionFamily && selectedSession && (
                <AgentSessionPanel
                  rootSession={activeSessionFamily.root}
                  subagents={activeSessionFamily.subagents}
                  selectedSessionId={selectedSession.id}
                  runningSessionIds={runningSessionIds}
                  onSelectSession={handleSelectSession}
                  openSideTabIds={new Set(rightPanelOpen ? visibleSideTabs.map((tab) => tab.sessionId) : [])}
                  onToggleSideTab={handleToggleSideTab}
                  onNewSideChat={isChatWorkspaceActive ? undefined : handleNewSideChat}
                  onDeleteSideChat={handleDeleteSideChat}
                />
              )}
              {activeTopPanel === "system" && (
                <SystemPromptPanel
                  loading={systemInfoLoading}
                  prompt={systemPrompt}
                  translate={translate}
                />
              )}
              {activeTopPanel === "tools" && (
                <ToolDefinitionsPanel
                  loading={systemInfoLoading}
                  tools={systemTools}
                  translate={translate}
                />
              )}
              {activeTopPanel === "session" && (
                <div className="session-info-popover" style={{
                  background: "var(--bg-panel)",
                  borderBottom: "var(--hairline) solid var(--border)",
                  boxShadow: "var(--shadow-popover)",
                  padding: "12px 16px",
                }}>
                  {sessionStats ? (() => {
                    const formatDuration = (ms: number) => {
                      if (ms <= 0) return "0s";
                      const totalSec = Math.floor(ms / 1000);
                      const h = Math.floor(totalSec / 3600);
                      const m = Math.floor((totalSec % 3600) / 60);
                      const s = totalSec % 60;
                      if (h > 0) return `${h}h ${m}m`;
                      if (m > 0) return `${m}m ${s}s`;
                      return `${s}s`;
                    };
                    const totalActiveMs = sessionStats.totalActiveMs ?? 0;
                    const ws = isChatWorkspaceActive ? null : selectedSession;
                    const sessionRows = [
                       ...(sessionStats.sessionName ? [{ label: translate("session.name"), value: sessionStats.sessionName, copyField: null }] : []),
                       { label: translate("session.file"), value: sessionStats.sessionFile ?? translate("session.inMemory"), copyField: "file" as const },
                       { label: translate("session.id"), value: sessionStats.sessionId, copyField: "id" as const },
                       ...(totalActiveMs > 0 ? [{ label: translate("session.totalActive"), value: formatDuration(totalActiveMs), copyField: null }] : []),
                    ];
                    const projectRows = [
                      ...(ws ? [{ label: translate("session.projectDir"), value: ws.projectRoot ?? ws.cwd, copyField: "projectDir" as const }] : []),
                      ...(ws?.branch ? [{ label: translate("session.gitBranch"), value: ws.branch, copyField: "gitBranch" as const }] : []),
                      ...(ws?.isWorktree ? [{ label: translate("session.gitWorktree"), value: ws.cwd, copyField: "gitWorktree" as const }] : []),
                    ];
                    const messageRows = [
                       [translate("session.user"), sessionStats.userMessages.toLocaleString(locale)],
                       [translate("session.assistant"), sessionStats.assistantMessages.toLocaleString(locale)],
                       [translate("session.toolCalls"), sessionStats.toolCalls.toLocaleString(locale)],
                       [translate("session.toolResults"), sessionStats.toolResults.toLocaleString(locale)],
                       [translate("session.total"), sessionStats.totalMessages.toLocaleString(locale)],
                    ];
                    const tokenRows = [
                       [translate("session.input"), sessionStats.tokens.input.toLocaleString(locale)],
                       [translate("session.output"), sessionStats.tokens.output.toLocaleString(locale)],
                       ...(sessionStats.tokens.cacheRead > 0 ? [[translate("session.cacheRead"), sessionStats.tokens.cacheRead.toLocaleString(locale)]] : []),
                       ...(sessionStats.tokens.cacheWrite > 0 ? [[translate("session.cacheWrite"), sessionStats.tokens.cacheWrite.toLocaleString(locale)]] : []),
                       [translate("session.total"), sessionStats.tokens.total.toLocaleString(locale)],
                    ];
                    const ctx = contextUsage ?? sessionStats.contextUsage;
                    const formatCompact = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n);
                    const extraTokenRows = [
                       ...(sessionStats.cost > 0 ? [[translate("session.cost"), `$${sessionStats.cost.toFixed(4)}`]] : []),
                       ...(ctx?.contextWindow ? [[translate("session.context"), `${ctx.percent !== null ? `${ctx.percent.toFixed(1)}%` : "?"} / ${formatCompact(ctx.contextWindow)}`]] : []),
                       // Cache hit rate = cache reads / (input + cache writes + cache reads) — the denominator covers all input-class tokens.
                       ...(sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite > 0 && sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite + sessionStats.tokens.input > 0
                         ? [[translate("session.cacheHitRate"), `${(sessionStats.tokens.cacheRead / (sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite + sessionStats.tokens.input) * 100).toFixed(1)}%`]]
                         : []),
                    ];
                    const section = (
                      title: string,
                      sectionRows: string[][],
                      valueAlign: "left" | "right" = "left",
                      compact = false,
                    ) => (
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: "var(--fs-micro)", fontWeight: "var(--fw-bold)", color: "var(--text)", marginBottom: 6 }}>{title}</div>
                          <div style={{
                            display: "grid",
                            gridTemplateColumns: compact ? "max-content max-content" : "auto minmax(0, 1fr)",
                            columnGap: compact ? 14 : 12,
                            rowGap: 4,
                            justifyContent: compact ? "start" : undefined,
                          }}>
                            {sectionRows.map(([label, value]) => (
                              <div key={`${title}:${label}`} style={{ display: "contents" }}>
                                <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{label}</div>
                                <div style={{
                                  color: "var(--text-muted)",
                                  minWidth: 0,
                                  overflowWrap: compact ? "normal" : "anywhere",
                                  textAlign: valueAlign,
                                  whiteSpace: valueAlign === "right" ? "nowrap" : "normal",
                                }}>{value}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    const copyTitleKey: Record<SessionCopyField, string> = {
                      file: "session.copyFile",
                      id: "session.copyId",
                      projectDir: "session.copyProjectDir",
                      gitBranch: "session.copyGitBranch",
                      gitWorktree: "session.copyGitWorktree",
                    };
                    const copyButton = (field: SessionCopyField, value: string) => {
                      const copied = copiedSessionField === field;
                      return (
                        <button
                          type="button"
                          title={copied ? translate("session.copied") : translate(copyTitleKey[field])}
                          onClick={() => handleCopySessionField(field, value)}
                          style={{
                            alignSelf: "start",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 22,
                            height: 22,
                            marginTop: -2,
                            color: copied ? "var(--accent)" : "var(--text-dim)",
                            flex: "0 0 auto",
                          }}
                          className="session-field-copy"
                        >
                          {copied ? (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          ) : (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                          )}
                        </button>
                      );
                    };
                    const costBreakdownRows = shouldShowUsageBreakdown(sessionStats.costBreakdown, sessionStats.selectedModelKey)
                      ? (sessionStats.costBreakdown ?? []).map((entry) => [
                          entry.key === UNATTRIBUTED_USAGE_KEY ? translate("session.unattributedUsage") : entry.key,
                          `$${entry.cost.toFixed(4)} · ${formatCompact(entry.tokens)}`,
                        ])
                      : [];
                    const cacheWarmingInfo = panelCacheWarming ?? sessionStats.cacheWarming;
                    const cacheWarmingSectionRows = cacheWarmingInfo ? cacheWarmingRows(cacheWarmingInfo, translate) : [];
                    const sessionInfoSection = (
                      <div style={{ minWidth: 0 }}>
                         <div style={{ fontSize: "var(--fs-micro)", fontWeight: "var(--fw-bold)", color: "var(--text)", marginBottom: 6 }}>{translate("session.infoSection")}</div>
                        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", columnGap: 12, rowGap: 8, alignItems: "start" }}>
                          {sessionRows.map((row) => (
                            <div key={`session-info:${row.label}`} style={{ display: "contents" }}>
                              <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{row.label}</div>
                              <div style={{
                                color: "var(--text-muted)",
                                minWidth: 0,
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                whiteSpace: "normal",
                              }}>{row.value}</div>
                              <div>{row.copyField ? copyButton(row.copyField, row.value) : null}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                    const projectInfoSection = projectRows.length > 0 ? (
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "var(--fs-micro)", fontWeight: "var(--fw-bold)", color: "var(--text)", marginBottom: 6 }}>{translate("session.projectSection")}</div>
                        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", columnGap: 12, rowGap: 8, alignItems: "start" }}>
                          {projectRows.map((row) => (
                            <div key={`project-info:${row.label}`} style={{ display: "contents" }}>
                              <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{row.label}</div>
                              <div style={{
                                color: "var(--text-muted)",
                                minWidth: 0,
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                whiteSpace: "normal",
                              }}>{row.value}</div>
                              <div>{row.copyField ? copyButton(row.copyField, row.value) : null}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null;

                    return (
                      <div style={{
                        display: "grid",
                        // The clamped popover can be narrower than the three
                        // columns' combined min width (~770px); stack instead
                        // of overflowing under the file panel.
                        gridTemplateColumns: isMobile || topPanelPos.width < 780
                          ? "1fr"
                          : "minmax(360px, 1.7fr) minmax(140px, 0.55fr) minmax(190px, 0.75fr)",
                        gap: isMobile ? 16 : 24,
                        fontSize: "var(--fs-caption)",
                        lineHeight: 1.5,
                        fontFamily: "var(--font-mono)",
                      }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: isMobile ? 16 : 20 }}>
                          {sessionInfoSection}
                          {projectInfoSection}
                          {costBreakdownRows.length > 0 && section(translate("session.costByModel"), costBreakdownRows)}
                          {cacheWarmingSectionRows.length > 0 && section(translate("session.cacheWarming"), cacheWarmingSectionRows)}
                        </div>
                         {section(translate("session.messages"), messageRows)}
                         {section(translate("session.tokens"), [...tokenRows, ...extraTokenRows], "right", true)}
                      </div>
                    );
                  })() : (
                    <div style={{ fontSize: "var(--fs-caption)", color: "var(--text-muted)", fontStyle: "italic" }}>
                       {translate("session.load")}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Windows/Linux controls stay in the chat topbar while the floating
              panel is a separate card; the topbar still owns the visible edge. */}
          {(!rightPanelOpen || isMobile) && <WindowControls />}
        </div>
        <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
      {/* Center: chat */}
      <div ref={centerColumnRef} inert={rightPanelFullWidth} style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0, position: "relative" }}>
        {/* The chat and the pages covering it; the terminal dock below stays clear of both. */}
        <main className="center-content">
        {isMobile && renderProjectTrustWarning(true)}

        {/* Chat content */}
        <div inert={pageOpen} aria-hidden={pageOpen || undefined} style={{ flex: 1, overflow: "hidden", position: "relative" }}>
          {showChat ? (
            <ChatWindow
              key={sessionKey}
              session={selectedSession}
              onBackToTasks={fromTasks ? undefined : () => handleOpenTasks(true)}
              workspacePageOpen={pageOpen}
              executionTarget={rightPanelOpen && activeFileTabId === EXECUTION_TAB && executionSlot && !isChatWorkspaceActive ? {
                slot: executionSlot, members: sessionCatalog, runningIds: runningSessionIds,
                onSelect: (child) => { handleSelectSession(child); handleRightPanelClose(); },
                onReturn: handleRightPanelClose,
              } : undefined}
              reviewTarget={selectedSession && !isChatWorkspaceActive ? {
                slot: rightPanelOpen && activeFileTabId === REVIEW_TAB && activeFileTab?.sourceSessionId === selectedSession.id ? reviewSlot : null,
                shortcutSlot: reviewShortcutSlot,
                refreshKey: explorerRefreshKey,
                openReview: showExecutionPanel,
                onOverview: openExecution,
                openDiff: (path) => handleOpenFile(path, getFileName(path), {
                  sourceSessionId: selectedSession.id, modeHint: "diff",
                }),
              } : undefined}
              workspaceKind={activeWorkspaceKind}
              searchTarget={searchTarget?.sessionId === selectedSession?.id ? searchTarget : null}
              onSearchTargetHandled={handleSearchTargetHandled}
              initialScrollPosition={selectedSession ? sessionScrollPositionsRef.current.get(selectedSession.id) ?? null : null}
              onScrollPositionChange={handleSessionScrollPositionChange}
              sessionRunning={Boolean(selectedSession && runningSessionIds.has(selectedSession.id))}
              recentWork={recentWork}
              newSessionCwd={effectiveNewSessionCwd}
              newSessionDraftKey={newSessionDraftKey}
              onAgentEnd={handleAgentEnd}
              onSessionEnded={handleSessionEnded}
              onAttentionNeeded={handleAttentionNeeded}
              onSessionCreated={handleSessionCreated}
              onSessionForked={handleSessionForked}
              modelsRefreshKey={modelsRefreshKey}
              workspaceUnavailable={unavailableWorkspace}
              onRecheckWorkspace={recheckWorkspace}
              chatInputRef={chatInputRef}
              modelSettingsSlot={modelSettingsSlot}
              conversationNavigatorEnabled={!rightPanelOpen}
              onBranchDataChange={isChatWorkspaceActive ? undefined : handleBranchDataChange}
              onSystemPromptChange={handleSystemPromptChange}
              onSystemToolsChange={handleSystemToolsChange}
              onSystemInfoLoaderChange={handleSystemInfoLoaderChange}
              onSessionStatsChange={handleSessionStatsChange}
              onSessionStatsPanelOpen={openSessionStatsPanel}
              onOpenSettings={openSettingsSection}
              onContextUsageChange={handleContextUsageChange}
              onSelectProject={desktopMode && !isChatWorkspaceActive
                ? () => void handleSelectProjectFromComposer()
                : undefined}
              projectOptions={selectedSession || isChatWorkspaceActive ? [] : availableProjectRoots}
              onProjectChange={selectedSession || isChatWorkspaceActive ? undefined : handleProjectChangeFromComposer}
              onOpenModelsConfig={() => setSettingsSection("models")}
              onOpenFile={handleOpenLinkedFile}
              onOpenSession={handleOpenSession}
              onSideSession={isChatWorkspaceActive ? undefined : handleSideSession}
              quoteSelectionEnabled={quoteSelectionEnabled}
              initialPrompt={pendingQuotePrompt?.sessionId === selectedSession?.id ? pendingQuotePrompt?.text : undefined}
              onInitialPromptConsumed={() => setPendingQuotePrompt(null)}
              soundEnabled={soundEnabled}
              playDoneSound={playDoneSound}
              unlockAudio={unlockAudio}
            />
          ) : initialCwdStatus === "validating" ? (
            <div
              role="status"
              style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, padding: 24, color: "var(--text-muted)", textAlign: "center" }}
            >
              <div style={{ fontSize: 14, color: "var(--text)" }}>{translate("workspace.opening")}</div>
            </div>
          ) : initialCwdStatus === "error" ? (
            <div
              role="alert"
              style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, padding: 24, color: "var(--text-muted)", textAlign: "center" }}
            >
              <div style={{ fontSize: 14, color: "var(--danger)" }}>{translate("workspace.unable")}</div>
              {showInitialRequestedCwd && (
                <div style={{ maxWidth: "min(720px, 100%)", overflowWrap: "anywhere", fontFamily: "var(--font-mono)", fontSize: "var(--fs-caption)" }}>
                  {initialNavigation.requestedCwd}
                </div>
              )}
              <div style={{ maxWidth: 720, fontSize: "var(--fs-caption)" }}>{initialCwdError}</div>
            </div>
          ) : showPlaceholder ? (
            visibleProjectCwd ? (
              <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: "var(--fs-title)" }}>
                 {translate("workspace.selectSession")}
              </div>
            ) : (
              <div style={{ position: "absolute", top: 12, left: 12, display: "flex", alignItems: "flex-start", gap: 8, userSelect: "none", pointerEvents: "none" }}>
                <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7, flexShrink: 0 }}>
                  <line x1="20" y1="12" x2="4" y2="12" /><polyline points="10 6 4 12 10 18" />
                </svg>
                <div>
                   <div style={{ fontSize: 18, fontWeight: "var(--fw-semibold)", color: "var(--text)", marginBottom: 8 }}>{translate("workspace.getStarted")}</div>
                  <div style={{ fontSize: "var(--fs-caption)", color: "var(--text-muted)", lineHeight: 1.8 }}>
                    <span style={{ color: "var(--text-dim)", marginRight: 6 }}>1.</span>{translate("workspace.selectProject")}<br />
                    <span style={{ color: "var(--text-dim)", marginRight: 6 }}>2.</span>{translate("workspace.addModels")}
                  </div>
                </div>
              </div>
            )
          ) : null}
        </div>

        {tasksOpen && (
          <TasksView
            key={tasksFocus.seq}
            focusWaiting={tasksFocus.waiting}
            waitingTasksKey={waitingTasksKey}
            sessions={sessionCatalog}
            runningSessionIds={runningSessionIds}
            onOpenSession={(sessionId, entryId) => void handleOpenSession(sessionId, entryId, true)}
            onOpenScheduledTask={handleOpenScheduledTask}
          />
        )}
        {scheduledOpen && (
          <ScheduledView
            key={scheduledFocus ? `task-${scheduledFocus.seq}` : "list"}
            initialTaskId={scheduledFocus?.taskId}
            projectRoots={availableProjectRoots}
            defaultCwd={isChatWorkspaceActive ? null : selectedSession?.cwd ?? newSessionCwd ?? activeCwd}
            onBrowseFolder={desktopMode ? handleBrowseScheduledFolder : undefined}
            onOpenSession={async (sessionId) => {
              // handleOpenSession only logs a failure; this page has to tell the user.
              const known = sessionCatalog.some((s) => s.id === sessionId && !s.transient);
              if (!known) {
                const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" }).catch(() => null);
                if (!response?.ok) return false;
              }
              await handleOpenSession(sessionId);
              return true;
            }}
          />
        )}
        {artifactsOpen && (
          <ArtifactsView
            runningCount={runningSessionIds.size}
            onOpenInConversation={async (sessionId, entryId) => {
              const known = sessionCatalog.some((s) => s.id === sessionId && !s.transient);
              if (!known) {
                const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" }).catch(() => null);
                if (!response?.ok) return false;
              }
              await handleOpenSession(sessionId, entryId);
              return true;
            }}
            onContinueInNewChat={handleContinueArtifact}
          />
        )}
        </main>
        <TerminalDock
          visible={terminalDockVisible}
          columnRef={centerColumnRef}
          slotRef={setDockTerminalSlot}
          tabs={dockTabs}
          activeTabId={activeDockTerminalId ?? ""}
          onSelectTab={setDockTerminalId}
          onCloseTab={handleCloseFileTab}
          onNewTerminal={visibleProjectCwd ? () => handleOpenTerminal(visibleProjectCwd) : undefined}
          onReorderTab={handleReorderTab}
          onCollapse={handleTerminalDockToggle}
          onRestart={activeDockTab && !activeDockTab.closing ? () => restartTerminal(activeDockTab.id) : undefined}
          onMoveRight={() => handleMoveTerminals("right")}
        />
      </div>
        </div>
      </div>

      {/* Mobile keeps this fixed toggle (the desktop topbar renders its own);
          rendering both on desktop stacks two overlapping icons whose clicks
          intercept each other. Scheduled keeps it available because closing
          that page must not strand an open mobile overlay. */}
      {isMobile && showFilePanelToggle && (
        <button
          type="button"
          className={`right-panel-toggle-button${rightPanelOpen ? " is-open" : ""}`}
          onClick={handleRightPanelToggle}
          aria-controls="file-panel"
          aria-expanded={rightPanelOpen}
          title={rightPanelOpen ? translate("workspace.hidePanel") : translate("workspace.showPanel")}
          aria-label={rightPanelOpen ? translate("workspace.hidePanel") : translate("workspace.showPanel")}
          aria-pressed={rightPanelOpen}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="15" y1="3" x2="15" y2="21" />
          </svg>
        </button>
      )}

      <div
        aria-hidden="true"
        className={`right-panel-overlay-backdrop${rightPanelOpen ? " is-open" : ""}`}
        onClick={handleRightPanelClose}
      />
      {shortcutHelpOpen && createPortal(
        <div
          className="shortcut-help-backdrop"
          onClick={toggleShortcutHelp}
        >
          <div
            className="shortcut-help-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={translate("shortcutHelp.title")}
            tabIndex={-1}
            ref={shortcutHelpDialogRef}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="shortcut-help-header">
              <strong>{translate("shortcutHelp.title")}</strong>
              <button
                type="button"
                className="file-workbench-icon-button"
                onClick={toggleShortcutHelp}
                aria-label={translate("i18n.close")}
                title={translate("i18n.close")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </header>
            <dl className="shortcut-help-list">
              <div><dt><kbd>Esc</kbd></dt><dd>{translate("shortcutHelp.stop")}</dd></div>
              <div><dt><kbd>⌘/Ctrl+N</kbd></dt><dd>{translate("shortcutHelp.newSession")}</dd></div>
              <div><dt><kbd>⌘/Ctrl+,</kbd></dt><dd>{translate("shortcutHelp.settings")}</dd></div>
              <div><dt><kbd>⌘/Ctrl+/</kbd></dt><dd>{translate("shortcutHelp.help")}</dd></div>
              <div><dt><kbd>⌘/Ctrl+\</kbd></dt><dd>{translate("shortcutHelp.hideWorkspace")}</dd></div>
              <div><dt><kbd>⌘/Ctrl+B</kbd></dt><dd>{translate("shortcutHelp.toggleSidebar")}</dd></div>
              <div><dt><kbd>⌘/Ctrl+L</kbd></dt><dd>{translate("shortcutHelp.focusComposer")}</dd></div>
              <div><dt><kbd>⌘/Ctrl+Enter</kbd></dt><dd>{translate("shortcutHelp.send")}</dd></div>
              <div><dt><kbd>↑</kbd></dt><dd>{translate("shortcutHelp.inputHistory")}</dd></div>
              <div><dt><kbd>Tab / →</kbd></dt><dd>{translate("shortcutHelp.acceptCompletion")}</dd></div>
            </dl>
          </div>
        </div>,
        document.body,
      )}
      {rightPanelOpen && (
        <div
          {...rightPanelResizer.separatorProps}
          inert={rightPanelFullWidth}
          aria-controls="file-panel"
          className={`panel-resize-handle right-panel-resize-handle${rightPanelResizer.isResizing ? " is-resizing" : ""}`}
          data-resize-handle="right-panel"
          title={`${translate(overviewActive ? "layout.resizeOverview" : "layout.resizeFilePanel")}: ${translate("layout.resizeHint")} · ${translate("files.closePanelHint")}`}
        />
      )}

      {/* Right panel: local files, browser, or diff — width animated via CSS */}
      <div
        ref={rightPanelResizer.panelRef}
        id="file-panel"
        className={`right-panel-container${rightPanelOpen ? " right-panel-open" : " right-panel-closed"}${rightPanelFullWidth ? " right-panel-full-width" : ""}${rightPanelResizer.isResizing ? " right-panel-resizing" : ""}`}
        // Closed, the panel is 0px wide or slid off-screen; keep it out of the
        // Tab order and the accessibility tree like the sidebar.
        inert={!rightPanelOpen}
        style={{
          "--right-panel-width": `${rightPanelResizer.width}px`,
          display: "flex",
          flexDirection: "column",
          borderLeft: "var(--hairline) solid var(--separator)",
          background: "var(--bg)",
        } as React.CSSProperties}
      >
        {/* The panel is intentionally focused on local files. */}
        {/*
          <button
            type="button"
            role="tab"
            aria-selected={contextPanelTab === "files"}
            className={`context-panel-mode-tab${contextPanelTab === "files" ? " is-active" : ""}`}
            onClick={() => setContextPanelTab("files")}
            title={translate("contextPanel.tabFiles")}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
            </svg>
            <span>{translate("contextPanel.tabFiles")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={contextPanelTab === "browser"}
            className={`context-panel-mode-tab${contextPanelTab === "browser" ? " is-active" : ""}`}
            onClick={() => setContextPanelTab("browser")}
            title={translate("contextPanel.tabBrowser")}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3c2.2 2.4 3.3 5.4 3.3 9s-1.1 6.6-3.3 9c-2.2-2.4-3.3-5.4-3.3-9S9.8 5.4 12 3Z" />
            </svg>
            <span>{translate("contextPanel.tabBrowser")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={contextPanelTab === "diff"}
            className={`context-panel-mode-tab${contextPanelTab === "diff" ? " is-active" : ""}`}
            onClick={() => setContextPanelTab("diff")}
            title={translate("contextPanel.tabDiff")}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="6" r="2.5" />
              <circle cx="12" cy="18" r="2.5" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span>{translate("contextPanel.tabDiff")}</span>
          </button>
        */}
        <div
          className={`right-panel-tab-strip${macLightsOverPanel ? " right-panel-tab-strip--mac-inset" : ""}`}
          // The card reaches the window top, so its header row moves the window.
          {...desktopChrome.dragRegionProps}
          {...windowDrag}
        >
          {selectedSession && !isChatWorkspaceActive && (panelTerminalActive || overviewActive) && (
            <>
              {panelTerminalActive && !fileTabs.some(tab => tab.id === EXECUTION_TAB) && (
                <button type="button" className="file-workbench-icon-button panel-overview-shortcut" onClick={openExecution}
                  title={translate("execution.title")} aria-label={translate("execution.title")}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m3 6 2 2 4-5M3 16l2 2 4-5M13 6h8m-8 10h8" />
                  </svg>
                </button>
              )}
              {!fileTabs.some(tab => tab.id === REVIEW_TAB) && <div className="panel-review-shortcut" ref={setReviewShortcutSlot} />}
            </>
          )}
          <div className="file-tab-bar-slot">
            <TabBar
              tabs={panelTabs}
              activeTabId={activeFileTabId ?? ""}
              onSelectTab={setActiveFileTabId}
              onCloseTab={handleCloseFileTab}
              onNewTerminal={visibleProjectCwd ? () => handleOpenTerminal(visibleProjectCwd) : undefined}
              onReorderTab={handleReorderTab}
            />
          </div>
          {workbenchCwd && (
            <button
              type="button"
              className={`file-workbench-icon-button file-tree-toggle${fileTreeShown ? " is-active" : ""}`}
              onClick={handleFileTreeToggle}
              title={translate(fileTreeShown ? "contextPanel.hideFileList" : "contextPanel.showFileList")}
              aria-label={translate(fileTreeShown ? "contextPanel.hideFileList" : "contextPanel.showFileList")}
              aria-pressed={fileTreeShown}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="4.25" cy="5.25" r="1.35" fill="currentColor" stroke="none" /><path d="M7.75 5.25H21" />
                <circle cx="4.25" cy="12" r="1.35" fill="currentColor" stroke="none" /><path d="M7.75 12H21" />
                <circle cx="4.25" cy="18.75" r="1.35" fill="currentColor" stroke="none" /><path d="M7.75 18.75H21" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="file-panel-expand-button"
            onClick={handleRightPanelExpandToggle}
            aria-controls="file-panel"
            aria-pressed={rightPanelFullWidth}
            title={translate(rightPanelFullWidth ? "files.restorePanelWidth" : "files.expandPanel")}
            aria-label={translate(rightPanelFullWidth ? "files.restorePanelWidth" : "files.expandPanel")}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={rightPanelFullWidth
                ? "M4 9V4h5M20 15v5h-5M4 15v5h5M20 9V4h-5"
                : "M15 4h5v5M9 20H4v-5M20 15v5h-5M4 9V4h5"} />
            </svg>
          </button>
          {/* The panel's own way out. The topbar toggle is covered whenever the
              panel spans the chat column (full width, and always on mobile). */}
          <button
            type="button"
            className="file-workbench-icon-button right-panel-close-button"
            onClick={handleRightPanelClose}
            aria-controls="file-panel"
            aria-expanded={rightPanelOpen}
            aria-keyshortcuts="Meta+\\ Control+\\"
          title={translate("workspace.hidePanelHint")}
          aria-label={translate("workspace.hidePanel")}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
          {rightPanelOpen && !isMobile && <WindowControls />}
        </div>

        {/* Only the active viewer is mounted. Lightweight per-tab state is restored on activation. */}
        <div ref={panelBodyRef} className="right-panel-body" style={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden", paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {activeSideTab ? (
            <div className="session-chat-panel" key={activeSideTab.sessionId}>
              <SessionChatPanel
                sessionId={activeSideTab.sessionId}
                onSessionEnded={handleSessionEnded}
                running={runningSessionIds.has(activeSideTab.sessionId)}
                modelsRefreshKey={modelsRefreshKey}
                onAgentEnd={() => setRefreshKey((key) => key + 1)}
                onOpenFile={handleOpenLinkedFile}
                onOpenSession={handleOpenSession}
                onSessionForked={handleSessionForked}
                onOpenSettings={openSettingsSection}
                quoteSelectionEnabled={quoteSelectionEnabled}
                initialPrompt={sideChatPrompts[activeSideTab.sessionId]}
                onInitialPromptConsumed={() => setSideChatPrompts((prompts) => {
                  const next = { ...prompts };
                  delete next[activeSideTab.sessionId];
                  return next;
                })}
                soundEnabled={soundEnabled}
                playDoneSound={playDoneSound}
                unlockAudio={unlockAudio}
              />
            </div>
          ) : activeArtifactTab ? (
            <ArtifactPanel
              key={activeArtifactTab.id}
              sessionId={activeArtifactTab.sessionId}
              identifier={activeArtifactTab.identifier}
              title={activeArtifactTab.title}
              versionRequest={activeArtifactTab.versionRequest}
            />
          ) : activeFileTabId === REVIEW_TAB ? (
            <div className="turn-review-slot" ref={setReviewSlot}>
              <button type="button" className="native-button" onClick={openExecution}>{translate("review.back")}</button>
            </div>
          ) : activeFileTab?.kind === "execution" ? (
            <div className="execution-slot" ref={setExecutionSlot} />
          ) : activeFileTab?.filePath ? (
            <FileViewer
              key={`${activeFileTab.id}:${activeFileTab.viewerRevision ?? 0}`}
              filePath={activeFileTab.filePath}
              cwd={workbenchCwd ?? undefined}
              sourceSessionId={activeFileTab.sourceSessionId}
              gitRefreshKey={explorerRefreshKey}
              initialDisplayMode={activeFileTab.initialDisplayMode}
              initialPage={activeFileTab.page}
              initialLines={activeFileTab.lines}
              initialState={activeFileTab.viewerState}
              watchEnabled={rightPanelOpen}
              onStateChange={(viewerState) => handleFileViewerStateChange(
                activeFileTab.id,
                activeFileTab.viewerRevision ?? 0,
                viewerState,
              )}
              onMentionLines={rightPanelOpen && !isChatWorkspaceActive ? handleFileLineMention : undefined}
              onAtMention={isChatWorkspaceActive ? undefined : handleAtMention}
              onOpenFile={(filePath, target) => handleOpenFile(
                filePath,
                getFileName(filePath),
                { sourceSessionId: activeFileTab.sourceSessionId, target },
              )}
            />
          ) : !panelTerminalActive ? (
            <div className="right-panel-empty">
              <span>{translate("files.noneOpen")}</span>
              {/* The file list starts hidden; offer it where the panel is empty. */}
              {workbenchCwd && !fileTreeShown && (
                <button type="button" className="right-panel-empty-action" onClick={handleFileTreeToggle}>
                  {translate("contextPanel.showFileList")}
                </button>
              )}
            </div>
          ) : null}
          <div ref={setPanelTerminalSlot} className="terminal-slot" hidden={!panelTerminalActive} />
        </div>
      
        {/* Explorer column — always-on project file tree */}
          {workbenchCwd && fileTreeShown && (
            <>
              <div
                {...fileTreeResizer.separatorProps}
                aria-controls="file-tree-panel"
                className={`panel-resize-handle file-tree-resize-handle${fileTreeResizer.isResizing ? " is-resizing" : ""}`}
                data-resize-handle="file-tree"
                title={`${translate("layout.resizeFileTree")}: ${translate("layout.resizeHint")}`}
              />
              <div
                ref={fileTreeResizer.panelRef}
                id="file-tree-panel"
                className="file-tree-panel"
                style={{ "--file-tree-width": `${fileTreeResizer.width}px` } as React.CSSProperties}
              >
              <div className="context-panel-files-toolbar">
                <div className="context-panel-file-filter-wrap">
                  <input
                    className="context-panel-file-filter"
                    value={fileExplorerQuery}
                    onChange={(event) => setFileExplorerQuery(event.target.value)}
                    placeholder={translate("sidebar.filterFiles")}
                    aria-label={translate("sidebar.filterFiles")}
                    spellCheck={false}
                  />
                </div>
                {changesCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setChangesCollapsed((v) => !v)}
                    title={translate("sidebar.changedFiles", { count: changesCount })}
                    aria-pressed={!changesCollapsed}
                    style={{
                      display: "flex", alignItems: "center", justifyContent: "center",
                      width: 26, height: 26, padding: 0,
                      background: changesCollapsed ? "none" : "var(--bg-selected)",
                      border: "none",
                      color: changesCollapsed ? "var(--text-dim)" : "var(--accent)",
                      cursor: "pointer", borderRadius: "var(--radius-sm)",
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="3" />
                      <path d="M3 12h6" />
                      <path d="M15 12h6" />
                    </svg>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => fileExplorerRef.current?.openUploadPicker()}
                  disabled={explorerUploadBusy}
                  title={translate("sidebar.uploadFilesTitle")}
                  aria-label={translate("sidebar.uploadFilesTitle")}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: 26, height: 26, padding: 0,
                    background: "none", border: "none",
                    color: "var(--text-dim)", cursor: "pointer", borderRadius: "var(--radius-sm)",
                    opacity: explorerUploadBusy ? 0.6 : 1,
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <path d="m17 8-5-5-5 5" />
                    <path d="M12 3v12" />
                  </svg>
                </button>
              </div>
              <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}>
                <FileExplorer
                  ref={fileExplorerRef}
                  cwd={workbenchCwd}
                  onOpenFile={handleOpenFile}
                  refreshKey={explorerRefreshKey}
                  onAtMention={isChatWorkspaceActive ? undefined : handleAtMention}
                  onAtMentions={isChatWorkspaceActive ? undefined : handleAtMentions}
                  onUploadBusyChange={setExplorerUploadBusy}
                  changesCollapsed={changesCollapsed}
                  onChangesCountChange={setChangesCount}
                />
              </div>
              </div>
            </>
          )}
      </div>
      </div>
    </div>
    {settingsSection && (
      <SettingsPanel
        cwd={projectTrustCwd}
        sessionId={selectedSession?.id ?? null}
        initialSection={settingsSection}
        modelSlotRef={showChat && !pageOpen ? setModelSettingsSlot : undefined}
        onChooseSkill={showChat && !pageOpen ? () => {
          if (isMobile) {
            setSidebarOpen(false);
            setRightPanelOpen(false);
          }
          chatInputRef.current?.openSkills();
        } : undefined}
        openAtHome={settingsOpenAtHome}
        quoteSelectionEnabled={quoteSelectionEnabled}
        onQuoteSelectionChange={handleQuoteSelectionChange}
        soundEnabled={soundEnabled}
        onSoundToggle={onSoundToggle}
        onClose={() => {
          setSettingsSection(null);
          setSettingsOpenAtHome(false);
          setModelsRefreshKey((key) => key + 1);
        }}
        onSessionReloaded={() => setSessionKey((key) => key + 1)}
        projectTrust={projectTrust}
        onOpenTrustDialog={openProjectTrustDialog}
        onProjectTrustChanged={handleProjectTrustChanged}
      />
    )}
    {/* After Settings, so it opens above it (z-index 1100 over 1000) when Settings › MCP asks for it. */}
    {projectTrustDialogOpen && projectTrustCwd && (
      <ProjectTrustDialog
        cwd={projectTrustCwd}
        busy={projectTrustBusy}
        error={projectTrustError}
        onCancel={() => {
          if (!projectTrustBusy) setProjectTrustDialogOpen(false);
        }}
        onConfirm={() => void handleTrustProject()}
        onStatus={setProjectTrust}
      />
    )}
    <UpdateReminder onOpenSettings={() => setSettingsSection("general")} />
    {starPromptOpen && <StarPrompt onClose={() => setStarPromptOpen(false)} />}
    <DomContextMenuHost />
    <AppNoticeShelf />
    {/* Placed by DOM node, not by position here: see TerminalHost. */}
    {terminalTabs.map((tab) => {
      const selected = tab.id === (terminalsAtBottom ? activeDockTerminalId : activeFileTabId);
      return (
        <TerminalHost key={tab.id} slot={terminalsAtBottom ? dockTerminalSlot : panelTerminalSlot} hidden={!selected}>
          <TerminalPanel
            tab={tab}
            active={selected && (terminalsAtBottom ? terminalDockVisible : rightPanelOpen)}
            focusRequest={terminalFocusRequest}
            position={terminalsAtBottom ? "bottom" : "right"}
            onPositionChange={isMobile ? undefined : handleMoveTerminals}
            onRestart={() => restartTerminal(tab.id)}
            onClosed={() => handleTerminalClosed(tab)}
            onCloseError={() => setTerminalTabs((tabs) => tabs.map((item) => item.id === tab.id ? { ...item, closing: undefined } : item))}
          />
        </TerminalHost>
      );
    })}
    </div>
    </>
  );
}
