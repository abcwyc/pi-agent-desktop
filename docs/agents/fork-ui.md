# Layout, settings and client behavior — fork notes

## Terminal appearance

`LazyTerminalPanel` caches the imported component and renders it synchronously after
idle preloading. Do not wrap it in `next/dynamic`: a separate React.lazy instance
still suspends on first mount and can add a 300ms fallback throttle even with cached
chunks. Preloading must only load code, never start a PTY. Terminal height follows
its workspace container, not the viewport.

TerminalPanel reads workbench surface, text, selection and semantic ANSI colors through
`lib/terminal-theme.ts`; its surrounding styles live in `app/native-theme.css`.
Root theme/background changes update xterm options in place, preserving the PTY,
scrollback and input. Minimum contrast is 4.5; light mode does not retain dark-only ANSI colors.
Run `node e2e/terminal-theme.mjs` for light/dark and narrow-layout regression checks.

## Streaming Markdown

`MarkdownBody` coalesces preprocessing snapshots at 48–96ms, then passes the
existing Pi components and remark/rehype safety pipeline to `StreamingMarkdown`.
The headless `@lobehub/streamdown` engine owns stable block caching, processor
reuse and paced word fades (`realtime`); no Lobe UI theme is imported. Completion,
stop and replacement flush authoritative text. A replaced stream starts a new
queue, and finished/user/history messages use the ordinary static renderer.

Reference links/footnotes, YAML frontmatter, raw HTML and display math keep one
syntax tree (`needsWholeMarkdownDocument`); conservative matches inside fences
also take that path. Reduced-motion users receive the unanimated renderer, with
no reveal backlog. Pi's existing code highlighting and delayed Mermaid/HTML
previews remain in charge; this change does not add streaming code highlighting.

Run `node e2e/streaming-markdown.mjs` for real-browser incremental replay, old vs
new parse-volume measurement, desktop/mobile light/dark snapshots, replacement,
stop, reduced motion, file links, document-wide syntax and HTML sanitization.
The fixture uses local generated content and never contacts a model. Results
and screenshots go to the ignored `test-results/streaming-markdown/` directory.

Fork-owned notes moved out of `AGENTS.md` to keep it short. The upstream doc on the same topic (`docs/agents/*.md` without the `fork-` prefix) may describe the same area in other words; where they disagree, these notes describe this fork. Hard rules that must survive a merge are also listed in `AGENTS.md` under **Hard rules**.

## Image dimension hints in user messages

The SDK appends `[Image: original … displayed at …]` coordinate notes to persisted
image prompts after resizing. `lib/user-image-display.ts` projects a strict trailing
note block (including MIME conversion hints) out of `UserMessageView` display/copy
and new edit drafts, only with attached images (no more distinct hint groups than images).
Exact repeated suffix groups from older edits count once; distinct excess groups
and notes inside unfinished Markdown fences remain untouched.
Edit drafts preserve attachments and do not mutate stored messages or existing model
input. The scanner and live-runtime first-message previews use the same projection;
index format 3 invalidates stale derived previews, never user-assigned names.
Embedded/quoted notes and text-only messages stay visible. Exact manually appended
SDK-shaped suffixes are indistinguishable without upstream metadata.
Tests: `node --test lib/user-image-display.test.mjs components/MessageView.test.mjs lib/session-list-scanner.test.mjs`;
`PLAYWRIGHT_CHANNEL=chrome node e2e/user-image-display.mjs` exercises in-place
optimistic/delivered/history updates, real ChatInput text/attachment admission,
cancel, edit drafts and resend without a model call.
This is a MessageView integration replay, not a full authenticated SSE round trip.

## New-session suggestions (#331)

Only the empty main composer gets `showStarters` from `ChatWindow`. `ComposerStarters` in
`components/NewSessionWelcome.tsx` offers project prompts or general writing prompts (Chats
and the no-tools preset). Picking one fills the current draft, never sends it or changes tool
permissions. Keep the guard against draft changes, IME input and pending image imports; the
usual editor effects handle sizing and persistence. The wave and suggestions yield to a phone
keyboard. Run `E2E_BROWSER_CHANNEL=chrome node e2e/composer-starters.mjs` with installed Chrome.

## Composer input history (↑)

