import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const sessionItemSource = source.slice(source.indexOf("function SessionItem("));

test("only Shift+click bypasses session deletion confirmation", () => {
  // Deleting without Shift must always route through the confirmation step.
  // The handler moved inline into the row's menu item, so match the guard
  // itself rather than a named function, and tolerate either brace style.
  assert.match(
    sessionItemSource,
    /if \(e\.shiftKey\)\s*\{?\s*void performDelete\(\);\s*\}?\s*else\s*\{?\s*beginDeleteConfirmation\(\);/,
  );
});

test("keeps the project-tree sidebar without an inline explorer section", () => {
  // Upstream's resizable sidebar explorer (ed50d88) is deliberately not
  // adopted: this fork renders the file explorer in the right panel and the
  // sidebar as Chats + project lists. The upstream quick-filter stays.
  assert.match(source, /sidebar-search-input/);
  assert.match(source, /sidebar-chats-header/);
  assert.doesNotMatch(source, /data-resize-handle="sidebar-sections"/);
});

test("the sidebar tree supports row-level keyboard navigation", () => {
  assert.match(source, /role="tree"/);
  assert.match(source, /data-sidebar-tree-row/);
  assert.match(source, /case "ArrowDown":[\s\S]*?focusSidebarTreeRow\(current, 1\)/);
  assert.match(source, /case "ArrowUp":[\s\S]*?focusSidebarTreeRow\(current, -1\)/);
  assert.match(source, /case "Home":[\s\S]*?focusSidebarTreeRow\(current, "first"\)/);
  assert.match(source, /case "End":[\s\S]*?focusSidebarTreeRow\(current, "last"\)/);
  assert.match(sessionItemSource, /role="treeitem"/);
  assert.match(sessionItemSource, /aria-selected=\{isSelected\}/);
  assert.match(sessionItemSource, /requestDelete: beginDeleteConfirmation/);
  assert.match(sessionItemSource, /rename: startRename/);
});

test("streams running sessions and reconnects after visibility or network changes", () => {
  assert.match(source, /new EventSource\("\/api\/agent\/running\/events"\)/);
  assert.match(source, /document\.addEventListener\("visibilitychange", onVisible\)/);
  assert.match(source, /window\.addEventListener\("online", connect\)/);
  assert.match(source, /source\?\.close\(\)/);
});

test("the lx account reserves a blank row immediately above New Session when signed out", () => {
  assert.match(source, /setLxUsername\(typeof data\.lxUsername === "string" \? data\.lxUsername : null\)/);
  const header = source.slice(source.indexOf('<div className="sidebar-lx-identity"'), source.indexOf("<TasksSidebarRow"));
  assert.match(header, /aria-hidden=\{!lxUsername\}>\s*\{lxUsername \? \([\s\S]*?<bdi>\{lxUsername\}<\/bdi>/);
  assert.match(header, /\) : "\\u00a0"\}\s*<\/div>\s*<button\s+className="sidebar-header-row sidebar-new-row"/);
});

test("re-adding an archived project restores it to the list", () => {
  assert.match(source, /const activateProject = useCallback\(\(cwd: string\) => \{\s*restoreProjectRoot\(projectRootFor\(cwd\) \?\? cwd\);/);
  // The add-project dialog is the only picker left in the sidebar.
  assert.match(source, /onSelectCwd=\{\(cwd\) => \{\s+activateProject\(cwd\);/);
});

test("archived projects sit in a folded Archive group and need a restore before a new session", () => {
  // New session in an archived project is refused, never a silent restore.
  assert.match(source, /if \(archivedProjectRoots\.has\(projectRoot\)\) \{\s*appNotify\.info\([^;]*sidebar\.projectArchivedNewSession[\s\S]*?return;/);
  // The archived row has no "+" and opens the restore menu, from "…" or a right-click.
  assert.match(source, /\{!archived && \(\s*<button[\s\S]*?handleNewSession\(group\.projectRoot\)/);
  assert.match(source, /onContextMenu=\{\(e\) => openProjectMenu\(e, group\.projectRoot, archived\)\}/);
  assert.match(source, /onRestore=\{\(\) => restoreProject\(projectMenu\.root\)\}/);
  // The group sits after the project list and unfolds for a search.
  assert.match(source, /regularProjects\.map\(\(group\) => renderProjectGroup\(group\)\)\)\}\s*\{!projectsSectionFolded && archivedProjects\.length > 0 && \(\s*<ArchivedProjectsSection/);
  assert.match(source, /const archiveShown = archiveExpanded \|\| Boolean\(trimmedSessionQuery\)/);
  // Unfolding an archived project must not select it (that opens a composer there).
  assert.match(source, /if \(archived\) \{\s*setExpandedArchivedProjects\(\(prev\) => toggleId\(prev, group\.projectRoot\)\);\s*return;\s*\}/);
});

test("exposes the polled running-session set to the shell", () => {
  assert.match(source, /onRunningSessionIdsChange\?: \(ids: Set<string>\) => void/);
  assert.match(source, /onRunningSessionIdsChange\?\.\(runningSessionIds\)/);
});

test("exposes the loaded session catalog to the shell", () => {
  assert.match(source, /onSessionsChange\?: \(sessions: SessionInfo\[\]\) => void/);
  assert.match(source, /onSessionsChange\?\.\(allSessions\)/);
});

test("subagent completion stays silent and never becomes unread", () => {
  assert.match(source, /completionNotificationSuppressedSessionIds\?: string\[\]/);
  assert.match(
    source,
    /completedWithNotifications = completedInBackground\.filter\([\s\S]*?!previousSuppressedCompletionSessionIdsRef\.current\.has\(id\)[\s\S]*?!knownSubagentIds\.has\(id\)/,
  );
  assert.match(source, /completedWithNotifications\.forEach\(\(id\) => next\.add\(id\)\)/);
  assert.match(source, /if \(completedWithNotifications\.length > 0\) \{\s*onBackgroundTaskDone\?\.\(\)/);
  assert.match(
    source,
    /filter\(\(session\) => session\.relation\?\.kind !== "subagent"\)[\s\S]*?unreadEligibleIds\.has\(id\)/,
  );
});

test("includes project activity counts in accessible labels", () => {
  assert.match(
    source,
    /aria-label=\{`\$\{t\("sidebar\.agentRunning"\)\} \(\$\{activity\.running\}\)`\}/,
  );
  assert.match(
    source,
    /aria-label=\{`\$\{t\("sidebar\.newSessionActivity"\)\} \(\$\{activity\.unread\}\)`\}/,
  );
});

test("formats session timestamps with the active locale", () => {
  assert.match(source, /import \{ formatCompactRelativeTime, formatRelativeTime \} from "@\/lib\/i18n\/format"/);
  assert.match(sessionItemSource, /const \{ locale, t \} = useI18n\(\)/);
  assert.match(sessionItemSource, /formatRelativeTime\(session\.modified, locale\)/);
});

test("does not persist an unchanged fallback title ending in whitespace", () => {
  assert.match(
    sessionItemSource,
    /const name = renameValue\.trim\(\);[\s\S]*?if \(renameValue === title \|\| name === \(session\.name \?\? ""\)\) return;/,
  );
});

test("offers the downstream context-menu hook only on a normal session row", () => {
  assert.match(sessionItemSource, /const handleContextMenu[\s\S]*?dispatchSessionRowContextMenu\(\{/);
  assert.match(
    sessionItemSource,
    /onContextMenu=\{confirmDelete \|\| renaming \? undefined : handleContextMenu\}/,
  );
});

test("lifecycle refreshes bypass the cache while cross-window polling reuses it", () => {
  assert.match(source, /function sessionListUrl\(summary: boolean, force: boolean\)/);
  assert.match(source, /if \(summary\) return "\/api\/sessions\?summary=1"/);
  assert.match(source, /if \(force\) return "\/api\/sessions\?force=1"/);
  assert.match(source, /cache: "no-store"/);
  // First paint uses the cheap summary listing, then hydrates after a delay.
  assert.match(source, /loadSessions\(true, false, true\)/);
  assert.match(source, /setTimeout\(\(\) => \{[\s\S]*?void loadSessions\(false, true\)/);
  assert.match(source, /data\.sessionListVersion !== sessionListVersionRef\.current[\s\S]*?await loadSessions\(\)/);
  assert.doesNotMatch(source, /sessionRefreshDone|sessionRefreshTimerRef|title=\{t\("sidebar\.refresh"\)\}/);
  assert.match(source, /loadSessions\(false, true\);[\s\S]*?onBackgroundTaskDone/);
});

test("does not expose disk-backed actions for transient sessions", () => {
  assert.match(sessionItemSource, /if \(session\.transient\) return;/);
  assert.match(sessionItemSource, /\{!session\.transient && \(\s*<div\s+className="session-item-trailing"/);
});

test("hides subagent rows and aggregates their state into the main session row", () => {
  assert.match(source, /const sessionFamilies = listSessionFamilies\(projectSessions\)/);
  assert.match(source, /familySessions\.some\(\(session\) => session\.id === selectedSessionId\)/);
  assert.match(source, /familySessions\.some\(\(session\) => runningSessionIds\.has\(session\.id\)\)/);
  assert.doesNotMatch(source, /function SessionTreeItem/);
});

test("Chats sit beside Projects and never enter project grouping", () => {
  assert.match(
    source,
    /const chatSessions = filteredSessions[\s\S]*?session\.workspaceKind === "chat" \|\| isChatCwd\(session\.cwd\)[\s\S]*?const projectSessions = filteredSessions\.filter\(/,
  );
  assert.match(source, /const allChatFamilies = listSessionFamilies\(chatSessions\)/);
  assert.match(source, /const sessionFamilies = listSessionFamilies\(projectSessions\)/);
  assert.match(source, /groupByProject\(projectSessions,/);
  assert.match(source, /getRecentProjects\(allSessions\)/);
  assert.match(source, /sidebar-project-tree-header sidebar-chats-header/);
  assert.match(source, /handleNewSession\(chatWorkspaceCwd \?\? undefined, "chat"\)/);
});

test("Chats show five families at a time even when there are no projects", () => {
  assert.match(source, /const MAX_VISIBLE_CHAT_SESSIONS = 5/);
  assert.match(source, /: chatFamilies\.slice\(0, MAX_VISIBLE_CHAT_SESSIONS \* \(chatSessionPages \+ 1\)\)/);
  assert.match(source, /setChatSessionPages\(\(pages\) => pages \+ 1\)/);
  assert.match(source, /!loading && !error && chatFamilies\.length === 0/);
  assert.match(source, /sidebar-chats-empty/);
  // The Chats section renders before the Projects empty state, so it remains
  // available when `activeProjects` is empty.
  assert.match(
    source,
    /sidebar-chats-header[\s\S]*?\{!projectsSectionFolded && \(activeProjects\.length === 0 && !\(trimmedSessionQuery && archivedProjects\.length > 0\) \? \(/,
  );
});

test("Chats fold like a project and unfold back to the first five", () => {
  // Folding drops the extra pages so the next unfold starts at five again.
  assert.match(source, /const setChatsFolded = \(folded: boolean\) => \{\s*writeChatsCollapsed\(folded\);\s*if \(folded\) setChatSessionPages\(0\);/);
  // A search lists every match regardless of the fold.
  assert.match(source, /const chatsFolded = !trimmedSessionQuery && chatsCollapsed/);
  assert.match(source, /\{!chatsFolded && \(\s*<div className="sidebar-project-tree-children sidebar-chats-list">/);
  // The fold and the page count survive a reload.
  assert.match(source, /APP_PREF_KEYS\.collapsedChats/);
  assert.match(source, /APP_PREF_KEYS\.chatSessionPages/);
});

test("Projects section hydrates safely, folds archive, and still works when storage fails", () => {
  assert.match(source, /let projectsSectionCollapsedMemory: boolean \| null = null;/);
  assert.match(source, /if \(projectsSectionCollapsedMemory === null\) \{\s*projectsSectionCollapsedMemory = getPref\(APP_PREF_KEYS\.collapsedProjectsSection\) === "1";\s*\}/);
  assert.match(source, /projectsSectionCollapsedMemory = collapsed;\s*if \(collapsed\) setPref\(/);
  assert.match(source, /const projectsSectionCollapsed = useSyncExternalStore\(\s*subscribeProjectsSectionCollapsed, readProjectsSectionCollapsed, serverProjectsSectionCollapsed/);
  assert.match(source, /const serverProjectsSectionCollapsed = \(\) => false/);
  assert.match(source, /const projectsSectionFolded = !trimmedSessionQuery && projectsSectionCollapsed/);
  assert.match(source, /aria-expanded=\{!projectsSectionFolded\}/);
  assert.match(source, /writeProjectsSectionCollapsed\(!projectsSectionCollapsed\)/);
  assert.match(source, /sidebar-project-tree-count">\(\{regularProjects\.length\}\)/);
  assert.match(source, /!projectsSectionFolded && archivedProjects\.length > 0 &&/);
  assert.match(source, /onToggle=\{\(\) => setArchiveExpanded\(!archiveExpanded\)\}/);
});

test("the Chats fold hydrates with the server value before reading localStorage", () => {
  // Reading the pref in a useState initializer rendered the header collapsed on
  // the client but expanded on the server, a hydration mismatch.
  assert.doesNotMatch(source, /useState\(\(\) => getPref\(APP_PREF_KEYS\.collapsedChats\)/);
  assert.match(source, /const chatsCollapsed = useSyncExternalStore\(subscribeChatsCollapsed, readChatsCollapsed, serverChatsCollapsed\)/);
  assert.match(source, /const serverChatsCollapsed = \(\) => false;/);
  // The pref is written by the setter, never by an effect that could store the
  // server value over the saved one on the first commit.
  assert.doesNotMatch(source, /if \(chatsCollapsed\) setPref\(APP_PREF_KEYS\.collapsedChats/);
});

test("the Chats header shows its menu and add buttons only on hover, like Projects", () => {
  const header = source.slice(
    source.indexOf("sidebar-project-tree-header sidebar-chats-header"),
    source.indexOf("{!chatsFolded && ("),
  );
  // Same hover-revealed tools container the Projects header uses.
  assert.match(header, /className="sidebar-project-tree-tools"/);
  assert.match(header, /sidebar-project-tree-menu/);
  assert.match(header, /sidebar-project-tree-add/);
  assert.match(header, /handleNewSession\(chatWorkspaceCwd \?\? undefined, "chat"\)/);
  assert.doesNotMatch(source, /sidebar-chats-add/);
});

test("chats can be pinned and archived, ordered by recency with no date groups", () => {
  // Pinned first, then recency; archived chats leave the list unless a search is running.
  assert.match(source, /orderChatFamilies\(allChatFamilies, pinnedChats\)/);
  assert.match(source, /trimmedSessionQuery\s*\? orderedChatFamilies\s*: orderedChatFamilies\.filter\(\(family\) => !archivedChats\.has\(family\.root\.id\)\)/);
  // Rows already show their own relative time, so the list has no Today / This week headings.
  assert.doesNotMatch(source, /sidebar-chats-group-label|chatsToday|CHAT_GROUP_LABEL_KEYS/);
  // The +5 paging still runs over the whole order.
  assert.match(source, /: chatFamilies\.slice\(0, MAX_VISIBLE_CHAT_SESSIONS \* \(chatSessionPages \+ 1\)\)/);
  // Archived chats stay reachable and recoverable.
  assert.match(source, /sidebar\.showArchivedChats/);
  // Kept in the server's session UI state with project sessions (#272).
  assert.match(source, /const pinnedChats = uiFlags\.pinned;/);
  assert.match(source, /const archivedChats = uiFlags\.archived;/);
  assert.match(source, /onTogglePin: \(\) => toggleSessionPin\(id\),\s*onToggleArchive: \(\) => toggleSessionArchive\(id\),/);
  // Row menu: only chat rows (depth 0) get the actions, in both the native and DOM menus.
  assert.match(source, /chatActions=\{depth === 0 \? chatActions : undefined\}/);
  // The pin is generic: chats always pass one, project sessions too (S2).
  assert.match(source, /t\(pin\.pinned \? "sidebar\.unpinChat" : "sidebar\.pinChat"\)/);
  // Archive is shared with project sessions: chats bring it with their actions.
  assert.match(source, /const archive: SessionArchiveActions \| undefined = chatActions \?\? archiveActions;/);
  assert.match(source, /t\(archive\.archived \? "sidebar\.unarchiveChat" : "sidebar\.archiveChat"\)/);
});

test("project sessions can be archived one by one (#200)", () => {
  assert.match(source, /const archivedSessions = uiFlags\.archived;/);
  assert.match(source, /onToggleArchive: \(\) => toggleSessionArchive\(id\),/);
  // Only top-level rows get the action, in the project tree and the chronological view.
  assert.match(source, /archiveActions=\{depth === 0 \? archiveActions : undefined\}/);
  assert.match(source, /archiveActions=\{sessionArchiveActions\(node\.session\.id\)\}/);
  assert.match(source, /archiveActions=\{sessionArchiveActions\(family\.root\.id\)\}/);
  // Archived roots leave the list for a per-project fold; a search lists them in place.
  assert.match(source, /const archivedGroupTree = trimmedSessionQuery\s*\? \[\]\s*: fullGroupTree\.filter\(\(node\) => archivedSessions\.has\(node\.session\.id\)\)/);
  assert.match(source, /trimmedSessionQuery \|\| !archivedSessions\.has\(family\.root\.id\)/);
  assert.match(source, /setProjectsShowingArchived\(\(current\) => toggleId\(current, group\.projectRoot\)\)/);
});

test("pins and archive live in the server's session UI state, never in localStorage (#272)", () => {
  // The desktop webview's localStorage belongs to one 127.0.0.1:<port> origin;
  // a new port after an upgrade lost every pin.
  assert.match(source, /const sessionUi = useSessionUiState\(\);/);
  for (const key of ["pinnedSessions", "pinnedChats", "archivedSessions", "archivedChats", "pinnedProjects"]) {
    assert.doesNotMatch(source, new RegExp(`setPrefJson\\(APP_PREF_KEYS\\.${key}\\b`));
  }
  // An older build's flags are migrated once the server state is synced, and cleared only when every write landed.
  assert.match(source, /legacySessionUiRequests\(flags\)\.map\(\(request\) => applySessionUi\(request\)\)/);
  assert.match(source, /if \(!results\.every\(Boolean\)\) return;\s*clearLegacySessionUiFlags\(\);/);
  // The archived-project store (read by AppShell too) follows the server state.
  assert.match(source, /bindArchivedProjects\(sessionUiSynced \? uiFlags\.archivedProjects : null, applySessionUi\)/);
  // Changes from another window arrive through the running stream's revision.
  assert.match(source, /sessionUiRef\.current\.noteRevision\(data\.sessionUiStateRevision\)/);
});

test("a chat's row menu can continue it in a project", () => {
  // Chats only: project rows and subagent children are never given the callback.
  assert.match(source, /onContinueInProject=\{setContinueChat\}/);
  assert.match(source, /onContinueInProject=\{depth === 0 \? onContinueInProject : undefined\}/);
  assert.match(source, /t\("sidebar\.continueInProject"\)/);
  assert.match(source, /\/continue-in-project`/);
  // The picker reuses the project picker and never offers the chat workspace itself.
  assert.match(source, /\{continueChat && \(/);
});

test("a chat cwd skips worktree lookup and stays out of project pickers", () => {
  assert.match(source, /if \(!selectedCwd \|\| selectedCwdIsChat\) \{\s*setWorktreeState\(null\)/);
  assert.match(source, /const selectedProjectRoot = selectedProjectObject\?\.kind === "project"/);
  assert.match(source, /selectedCwd=\{selectedCwdProp && !isChatCwd\(selectedCwdProp\) \? selectedCwdProp : null\}/);
  assert.match(source, /if \(isChatCwd\(cwd\)\) return projectSelection\(cwd, cwd, "chat"\)/);
});

test("the project context menu reveals the project in the OS file manager", async () => {
  // Upstream's open-in-file-manager (#907) reaches the fork through the
  // project context menu: the desktop shell reveals natively and the browser
  // goes through /api/open-in-explorer, which the menu only offers after the
  // availability probe answered. A failure stays visible inside the menu.
  assert.match(source, /const revealProjectInFileManager = useCallback/);
  assert.match(source, /isTauriDesktop\(\) \|\| fileManagerAvailability\?\.supported/);
  assert.match(source, /revealItemInDirNative\(root\)/);
  assert.match(source, /fetch\("\/api\/open-in-explorer", \{\s*method: "POST"/);
  assert.match(source, /FILE_MANAGER_ERROR_KEYS\[data\.error \?\? ""\]/);
  // The menu itself is fork-owned (components/ProjectContextMenu.tsx).
  const menuSource = await readFile(new URL("./ProjectContextMenu.tsx", import.meta.url), "utf8");
  assert.match(menuSource, /\{projectRevealError && \(/);
  // The platform-adaptive label (Finder / Explorer / generic).
  assert.match(source, /"sidebar\.openInFinder"/);
  assert.match(source, /"sidebar\.openInExplorer"/);
  assert.match(source, /"sidebar\.openInFileManager"/);
});

test("session rows swap a compact time for the action button in one fixed-width slot", () => {
  // At rest the row shows its last-activity time; hover, keyboard focus,
  // touch and an open menu show the "…" button in the same slot so the title
  // never reflows.
  assert.match(sessionItemSource, /className="session-item-trailing"/);
  assert.match(sessionItemSource, /hovered \|\| treeFocused \|\| touchMode \|\| menuOpen \?/);
  assert.match(sessionItemSource, /formatCompactRelativeTime\(session\.modified, locale\)/);
  // Transient runtime rows have neither actions nor a reliable time.
  assert.match(sessionItemSource, /\{!session\.transient && \(\s*<div\s+className="session-item-trailing"/);
});

test("project header shows a session count and chips only while folded", () => {
  // A folded project hides its rows, so the header carries the count.
  assert.match(source, /\{isCollapsed && \(\s*<span className="sidebar-project-tree-count"[^>]*>\s*\(\{groupTree\.length\}\)/);
  assert.match(source, /\{isCollapsed && \(\s*<span className="sidebar-project-tree-meta">/);
  // The rendered path replaces the native tooltip; the accessible label keeps the branch.
  assert.doesNotMatch(source, /className="sidebar-project-tree-branch"/);
  assert.match(source, /const rowTitle = branchSubtitle \? `\$\{group\.projectRoot\} · \$\{branchSubtitle\}` : group\.projectRoot/);
  assert.match(source, /aria-label=\{`\$\{displayName\} · \$\{rowTitle\}`\}/);
  assert.doesNotMatch(source, /title=\{rowTitle\}/);
});

test("project header keeps its actions hover-only and no separate chevron", async () => {
  const css = (await readFile(new URL("../app/native-theme.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  // The folder glyph already shows open / closed; a chevron would repeat it.
  assert.doesNotMatch(source, /sidebar-project-tree-chevron/);
  assert.match(source, /aria-expanded=\{!isCollapsed\}/);
  assert.match(css, /\.sidebar-project-tree-row-actions \{[^}]*opacity: 0;[^}]*pointer-events: none;/);
  assert.match(css, /\.sidebar-project-tree-row\.is-menu-open \.sidebar-project-tree-row-actions/);
  assert.match(css, /@media \(hover: none\) \{[^@]*\.sidebar-project-tree-row-actions \{\s*opacity: 1;/);
});

test("Projects header actions stay hover-only", async () => {
  const css = await readFile(new URL("../app/native-theme.css", import.meta.url), "utf8");
  assert.match(css, /\.sidebar-project-tree-tools \{[^}]*opacity: 0;[^}]*pointer-events: none;/);
  assert.match(css, /\.sidebar-project-tree-header:hover \.sidebar-project-tree-tools,/);
  assert.match(css, /\.sidebar-project-tree-header\.is-menu-open \.sidebar-project-tree-tools,/);
  assert.match(css, /\.sidebar-project-tree-header:focus-within \.sidebar-project-tree-tools \{\s*opacity: 1;\s*pointer-events: auto;/);
  assert.match(css, /@media \(hover: none\) \{[^@]*\.sidebar-project-tree-tools \{\s*opacity: 1;\s*pointer-events: auto;/);
});

test("folded projects persist across reloads", () => {
  assert.match(source, /getPrefJson<unknown>\(APP_PREF_KEYS\.collapsedProjects\)/);
  assert.match(source, /setPrefJson\(APP_PREF_KEYS\.collapsedProjects, \[\.\.\.collapsedProjects\]\)/);
  // Collapse/expand-all operate on the visible project groups.
  assert.match(source, /const canCollapseAllProjects = activeProjects\.some\(\(group\) => !collapsedProjects\.has\(group\.projectRoot\)\)/);
  assert.match(source, /const canExpandAllProjects = activeProjects\.some\(\(group\) => collapsedProjects\.has\(group\.projectRoot\)\)/);
  assert.match(source, /setCollapsedProjects\(new Set\(activeProjectRoots\)\)/);
  assert.match(source, /setCollapsedProjects\(new Set\(\)\)/);
});

test("show more reveals five sessions at a time and a project toggle resets it", () => {
  assert.match(source, /getPrefJson<unknown>\(APP_PREF_KEYS\.expandedProjects\)/);
  assert.match(source, /setPrefJson\(APP_PREF_KEYS\.expandedProjects, projectSessionPages\)/);
  assert.match(source, /const visibleSessionLimit = MAX_VISIBLE_PROJECT_SESSIONS \* \(extraPages \+ 1\)/);
  assert.match(
    source,
    /\[group\.projectRoot\]: \(prev\[group\.projectRoot\] \?\? 0\) \+ 1/,
  );
  assert.match(
    source,
    /count: Math\.min\(MAX_VISIBLE_PROJECT_SESSIONS, hiddenSessionCount\)/,
  );
  // Reopening a project starts from its latest five sessions again.
  assert.match(source, /setProjectSessionPages\(\(prev\) => \{[\s\S]*?delete next\[group\.projectRoot\]/);
  // Legacy arrays meant "expanded everything"; migrate them to one extra page.
  assert.match(source, /Array\.isArray\(stored\)[\s\S]*?\.map\(\(root\) => \[root, 1\]\)/);
});

test("Projects pane chooses between grouped and chronological views", () => {
  // The old Recent section is replaced by a persisted display mode.
  assert.doesNotMatch(source, /recent-sessions|sidebar-recent-section|hasTodaySessions|recentSessions/);
  assert.match(source, /const \[projectViewMode, setProjectViewMode\] = useState<ProjectViewMode>\(loadProjectViewMode\)/);
  assert.match(source, /setPref\(APP_PREF_KEYS\.projectViewMode, mode\)/);
  assert.match(
    source,
    /projectViewMode === "timeline"\s*\? renderTimeline\(\)\s*: regularProjects\.map\(\(group\) => renderProjectGroup\(group\)\)/,
  );
});

test("the chronological view lists session families by activity with project labels", () => {
  assert.match(source, /const timelineFamilies = projectViewMode === "timeline"/);
  assert.match(source, /sessionFamilies\.filter\(\(family\) =>/);
  assert.match(source, /\.sort\(\(a, b\) => b\.root\.modified\.localeCompare\(a\.root\.modified\)\)/);
  assert.match(source, /buildSessionTree\(\[family\.root, \.\.\.family\.subagents\]\)/);
  assert.match(source, /className="sidebar-project-timeline"/);
  assert.match(source, /subtitle=\{projectName\}/);
});

test("the Projects menu keeps grouped/timeline choices and collapse controls", async () => {
  const menuSource = await readFile(new URL("./ProjectViewMenu.tsx", import.meta.url), "utf8");
  assert.match(menuSource, /role="menuitemradio"/);
  assert.match(menuSource, /sidebar\.projectViewGrouped/);
  assert.match(menuSource, /sidebar\.projectViewTimeline/);
  assert.match(menuSource, /sidebar\.collapseAllProjects/);
  assert.match(menuSource, /sidebar\.expandAllProjects/);
  assert.match(source, /canUseNativeMenu\(\)[\s\S]*?showNativeMenu\(entries, menuPointBelow\(anchor, "right"\)\)/);
});

test("the row menu shows the compaction count only when the session was compacted", () => {
  assert.match(
    sessionItemSource,
    /\{\(session\.compactionCount \?\? 0\) > 0 && \(\s*<div>\{t\("sidebar\.compactionCount", \{ count: session\.compactionCount \?\? 0 \}\)\}<\/div>/,
  );
});

test("a project's sessions can be pinned to the top of it, kept by the server (S2, #272)", () => {
  assert.match(source, /const pinnedSessions = uiFlags\.pinned;/);
  assert.match(source, /pinned: pinnedSessions\.has\(id\),\s*onTogglePin: \(\) => toggleSessionPin\(id\),/);
  assert.match(source, /const groupTree = pinnedFirst\(unarchivedGroupTree, \(node\) => pinnedSessions\.has\(node\.session\.id\)\);/);
  // The native menu and the DOM menu both offer it, and the row shows the pin.
  assert.match(source, /\.\.\.\(pin\s*\? \[\{ label: t\(pin\.pinned \? "sidebar\.unpinChat" : "sidebar\.pinChat"\), onSelect: pin\.onTogglePin \}\]/);
  assert.match(source, /\{pin\?\.pinned && \(\s*<svg className="session-item-pin"/);
});

test("pinned projects have their own fold and count above regular projects, including in timeline mode", () => {
  assert.ok(source.includes("const pinnedGroups = activeProjects.filter((group) => pinnedProjects.has(group.projectRoot))"));
  assert.ok(source.includes("const regularProjects = activeProjects.filter((group) => !pinnedProjects.has(group.projectRoot))"));
  assert.ok(source.includes("const pinnedSectionFolded = !trimmedSessionQuery && pinnedSectionCollapsed"));
  assert.match(source, /pinnedGroups\.length > 0 && \([\s\S]*?sidebar\.pinnedProjects[\s\S]*?\{pinnedGroups\.length\}[\s\S]*?!pinnedSectionFolded && pinnedGroups\.map[\s\S]*?sidebar\.projects"/);
  assert.ok(source.includes("!pinnedProjects.has(family.root.projectRoot || family.root.cwd)"));
});

test("projects can be pinned above the others from both project menus (S2)", async () => {
  assert.match(source, /const pinnedProjects = uiFlags\.projects;/);
  assert.match(source, /action: "pin-project", projectKey: key, root, pinned: !uiFlags\.projects\.has\(root\)/);
  assert.match(source, /const activeProjects = pinnedFirst\(\s*allProjects\.filter\(\(group\) => !archivedProjectRoots\.has\(group\.projectRoot\)\),\s*\(group\) => pinnedProjects\.has\(group\.projectRoot\),\s*\);/);
  const nativeMenu = source.slice(source.indexOf("const showNativeProjectMenu = useCallback"));
  assert.match(nativeMenu.slice(0, 4000), /sidebar\.unpinProject" : "sidebar\.pinProject"/);
  assert.match(source, /pinned=\{pinnedProjects\.has\(projectMenu\.root\)\}/);
  const menu = (await readFile(new URL("./ProjectContextMenu.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  assert.match(menu, /t\(pinned \? "sidebar\.unpinProject" : "sidebar\.pinProject"\)/);
});

test("a project's sessions can all be deleted, keeping the running ones (S6)", async () => {
  const helper = source.slice(source.indexOf("const projectSessionsToDelete = useCallback"), source.indexOf("const restoreProject = useCallback"));
  // Subagent runs go with their parent; scheduled runs and chats are not the project's list.
  assert.match(helper, /session\.relation\?\.kind === "subagent" \|\| session\.relation\?\.kind === "scheduled"/);
  assert.match(helper, /if \(runningSessionIds\.has\(session\.id\)\) kept \+= 1;\s*else ids\.push\(session\.id\);/);
  // One by one through the session delete route, then the list reloads.
  assert.match(helper, /for \(const id of target\.ids\)[\s\S]*?fetch\(`\/api\/sessions\/\$\{encodeURIComponent\(id\)\}`, \{ method: "DELETE" \}\)/);
  assert.match(helper, /void loadSessions\(\);/);
  // A confirmation first, naming the running sessions it keeps.
  assert.match(source, /title=\{t\("sidebar\.deleteProjectSessionsHeading", \{ name: projectSessionsDelete\.name \}\)\}/);
  assert.match(source, /t\("sidebar\.deleteProjectSessionsRunning", \{ count: projectSessionsDelete\.kept \}\)/);
  const nativeMenu = source.slice(source.indexOf("const showNativeProjectMenu = useCallback"));
  assert.match(nativeMenu.slice(0, 4000), /onSelect: \(\) => requestProjectSessionsDelete\(projectRoot\)/);
  assert.match(source, /deleteSessionsCount=\{projectSessionsToDelete\(projectMenu\.root\)\.ids\.length\}/);
});

test("a project session's row menus offer Fork, which opens the copy (S4)", () => {
  const fork = source.slice(source.indexOf("const forkSession = useCallback"), source.indexOf("const restoreProject = useCallback"));
  assert.match(fork, /fetch\(`\/api\/sessions\/\$\{encodeURIComponent\(source\.id\)\}\/fork`, \{\s*method: "POST",/);
  assert.match(fork, /forkFailureMessage\(data\.code, /);
  assert.match(fork, /handleSelectSessionFromList\(forked\);/);
  // Project rows only (chats own a folder), and only a family's top row.
  assert.equal((source.match(/onFork=\{forkSession\}/g) ?? []).length, 3);
  assert.match(source, /onFork=\{depth === 0 \? onFork : undefined\}/);
  assert.match(sessionItemSource, /\.\.\.\(onFork \? \[\{ label: t\("sidebar\.fork"\), onSelect: \(\) => onFork\(session\) \}\] : \[\]\),/);
  assert.match(sessionItemSource, /onClick=\{\(\) => \{ setMenuOpen\(false\); onFork\(session\); \}\}/);
});