`lib/composer-history.ts` builds the ↑ menu from the transcript. Each entry keeps
the prompt text **and** its images, so selecting an earlier image question
restores the attachments instead of dropping them. It reuses the same image-note
projection as the message bubble, so an SDK resize note never returns as typed
text, and image-only prompts appear (labelled by image count). Selection follows
the same admission rule as history editing: a non-empty draft or pending
attachment is left untouched. Chat file chips come back through
`splitMessageForComposer`. Tests: `node --test lib/composer-history.test.mjs`.

## Composer clearing and history-edit admission

`ChatInput.replaceMessage()` returns whether it actually restored history. A
nonempty draft, attached files/images or pending image processing refuses the
replacement; `useAgentSession` sets edit state only on success. Refusal produces
one coalesced 3-second warning (including during exit animation); unrelated
notices keep their 5-second default and hover/focus pause behavior.

The explicit clear button calls the existing draft/text/attachment cleanup and
`onClearDraft` to leave history-edit mode. It does not send, stop the agent, remove
history or modify the outbox. A clear-generation guard rejects late attachment
read/conversion results and revokes discarded image preview URLs. Cancel remains
a separate, non-destructive action that only leaves history-edit mode.

## Conversation find

`ConversationFind` is mounted by `ChatWindow`. Ctrl+F / Cmd+F searches the current
conversation's loaded, expanded text (not the sidebar, composer or file panel).
Opening reveals the loaded render window; older server pages are requested explicitly
with “Load earlier messages”, idle-only through the existing guarded `loadContext`.
Collapsed process content is not silently expanded or advertised as searched.
Literal case-insensitive DOM ranges use CSS Custom Highlights, never DOM text replacement,
so React, syntax highlighting and streaming remain intact. Enter / Shift+Enter cycle
matches; Escape closes without aborting the agent and restores focus. DOM refreshes
preserve the active range where possible (otherwise clamp its index), update counts
without scrolling, and only explicit navigation or query edits move the viewport.
Text traversal preserves document order and treats block elements, line breaks and
excluded controls as boundaries while allowing matches across inline formatting.
Session/leaf changes clear search; inert/hidden conversations never intercept find;
modal dialogs and focused file workspaces retain their own keys.
Run `node e2e/conversation-find.mjs` (or `PLAYWRIGHT_CHANNEL=chrome` for installed Chrome)
for real-component light/dark, narrow-width, keyboard, history and streaming checks.

## Conversation navigation
ConversationNavigator 仅在右侧工作面板关闭、对话滚动区宽度至少 1024px，且正文左边距至少 64px 时显示。
沿用 ResizeObserver 同时观察滚动区和实际正文列，因此侧栏缩放、窗口变化和正文宽度设置都会重新判断；
不可仅用窗口媒体查询推测可用空间。隐藏时移除导航及其键盘入口，并清理悬停预览，恢复显示时不主动滚动正文。
`node e2e/conversation-navigator.mjs` 覆盖真实导航组件的几何、面板开关、正文宽度及键盘交互。

## Touch affordances

Sidebar and topbar menus are placed from their measured size, never from a
guessed height: `lib/menu-placement.ts` flips a menu above its anchor when the
space below cannot hold it and keeps it inside the viewport, and
`hooks/useMenuPlacement.ts` applies that before the browser paints. A row near
the bottom of the window must not push its last entry (delete, remove project)
under the window edge. `node e2e/sidebar-menu-placement.mjs` covers the session
and project menus in both themes and languages.

The session-row more action reserves a 28px hit area. Its 20px painted highlight
is inset by the shared 4px choice gap on all sides, with the same 4px clearance
to the row's trailing edge. Keep the row/slot/button dimensions in CSS; do not
restore the old 24px inline slot and separate 7px row padding. The glyph and
highlight share a center in hover, keyboard-focus and open-menu states.

Session deletion uses the shared `ChatConfirmDialog`; do not swap the 28px session
row for inline Delete/Cancel buttons. Keep the row and title visible, show the full
name separately from the consequence, and use the shared neutral/soft-danger actions
with an 8px gap. Menu and Delete-key entry points share this confirmation, including
the optional chat-folder checkbox; Shift+click retains its existing bypass. Keep the
dialog open while deleting, with local errors and retry, and restore row focus on cancel.

Session rows render the "…" action menu when `(hovered || touchMode)` — `touchMode` is a post-mount `matchMedia("(hover: none)")` check, so hover styling is untouched on desktop and rename/delete stay reachable on touch. The composer's single circular action shows Stop while a run is active and the draft is empty; typing switches it to queued Send, including on narrow screens. Escape remains available to stop while drafting. Rename/delete failures use the global shell notice shelf (`appNotify.error` with `sidebar.renameFailed` / `sidebar.deleteFailed`) instead of being swallowed.
Message-row copy/edit/fork actions use CSS hover/focus-within reveal instead of JS hover state, and are always visible under `(hover: none)`. They must remain pointer-enabled when focused so keyboard tabbing does not land on invisible controls.
While a session runs, in-session "Edit from here" stays visible but disabled with the Esc hint; fork stays available because it copies to an independent file.

## Global operation notices
Persistent operations use `persistent: true` and replace their progress notice with
`updateAppNotice` when they settle. An update cannot revive a dismissed notice;
success resets the normal expiry deadline, while actionable errors remain visible.
Generate title uses this shelf after its menu closes, including a Models shortcut
for failures. Retry reuses the operation's notice and clears the old error action.
The shelf starts below the 48px toolbar with a 12px gap and sits below menus and
dialogs, so notices cannot block retry or window controls. Its surface uses the
shared radius, spacing and semantic colors in both themes.

`lib/notification-store.ts` and `components/AppNoticeShelf.tsx` own cross-surface shell notices (`appNotify.info/success/warning/error`). They queue and expire automatically, but a notice with an action stays until dismissed so the action cannot vanish. Keep errors beside the affected control when position carries meaning; use the shelf when the action comes from a global surface such as the sidebar or workspace shell. Do not claim Undo in one of these notices unless the data path really restores the original state — session DELETE currently unlinks files and cascades subagents, so it has no safe client-side undo.

## Keyboard shortcuts
`hooks/useKeyboardShortcuts.ts` owns app-level shortcuts. Cmd/Ctrl+\ closes the right workspace (never bare `\`), Cmd/Ctrl+/ opens the shortcut reference dialog, Cmd/Ctrl+B toggles the sidebar, and Cmd/Ctrl+L focuses the composer. Browser-reserved variants may not fire in the web build; the desktop shell receives them. Help must not layer over Settings or let another global shortcut fire through it: pass the other callbacks as `undefined` while it is open, then focus the dialog, capture Escape (so closing it does not also stop a run), and keep Tab inside the dialog.
The sidebar project tree nests only subagent runs and side chats under the session that started them (`buildSessionTree()` in `lib/sidebar-session-nodes.ts`); a fork (`relation.kind: "fork"`) is a row of its own beside its source, with the fork glyph and "Forked from …" in its tooltip, so it keeps its own pin / archive / Fork menu and is never hidden by folding its source. A fork's own subagents nest under the fork. Children start folded: the row's toggle shows their count, the folded row still carries their running and selected state, and the ids of rows the user unfolded live in localStorage (`pi-web:expanded-subagent-rows`, newest 300; `lib/sidebar-subagent-expansion.ts`, read through `useSyncExternalStore` so the first render matches the server's all-folded HTML). A selected child unfolds the rows above it (#237).

The sidebar project tree is a keyboard `tree`: rows move focus with Up/Down/Home/End, project and subagent groups expand/collapse with Right/Left, Enter/Space activates, F2 starts rename, and Delete opens the same shared confirmation dialog as the row menu. Roving-tabindex extraction is intentionally not used yet because timeline rows and future non-session tree rows still need one shared focus model.

## Projects pane views
The Projects header's hover-only `…` menu switches between `grouped` (project rows with nested session families) and `timeline` (all top-level session families sorted by the root session's `modified` time, with each row's project name after the title). The choice persists in `APP_PREF_KEYS.projectViewMode`. Collapse/expand-all remain grouped-view actions; switching modes never rewrites the stored `collapsedProjects` set. The old Recent section is intentionally gone — the timeline replaces it. Desktop uses `showNativeMenu` check items, while the web build renders `ProjectViewMenu` as a DOM popover. In grouped view, "Show more" reveals five additional session rows per click; collapsing and reopening a project clears that page state so it starts from the latest five (`APP_PREF_KEYS.expandedProjects` stores root → extra pages).

## Projects section fold and count

The Projects heading shows the number of active project groups, not the session
count and not archived projects. Its button folds both the active list (including
the timeline view) and the Archive group. This section preference is independent
of per-project folds, per-session archives and the Archive group's own state.
`APP_PREF_KEYS.collapsedProjectsSection` is read with the same server-safe
`useSyncExternalStore` pattern as Chats; restoring a stored fold must not change
the initial hydration markup. The store keeps an in-memory snapshot after the
first read and updates it before writing, so quota/private-mode failures still
let the button fold for the session. Searching temporarily reveals the section
and its archived matches without changing the stored preference. The add/menu controls
remain available while folded and reuse the existing header styling.

## Project archive
A project row's menu (its `…` or a right-click on the row) offers "Move to archive"; the project leaves the list for the Archive group at the bottom of the Projects pane (`components/ArchivedProjectsSection.tsx`), folded by default (`APP_PREF_KEYS.archiveExpanded`). The archive is the old "Remove project" set, keyed by project root (so all worktrees go together), held by the `lib/archived-projects.ts` store that both `SessionSidebar` and `AppShell` read; it persists as `archivedProjects` in the server's session UI state (see "Where pins and archive live" below). Archived projects unfold to show their sessions, which stay readable and can be continued, but there is no new session in one: the row has no `+`, and every new-session entry point (sidebar "New session", the row `+`, Ctrl+Alt+N, the native app menu) refuses with a notice instead of silently restoring. Restoring is explicit: the archived row's menu ("Restore to projects") or picking the folder again through "Add project" / the composer's folder picker. Archiving the selected project moves the selection to the most recent listed project. Unfolding an archived project never selects it, since selecting a project opens a new-session composer there. A search looks inside the archive and unfolds it.

Single project sessions archive the same way chats do (#200): the session row's menu offers "Archive" / "Unarchive" on top-level sessions, ids are kept in the server's session UI state like every pin and archive flag (below), and an archived session leaves its project's list and the chronological view for a "Show archived (n)" fold at the end of that project. The open session stays listed where it was until the user moves away, a search lists archived sessions in place, and sending to an archived session does not restore it.

## Where pins and archive live (#272)
Pinned and archived sessions and chats, pinned projects and archived projects are kept in `<agentDir>/pi-web-session-state.json` through upstream's `POST /api/sessions/ui-state` and `hooks/useSessionUiState.ts`, never in localStorage. The desktop webview's localStorage belongs to one `127.0.0.1:<port>` origin: `choose_port()` moves to another port whenever the last one is held (an old server still running across an upgrade), and every pin used to vanish with it. Keep it that way; `SessionSidebar.test.mjs` fails on a `setPrefJson(APP_PREF_KEYS.pinned…/archived…)`.
- The fork sidebar keeps its own semantics on top of upstream's state: chats and project sessions share the `sessions` map (keyed by the row's session id), projects are keyed by their root (`pin-project` with `projectKey: root`; an entry another pi-web build keyed differently is matched by its `root`), and an archived session stays archived until unarchived (upstream's "returns on new activity" rule in `lib/session-tree.ts` is not used). Pin and archive exclude each other, as the shared reducer applies them.
- Dragging a project header reorders it inside its band (pinned projects, the others) through upstream's `move-project`, keyed by the root (`lib/project-order.ts`); the list reads `projectOrder`. A drop across bands is refused, and dragging is off during a search. Projects without a saved place come first in their band, by activity. Nothing about the order goes to localStorage.
- Archived projects are a fork field: `archivedProjects: { <root>: { archivedAt, root } }` and the `archive-project` request in `lib/session-ui-state-shared.ts` (at most 1000 entries / 512 KiB, a project that does not fit is not stored). `lib/archived-projects.ts` is fed by the sidebar through `bindArchivedProjects()` and writes through the sidebar's queue, or posts directly while no sidebar is mounted.
- Migration (`lib/session-ui-legacy.ts`): the sidebar reads an older build's keys (`pi-web:pinned-sessions`, `pinned-chats`, `archived-sessions`, `archived-chats`, `pinned-projects`, `archived-projects`) at mount and shows them merged with the server state, so nothing flashes. Once the hook is `synced` it sends them (pins first, then archives, so a row that was both stays archived) and removes the keys only when every write landed; a failure leaves them for the next launch. Another origin's leftover keys migrate again when that origin is used, which can bring back a pin removed elsewhere; losing pins was the worse failure.
- Other windows: the `/api/agent/running/events` frames carry `sessionUiStateRevision` for `noteRevision()`, and a window refetches when it becomes visible.

## Local settings filters (#331)
- `ConfigListFilter` narrows Skills, Plugins, Sub-agents and MCP rows by explicit names only, never paths, URLs, commands, prompt contents or credentials. Plugin discovery and skill installation searches are separate. Selection, profile precedence, MCP notices, totals and detail edits use the unfiltered data.
- While a query is active, group headings show match counts instead of switches and plugin Update all waits for a clear filter. Individual controls retain all existing trust and busy checks. Escape clears a nonempty filter outside IME composition. See `e2e/settings-controls.mjs`.

## Plugins and skills
- `/api/plugins` uses pi's `SettingsManager` + `DefaultPackageManager` for global/project package install, remove, update, enable, and disable. Disabling writes empty `extensions/skills/prompts/themes` arrays for that package entry.
- `/api/skills` uses `DefaultResourceLoader` so settings paths, package skills, and project `.agents/skills` are listed the same way the runtime sees them.
- Skill toggling edits only the `disable-model-invocation` frontmatter key on the target `SKILL.md`; keep that surgical so user formatting survives.
- `/api/skills/install` shells through `npx skills add ... --agent pi`; project installs run with the selected cwd.

## Completion sound
- `hooks/useAudio.ts` stores the toggle in `localStorage` as `pi-sound-enabled` and reuses one `AudioContext`. The switch is in Settings › General (`settings.completionSound`), not the composer row.
- Browser autoplay policy means sound must be unlocked from a user gesture; `ChatInput` calls the unlock hook from interactive controls, and `ChatWindow` plays the tone from `onAgentEnd`.

## Settings dialog: one tab per concern
- The sidebar gear opens Settings directly through `openSettingsAtLastSection`, the same entry used by the keyboard shortcut. First use opens General; subsequent visits restore the last available section. Category navigation lives inside Settings; do not restore an intermediate section menu.
- The settings sections are `general`, `appearance`, `models`, `skills`, `agents`, `plugins`, `mcp` (`SETTINGS_SECTION_VALUES`). Appearance is available without a project and owns mode, background and the custom stylesheet through `AppearanceSettings.tsx`. General keeps language, chat controls, product/version information and the self-hiding desktop window/tray switches (`components/desktop/DesktopAppSection.tsx`). Do not duplicate appearance controls in General or reintroduce the former Desktop tab. `components/AppUpdatesSection.tsx` owns the update check and its chips.
- Navigation (#227): on every desktop platform the sections are a pane on the left under the dialog's title, the content beside it (the header is `display: contents` on the surface's grid). Between 641px and 899px the pane is an icon rail (labels stay as `.settings-section-tab-label`, visually hidden, plus the `title` tooltip); at 640px and below the phone drill-down is unchanged. Windows keeps its Fluent accent bar and caption close, GNOME its round close. The list is one tab stop (`tabIndex` only on the selected row) and arrow keys / Home / End move within it. General's two columns are a container query on `.settings-section-host` (760px of section width), not a viewport breakpoint, since the pane takes 208px. Rules live in `app/native-theme.css`; `app/settings.css` stays upstream's.
- A signed desktop update installs and relaunches the app, so `AppUpdatesSection` reports `busy` up to `SettingsPanel`, which keeps backdrop clicks and Escape from dismissing the dialog mid-upgrade. That is the reason for the `onBusyChange` prop; don't drop it when refactoring the panel.
- `UpdateReminder` opens the panel at `general`, where the update status now lives. `components/fork-extractions.test.mjs` pins that the update/desktop code stays in those fork-owned files instead of being regrouped into `SettingsPanel.tsx`.

### Resource pages and search (#331)

- Keep the seven routes. The prototype’s notifications and permissions are search aliases for the existing completion sound and Chats tool list, not new global policies. Project tools still belong to the composer. The Appearance previews are decorations inside the three real mode radios; System previews the OS preference.
- Resource pages share a desktop introduction and the existing `ConfigSplitView`. Phones use the home descriptions and drill-down instead. Keep the add action before the filter in DOM and tab order. `ConfigSidebarText.summary` sits outside `.config-sidebar-text` so the phone detail title stays the name alone. Show transport only for MCP subtitles, never configuration values, and never index resource subtitles in Settings search.

`SettingsSearch` lives in the desktop caption row or the phone's home list, outside the roving section navigation. Search indexes translated labels and aliases, never form values or credentials. Selecting a result reuses section activation and phone history; match the destination only inside the visible section host after React commits, and focus the row rather than activating a control. `AppCombobox.onPickOption` accepts prefiltered navigation results; omitting it keeps the free-text behavior of worktree completion. `E2E_BROWSER_CHANNEL=chrome node e2e/settings-controls.mjs` checks navigation without calling live services.

## Workspace chrome and conversation (#331)

The topbar uses the available chat column, not window width, to show the project breadcrumb, the catalogue branch and a direct Execution overview toggle. Chats never render project identifiers here. More remains available on small screens. The overview defaults to 360px and has its own resize preference; switching back to a file restores the file workbench width. Keep both in the same viewer slot and only attach the active resizer.

Text answers show the app name, model and available time together. Tool steps keep the existing compact model label. The main composer groups its controls under the editor inside the same card; Send/Stop is still outside the collapsible controls. When the mobile keyboard opens, keep an open model picker reachable and otherwise return Send to the editor row. Check `e2e/execution-overview.mjs`, `e2e/composer-starters.mjs` and `e2e/composer-outbox.mjs`.

## Recent work (#331)

The fresh main composer shows up to three recent session roots below the starters. `SessionSidebar` derives them from its catalogue, the synced archive and the existing running/waiting sets, independently of sidebar search or folds. `recent-work.ts` uses the current project root (including worktrees) or the server's chat identity. Never list scheduled, nested, transient, archived or pending rows. Idle rows show time, not inferred completion. Reuse `handleOpenSession`, never start a prompt.

## Execution overview (#331)

More → Execution overview opens a transient project viewer tab. Never persist it as a file. The portal target must stay empty in AppShell: removing fallback text there can clear the portal's first render. ChatWindow supplies the selected session's existing stream, turn anchors and dialogs, not a second SSE connection. The timer measures local observation only. The latest loaded turn counts results and live top-level calls once per ID; a call with no result or live event is not counted. Only successful `update_plan` calls with a structured `plan` list produce a checklist; the client neither installs a tool nor infers progress from prose. Child rows show direct subagents for the session, not side chats or only those from this turn.

The overview shows the latest settled tool turn’s final answer excerpt (the same answer blocks as chat, not thinking or tool output), measured elapsed time and any recognized test report. Returning to the answer targets its stored entry. Failed and missing calls remain visible outside the collapsed tool log. Only confirmed calls and live events count toward its grouped totals. A finished turn does not establish that the user’s goal succeeded.

Plan segments reflect individual reported steps. File rows use the same successful tool results as the summary; line counts are cumulative tool edits, not net Git changes. A whole-file write counts its content. Opening a file reuses the existing Diff viewer and, for settled turns, the summary's review state.

Run `E2E_BROWSER_CHANNEL=chrome node e2e/execution-overview.mjs` against the running dev server; the browser intercepts API requests and uses synthetic sessions.

## Per-turn summaries and review (#331)

The workspace pages (`TasksView`, `ScheduledView` and `ArtifactsView`) keep list state separate from runtime state: task and schedule filters only narrow rendered rows, run history refreshes supersede pagination responses, and artifact search/filter reloads never change preview sandbox rules. Tasks expose waiting/running/recent status with stopped and failed outcomes, Scheduled exposes task and loaded-run filters with retryable history, and Artifacts keeps selected previews visible with an outside-results notice and a reset action. `e2e/workspace-pages.mjs` covers 1280px (light, zh-CN), 390px (dark, en) and 320px (dark, zh-TW).

`ChatWindow` renders `tasks/TurnSummary` under each fully loaded project turn with tool activity and a persisted terminal assistant entry. Reconstruct cards from the loaded branch using `getTurnAnchors`; a busy tail suppresses only its own card. Never append synthetic summary entries to the session. The execution overview reads only the last anchor, not the last available summary. A single session/entry key owns the viewer review bar even when multiple turns edited the same file. Count confirmed results separately from proposals, sum only recorded assistant model costs (unknown for missing or zero pricing), and measure only from a stored user timestamp to the last request time plus its recorded duration. Stop, errors and truncation are not a successful completion. `extractTurnWrittenFiles` receives only this turn's calls and final results. The review defaults to recorded writes, replacements and applied patches in call order. The workspace toggle loads current Git diffs on demand, which may include edits from other turns. File titles open the existing viewer with its normal source fallback and file authorization. Manual checks belong to the mounted session and final entry only, not a persisted approval of any version of the file.

The test metric shows the latest recognized Node, Jest, Vitest, pytest, Go JSON or Rust report. A report requires a matched bash invocation and consistent counts. Keep attempts separate; no recognized report does not mean tests were skipped. Do not display command arguments or raw logs in the summary.

## Topbar, chat column, and right panel — who contains whom
Upstream segment D (0e36743) restructured `AppShell.tsx`'s main region in ways this fork's layout cannot survive; all three are pinned by `components/AppShell.right-panel-row.test.mjs`:

1. The "Center: chat" column must contain BOTH the topbar's chat content AND the chat wrapper. A merge variant closed the column right after the topbar, making the chat wrapper a second `flex: 1` row child — the viewport split 50/50 between an empty topbar-only column and the chat ("huge blank middle column, chat clipped at the right edge").
2. The right-panel toggle/backdrop/resizer/panel block must be inside the row, not after its close: as flex-**column** children of `.app-shell` the closed panel's content height still stole vertical space (`height: 432px` at `width: 0`), floating the composer.
3. Since 2026-09-24 the topbar sits inside a main column that follows the sidebar as a child of the outer row: `.app-shell` (column) → offline banner → outer row → [backdrop, sidebar (full height), sidebar handle, main column → [topbar, inner row → [center chat]], panel block]. The sidebar runs the full window height (its header hosts the macOS traffic lights via `session-sidebar-header--mac-inset`), and the topbar spans only the center column. Since 2026-10-14 the file panel block is a full-height sibling of the main column, drawn as an inset card (`--right-panel-gutter`, rules at the end of `app/native-theme.css`) that reaches the window top, like Claude Desktop's side panel; the card is one plain surface (no horizontal rules, the file tree white on its left, a × close in its header) on a canvas the topbar no longer tints or underlines, and its header row is a window drag region. `WindowControls` render in the topbar while the panel is closed and in the panel's header row while it is open, so they stay at the window's top-right corner. There is deliberately no `paddingLeft: sidebarResizer.width` on the topbar anymore — that was the old full-width-topbar hack that left a blank strip above the sidebar; re-adding it on a merge regresses the layout. `app-topbar--mac-inset` (72px) is only for the sidebar-closed/mobile case where the traffic lights land on the topbar itself.

The center column is [`.center-content` (chat and the pages covering it), `TerminalDock`]. The dock must stay inside it, so it spans the chat only and the right panel keeps its full height; `AppShell.terminal.test.mjs` pins the order. How terminals move between the dock and the right panel without remounting is in [terminal.md](../terminal.md#position).

The topbar renders exactly ONE toolbar group (`app-topbar-actions`: history/branches/more), pushed to the right edge by `margin-left: auto` — right-aligned since 2026-09-24 (a user request; an earlier experiment had it left of the title via `order: -1`, removed). The inline session-stats button (`renderSessionStatsButton`, ↑in ↓out ↻cache $cost) was removed the same day — session info opens from the More menu entry instead; `sessionStats`/`contextUsage` state stays (auto-name guards + More-menu labels). Segment D also left a second desktop group (`renderChatToolbarActions(false)` — history/generate-title/system/tools) next to it; the duplicate is removed, its unique entries (Sub-agents, Tools) live in the More menu via `handleSystemInfoToggle` (keeping the lazy dormant-session start), and its generate-title guards (persisted-stats counting + `selectedSession.transient` check) were merged into the group-A button — pinned by `AppShell.auto-name.test.mjs`. JSX indentation in AppShell.tsx is unreliable; verify structure with the TS AST or the DOM, not by counting whitespace. `fileContentBlock()` in `AppShell.file-viewer-state.test.mjs` slices source by the panel's closing-div sequence — keep in sync.
# 本地定制与桌面上游同步

单选菜单（Config、推理级别、模型、表单选择与项目/分支/worktree）与设置导航共用左侧蓝色短条和选中底色，不使用对号。默认值星标保持独立：空心星直接可点，保存成功后显示点亮的实心星，无底色、边框或阴影；保存时菜单保持打开。保留键盘焦点提示与 4px 行间距。

选项几何统一由 `app/native-theme.css` 的 `--choice-*` 定义：设置导航基准的 8px 内边距和 5px 行圆角，Config 基准的 4px 行间距。弹层内层滚动容器 `.app-menu-list` 不额外增加 padding；不得为 Config、推理或模型各自叠加一层边距。`e2e/option-controls.mjs` 测量真实设置页与各类弹层的选项边界，而非仅检查 CSS 声明。

同步桌面上游时遵循 [同步流程](../fork-sync.zh-CN.md)。统一选项菜单、4px 行间距、
独立 Config 入口、发送按钮与输入框底部圆角同心、顶部操作靠右，以及运行时 home
解析必须保留；拆出的上游组件要接入这些规则，不能用旧组件替换上游功能。

## 输入框单按钮与待发送队列

- 输入框只保留一个圆形主操作：空闲时发送；运行中且草稿为空时停止（方块）；运行中有文字或附件时，点击或发送快捷键都加入“完成后发送”队列。不要重新引入 Steer / Follow-up 双按钮或底栏重复的 Stop。
- `ComposerOutbox` 把待发送消息贴在输入框上沿；每条消息支持立即发送、取回编辑、删除。窄窗口操作使用图标和完整无障碍标签，触屏点击范围至少 44px；不使用彩色描边区分队列模式。
- 立即发送通过 SDK prompt admission 的 `steer` 在下一个可接收指令的时机引导当前任务，不承诺强制中断正在进行的工具调用。编辑通过 `restoreSubmission` 合并到原会话草稿，保留已有输入与图片。
- 验证：`node e2e/composer-outbox.mjs`，覆盖深浅色、1280/390/320 宽度、换行同心圆角、排队/编辑/删除/引导、页面刷新及停止后的队列状态。


## 外观与背景

外观页的 `FontSettings` 分别选择界面与代码字体；常用字体通过共享 `AppSelect` 选择，
自定义名称显式应用，恢复默认时移除界面设置的覆盖，让原有 `custom.css` 重新接管。
`useFonts` 在 AppShell 生命周期中恢复配置、即时应用并串行保存到
`pi-web/settings.json` 的 `fonts`，旧读取不能覆盖新选择；失败保留本地预览并提供重试。
`FONT_INIT_SCRIPT` 只从本地缓存恢复首屏，服务器选择负责跨端口恢复。
界面字体同时覆盖标题，代码字体更新已有 xterm 的字体与尺寸，不重建终端会话。
默认字体栈保留上游的原生等宽字体优先级和中文回退；通过 `--font-*-default`
接入字体选择器，恢复默认时同时恢复上游的字体顺序。
字体名称为单个本机 family，不下载字体，不改写用户样式表。
桌面外观页通过 `listInstalledFontsNative()` 和受桌面进程 token 保护的 `/api/desktop/fonts`
读取本机字体；Windows 使用系统字体集合及其本地化名称，macOS 使用 system_profiler，Linux 使用 fontconfig。
两种字体选择器沿用 AppSelect 的菜单、键盘导航和间距，读取失败保留手动输入并提供重试。
字体为默认值时隐藏恢复按钮，改动后显示可用的恢复操作；标题行保留高度。
字体保存状态仅供读屏播报，不插入可见行挤动布局；错误仍显示并可重试。
嵌入设置的配置面板与侧栏共用 `--surface-elevated`，与常规/外观内容底色一致，控件和选中态仍使用各自 token。
设置行的 `.settings-option-action` 使用 `align-self: center`，与多行说明整体居中。
终端说明与 Shell 工具一致，使用标题与选项之间的 `.settings-general-description`，不放进选项卡片。
回归：`node e2e/fonts.mjs` 覆盖真实设置页、即时预览、保存/恢复、错误、菜单及按钮几何。

外观页只提供明暗模式，没有背景选择；侧栏、窗口和设置外框是同一个中性纯色（`--canvas-background`），
强调色用 CSS `AccentColor` 跟随系统。`THEME_INIT_SCRIPT` 先使用浏览器缓存避免刷新闪烁。相关回归：`node e2e/appearance.mjs`。

## 设置选项细节

`ConfigSidebarList` 与 `.config-sidebar-group` 都按共享 `--choice-*` 留距；模型供应商的
子项容器同样使用 `.config-sidebar-group`，不能重新引入零间距或行内 margin。
分段控件共用 `--segment-*`，内衬和按钮间隔都引用设置行间距的 4px（5px 内圆角、9px 外圆角），涵盖明暗、语言、
发送快捷键、Diff 和作用域。选中状态在鼠标悬停自身或相邻项时必须保持；键盘焦点与禁用语义保留。
文件与 Artifact 的预览／源码切换也使用这套分段控件参数，工具定义列表同样保持 4px 行间距。
`node e2e/settings-controls.mjs` 测量真实设置组件，不只断言 CSS 字符串。

输入框加号沿第一行文字居中；SVG、占位文字和实际文字用同一行高计算。加号不是字符，
不能用字形基线偏移来补偿；多行仍保留右下发送按钮的同心几何。几何回归覆盖全部字号范围。
