"use client";
import { registerAbortHandler } from "@/hooks/useKeyboardShortcuts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { UnavailableWorkspaceNotice } from "@/lib/workspace-availability";
import type { AgentMessage, AssistantContentBlock, AssistantMessage, BashExecutionMessage, BlockingExtensionUiRequest, ExtensionUiRequest, LeafChangeOptions, SessionInfo, SessionTreeNode, SessionWorkspaceKind, ToolResultMessage } from "@/lib/types";
import type { FileLinkTarget } from "@/lib/file-links";
import { normalizeCustomPanelLines } from "@/lib/ansi";
import { asBracketedPaste, toTerminalKeyData } from "@/lib/terminal-input";
import { isHiddenRelation, SIDE_BOUNDARY_MESSAGE_TYPE } from "@/lib/session-family";
import { EXTENSION_DIALOG_BASE_WIDTH, fitExtensionDialogWidth } from "@/lib/extension-dialog-fit";
import { countToolCallBlocks, getAssistantErrorMessage, getDisplayableAssistantBlocks, hasAssistantAnswer, getTurnAnchors, hasTurnRef, isAssistantTruncated, splitFinalAssistantBlocks } from "@/lib/message-display";
import { buildComposerHistory } from "@/lib/composer-history";
import { ConversationFind } from "./ConversationFind";
import { extractTurnWrittenFiles, type WrittenFile } from "@/lib/turn-written-files";
import { buildQuotedSelection } from "@/lib/quoted-selection";
import { MessageView } from "./MessageView";
import { ToolStepGroup } from "./ToolStepGroup";
import { useProcessThinking } from "@/hooks/useProcessThinking";
import { groupToolSteps, stepKind, summarizeToolSteps } from "@/lib/tool-step-groups";
import { useReportDesktopReady } from "./desktop";
import { projectLabel, sessionTitle } from "./tasks/tasks-helpers";
import { MarkdownBody } from "./MarkdownBody";
import { ChatInput, type ChatInputHandle } from "./ChatInput";
import { NewSessionWelcome, RecentSessions } from "./NewSessionWelcome";
import type { RecentWork } from "./recent-work";
import { ConversationNavigator, type ConversationTurnLocation } from "./ConversationNavigator";
import { ExtensionWidgets } from "./ExtensionWidgets";
import { ExtensionStatusLine, formatExtensionStatusLine } from "./ExtensionStatusLine";
import { AnsiText } from "./AnsiText";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { phaseLabel } from "@/lib/chat-phase-label";
import { ExecutionOverview, type ExecutionTarget } from "./tasks/ExecutionOverview";
import { TurnSummary, type ReviewTarget } from "./tasks/TurnSummary";
import { summarizeTurns } from "./tasks/turn-summary";
import { useAgentSession, type AgentEndInfo, type NoticeItem } from "@/hooks/useAgentSession";
import { useDragDrop } from "@/hooks/useDragDrop";
import { useScrollbarVisibility } from "@/hooks/useScrollbarVisibility";
import { useArtifactPublisher } from "@/hooks/useArtifactPublisher";
import type { SessionStatsInfo } from "@/lib/pi-types";
import { importDroppedProjectFiles, partitionChatDroppedFiles } from "@/lib/chat-file-drop";
import { formatAttachmentSize } from "@/lib/chat-attachments";
import type { ToolEntry } from "@/lib/tool-presets";
import { rememberModelSettingsFocus, type SettingsSection } from "@/lib/settings-navigation";
import { findChatScrollAnchor, type ChatScrollPosition } from "@/lib/chat-scroll-position";
import {
  captureScrollDistance,
  getPromptAnchorSpacerHeight,
  getVisibleRenderWindow,
  isScrollAtTail,
  restoreScrollTop,
  VISIBLE_PAGE_SIZE,
} from "@/lib/chat-lazy-load";
import { sessionVisibleCounts } from "@/lib/scroll-memory";
import { isImeComposing } from "@/lib/ime";
import { useChatAccess } from "@/hooks/useChatAccess";
import { ChatShellPrompt } from "./ChatShellPrompt";
import { lastTurnHitChatShellBlock } from "@/lib/chat-shell-block";
import { assignMessageKeys, createMessageKeyTracker } from "@/lib/message-keys";
import { visibleExtensionWidgets } from "@/lib/extension-widgets";

interface Props {
  session: SessionInfo | null;
  onBackToTasks?: () => void;
  workspacePageOpen?: boolean;
  executionTarget?: ExecutionTarget;
  modelSettingsSlot?: HTMLElement | null;
  reviewTarget?: ReviewTarget;
  recentWork?: RecentWork | null;
  workspaceKind?: SessionWorkspaceKind;
  searchTarget?: { sessionId: string; entryId: string; blockIndex?: number } | null;
  onSearchTargetHandled?: (target: { sessionId: string; entryId: string }) => void;
  initialScrollPosition?: ChatScrollPosition | null;
  onScrollPositionChange?: (sessionId: string, position: ChatScrollPosition) => void;
  sessionRunning?: boolean;
  newSessionCwd: string | null;
  newSessionDraftKey: string | null;
  /** A run ended; `aborted` when it was stopped rather than finished. */
  onAgentEnd?: (end: AgentEndInfo) => void;
  onSessionEnded?: (sessionId: string) => void;
  onAttentionNeeded?: (request: BlockingExtensionUiRequest) => void;
  onSessionCreated?: (session: SessionInfo, sourceDraftKey: string) => void;
  onSessionForked?: (newSessionId: string) => void;
  modelsRefreshKey?: number;
  /** The cwd is known to be gone or unusable; the composer explains it and blocks new runs. */
  workspaceUnavailable?: UnavailableWorkspaceNotice | null;
  onRecheckWorkspace?: () => void;
  chatInputRef?: React.RefObject<ChatInputHandle | null>;
  onBranchDataChange?: (tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null, options?: LeafChangeOptions) => void, locked: boolean) => void;
  onSystemPromptChange?: (prompt: string | null) => void;
  onSystemToolsChange?: (tools: ToolEntry[] | null) => void;
  onSystemInfoLoaderChange?: (
    loader: ((kind: "system" | "tools" | "mcp") => Promise<void>) | null,
  ) => void;
  onSessionStatsChange?: (stats: SessionStatsInfo | null) => void;
  onSessionStatsPanelOpen?: () => void;
  /** Opens Settings on a section: a bare `/mcp` that pi's built-in MCP extension owns opens Settings › MCP. */
  onOpenSettings?: (section: SettingsSection) => void;
  onContextUsageChange?: (usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => void;
  onSelectProject?: () => void;
  projectOptions?: string[];
  onProjectChange?: (projectRoot: string) => void;
  onOpenFile?: (filePath: string, target?: FileLinkTarget) => void;
  /** Fired after non-image drops are copied into the session cwd (so the explorer can refresh). */
  onProjectFilesImported?: () => void;
  /** Open the provider/auth configuration modal (offered by the scope-warning banner). */
  onOpenModelsConfig?: () => void;
  onOpenSession?: (sessionId: string) => void;
  /** A right-panel tab (a side chat, C1): the page's global Esc stays with the main chat. */
  panel?: boolean;
  /** C1: a side chat was forked from this chat; the page opens its tab and sends `prompt` there. */
  onSideSession?: (session: SessionInfo, prompt: string | null) => void;
  quoteSelectionEnabled?: boolean;
  conversationNavigatorEnabled?: boolean;
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
  /** Completion sound state + controls, owned by AppShell so tasks finishing in
   *  a non-active workspace can still ring. */
  soundEnabled?: boolean;
  playDoneSound?: () => void;
  unlockAudio?: () => void;
}
// The chat-minimap gutter was removed with the fork's ChatMinimap deletion;
// the overlay keeps the name with zero width so the toast column spans full width.
const CHAT_MINIMAP_WIDTH = 0;
const CHAT_COLUMN_PADDING = "var(--chat-column-padding, 16px)";

function hasFinalAssistantAnswer(message: AgentMessage): boolean {
  if (message.role !== "assistant") return false;
  return getFinalSplit(message as AssistantMessage).answerBlocks.some((block) => (
    block.type === "image" || (block.type === "text" && block.text.trim().length > 0)
  ));
}

function findFinalAssistantIndex(messages: AgentMessage[], userIdx: number, endIdx: number): number {
  for (let candidateIdx = endIdx - 1; candidateIdx > userIdx; candidateIdx--) {
    if (hasFinalAssistantAnswer(messages[candidateIdx])) return candidateIdx;
  }
  for (let candidateIdx = endIdx - 1; candidateIdx > userIdx; candidateIdx--) {
    if (messages[candidateIdx]?.role === "assistant") return candidateIdx;
  }
  return -1;
}

function getUserInputText(message: AgentMessage): string | null {
  if (message.role !== "user") return null;
  if (typeof message.content === "string") {
    const text = message.content.trim();
    return text.length > 0 ? text : null;
  }
  const text = message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
  return text.length > 0 ? text : null;
}

function getAssistantPreviewText(message: AgentMessage): string | null {
  if (message.role !== "assistant") return null;
  const text = getFinalSplit(message as AssistantMessage).answerBlocks
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

function withAssistantBlocks(
  message: AssistantMessage,
  content: AssistantContentBlock[],
  options: { omitUsage?: boolean } = {},
): AssistantMessage {
  const next = { ...message, content };
  if (options.omitUsage) next.usage = undefined;
  return next;
}

interface FinalSplitEntry {
  processBlocks: AssistantContentBlock[];
  answerBlocks: AssistantContentBlock[];
  /** The final assistant entry's process prefix, as rendered inside ProcessDetailsGroup. */
  processMessage: AssistantMessage;
  /** The final answer bubble; also kept for error/truncation notices without answer text. */
  answerMessage: AssistantMessage | null;
}

// Message objects are immutable (any change produces a new object), so the
// split/derived messages can be cached per object. Without this, every render
// hands MessageView freshly-created message objects, defeating its memo and
// re-running markdown + highlighting for already-finished answers on each
// streaming delta.
const finalSplitCache = new WeakMap<AssistantMessage, FinalSplitEntry>();

export function getFinalSplit(message: AssistantMessage): FinalSplitEntry {
  let cached = finalSplitCache.get(message);
  if (!cached) {
    const { processBlocks, answerBlocks } = splitFinalAssistantBlocks(message);
    const answerMessage = answerBlocks.length > 0 || getAssistantErrorMessage(message) || isAssistantTruncated(message)
      ? withAssistantBlocks(message, answerBlocks)
      : null;
    const processEnd = message.content.indexOf(answerBlocks[0]);
    cached = {
      processBlocks,
      answerBlocks,
      // Keep the original prefix so deferred thinking retains its stored block indices.
      processMessage: withAssistantBlocks(message, message.content.slice(0, processEnd < 0 ? undefined : processEnd), { omitUsage: Boolean(answerMessage) }),
      answerMessage,
    };
    finalSplitCache.set(message, cached);
  }
  return cached;
}

interface TurnWrittenFilesEntry {
  turnMessages: AgentMessage[];
  toolResults: Map<string, ToolResultMessage>;
  cwd: string | undefined;
  files: WrittenFile[];
}

// Keyed by the turn's final assistant message; reused while the turn's
// messages, tool results and cwd are unchanged, and while the derived list is
// equal, so MessageView's writtenFiles identity check holds across renders.
const turnWrittenFilesCache = new WeakMap<AssistantMessage, TurnWrittenFilesEntry>();

export function getTurnWrittenFiles(finalAssistant: AssistantMessage, turnMessages: AgentMessage[], toolResults: Map<string, ToolResultMessage>, cwd: string | undefined): WrittenFile[] {
  const cached = turnWrittenFilesCache.get(finalAssistant);
  if (cached && cached.toolResults === toolResults && cached.cwd === cwd
    && cached.turnMessages.length === turnMessages.length
    && cached.turnMessages.every((message, i) => message === turnMessages[i])) {
    return cached.files;
  }
  const turnContent: AssistantContentBlock[] = [];
  for (const message of turnMessages) {
    if (message.role === "assistant") turnContent.push(...((message as AssistantMessage).content ?? []));
  }
  let files = extractTurnWrittenFiles(turnContent, toolResults, cwd);
  if (cached && JSON.stringify(cached.files) === JSON.stringify(files)) files = cached.files;
  turnWrittenFilesCache.set(finalAssistant, { turnMessages, toolResults, cwd, files });
  return files;
}

/** Shows or hides the thinking rows of every turn's working steps (`useProcessThinking`). */
function ProcessThinkingToggle({ t }: { t: (key: string, params?: Record<string, string | number>) => string }) {
  const { show, setShow } = useProcessThinking();
  return (
    <button
      type="button"
      className="process-thinking-toggle"
      aria-pressed={show}
      title={t("chat.processThinkingHint")}
      onClick={() => setShow(!show)}
    >
      {show ? t("chat.hideProcessThinking") : t("chat.showProcessThinking")}
    </button>
  );
}

function ProcessDetailsGroup({ messageCount, toolCallCount, defaultExpanded = false, reveal = false, children, t }: { messageCount: number; toolCallCount: number; defaultExpanded?: boolean; reveal?: boolean; children: ReactNode; t: (key: string, params?: Record<string, string | number>) => string }) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  useLayoutEffect(() => {
    if (reveal) setExpanded(true);
  }, [reveal]);
  const parts = [t("chat.processDetails"), `${messageCount} ${t(messageCount === 1 ? "chat.message" : "chat.messages")}`];
  if (toolCallCount > 0) parts.push(`${toolCallCount} ${t(toolCallCount === 1 ? "chat.toolCall" : "chat.toolCalls")}`);

  return (
    <div className="process-details" style={{ marginBottom: 14 }}>
      <div className="process-details-header">
      <button
        className="process-details-trigger"
        type="button"
        aria-expanded={expanded || reveal}
        onClick={() => setExpanded((v) => !v)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          width: "auto",
          minHeight: 24,
          padding: "2px 0",
          border: "none",
          background: "transparent",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: "var(--fs-caption)",
          textAlign: "left",
        }}
        title={expanded ? t("chat.collapseProcess") : t("chat.expandProcess")}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, transform: expanded ? "rotate(90deg)" : "none", transition: "transform var(--dur-base) var(--ease-native)" }}>
          <polyline points="4 2.5 7.5 6 4 9.5" />
        </svg>
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {parts.join(" · ")}
        </span>
      </button>
      {(expanded || reveal) && <ProcessThinkingToggle t={t} />}
      </div>
      {(expanded || reveal) && (
        <div style={{ marginTop: 8 }}>
          {children}
        </div>
      )}
    </div>
  );
}

export function ChatWindow({ session, onBackToTasks, workspacePageOpen, modelSettingsSlot, executionTarget, reviewTarget, workspaceKind, searchTarget, onSearchTargetHandled, initialScrollPosition, onScrollPositionChange, sessionRunning, newSessionCwd, newSessionDraftKey, onAgentEnd, onSessionEnded, onAttentionNeeded, onSessionCreated, onSessionForked, modelsRefreshKey, workspaceUnavailable, onRecheckWorkspace, chatInputRef, onBranchDataChange, onSystemPromptChange, onSystemToolsChange, onSystemInfoLoaderChange, onSessionStatsChange, onSessionStatsPanelOpen, onOpenSettings, onOpenModelsConfig, onContextUsageChange, onOpenFile, onOpenSession, recentWork, panel = false, onSideSession, onSelectProject, projectOptions, onProjectChange, onProjectFilesImported, quoteSelectionEnabled = true, conversationNavigatorEnabled = true, initialPrompt, onInitialPromptConsumed, soundEnabled = true, playDoneSound = () => {}, unlockAudio }: Props) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const chatOnly = workspaceKind === "chat" || session?.workspaceKind === "chat";
  const messageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const completionNotificationsEnabled = !isHiddenRelation(session?.relation);

  // Wrap onAgentEnd to play the completion sound. This is more reliable than
  // wrapping handleAgentEventRef because useAgentSession overwrites that ref
  // on every render (it syncs the latest callback), which would blow away an
  // externally-installed wrapper after the first re-render.
  const playDoneSoundRef = useRef(playDoneSound);
  playDoneSoundRef.current = playDoneSound;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const extensionDialogShownRef = useRef(false);
  const wrappedOnAgentEnd = useCallback((end: AgentEndInfo) => {
    // A stopped run did not finish anything: no completion sound (pi's `agent_settled.aborted`).
    if (!end.aborted && completionNotificationsEnabled && soundEnabledRef.current) {
      playDoneSoundRef.current();
    }
    onAgentEnd?.(end);
  }, [completionNotificationsEnabled, onAgentEnd]);

  const initialScrollPositionRef = useRef(searchTarget ? null : initialScrollPosition ?? null);
  const [pendingScrollRestore, setPendingScrollRestore] = useState<Extract<ChatScrollPosition, { atBottom: false }> | null>(() => {
    const position = initialScrollPositionRef.current;
    return position && !position.atBottom ? position : null;
  });
  const [restoreAnchorReady, setRestoreAnchorReady] = useState(false);

  const {
    loading, error, messages, activeToolResults, entryIds, historyCursor, hasEarlierMessages, streamState,
    agentRunning, bashRunning, pendingBash, modelNames, modelList, modelError, modelScopeWarnings, modelThinkingLevels, modelThinkingLevelMaps, toolPreset, thinkingLevel,
    retryInfo, contextUsage, forkingEntryId, summarizationRetry,
    isCompacting, compactError, compactNotice, compactResult, displayModel: displayModelValue, modelSwitching, sessionStats,
    slashCommands, slashCommandsLoading, queuedMessages,
    notices, extensionDialog, waitingExtensionDialogCount, extensionCustomUi, waitingExtensionCustomUiCount, extensionStatuses, extensionWidgets, respondToExtensionUi, sendExtensionCustomInput, setNoticePaused,
    isAutoModelSelection,
    isAutoThinkingSelection,
    defaultModel,
    savedDefaultThinkingLevel,
    agentPhase, observedRunStart,
    addNotice,
    isNew,
    editEntryId,
    showScrollToBottom,
    sessionIdRef, scrollContainerRef, messageContentRef,
    lastUserMsgRef, promptAnchorActive,
    branchSummaryPending, handleAbortBranchSummary, routedModel,
    handleSend, handleAbort, handleAbortRetry, startSideChat, handleFork, handleEditContent, cancelEdit, handleModelChange,
    handleCompact, handleSteer, handleFollowUp, handlePromptWithStreamingBehavior, handleAbortCompaction, handleQueuedMessageAction,
    retryLoad,
    dismissModelScopeWarnings,
    handleRecallQueue,
    handleBuiltinSlashCommand,
    handleToolPresetChange, handleChatAccessRebuilt, handleThinkingLevelChange, handleSetDefaultModel, handleSetDefaultThinkingLevel, loadSlashCommands, scrollUserMsgToTop,
    loadContext, activeLeafId, scrollToBottom, scrollToMessage, resumeLiveFollow,
  } = useAgentSession({
    session, sessionRunning, newSessionCwd, newSessionDraftKey, onAgentEnd: wrappedOnAgentEnd, onSessionEnded, onAttentionNeeded, onSessionCreated, onSessionForked, onSideSession,
    chatWorkspace: chatOnly,
    modelsRefreshKey, chatInputRef, onBranchDataChange, onSystemPromptChange, onSystemToolsChange, onSystemInfoLoaderChange, onSessionStatsPanelOpen,
    onOpenSettings,
    deferInitialScroll: Boolean(pendingScrollRestore),
    onScrollPositionChange,
  });
  const sessionBusy = agentRunning || bashRunning;
  // An extension's dialog or panel waits on the person. In pi's TUI it holds the
  // keys meanwhile, so Esc is its own (cancel, or a long-lived component's own use) and never
  // reaches the editor's interrupt. Esc outside it here stops nothing; Stop still does.
  const extensionUiWaiting = Boolean(extensionDialog || extensionCustomUi);
  // A refused thinking level's error opens Settings › Models on that model.
  const openModelSettings = useCallback((provider: string, modelId: string) => {
    rememberModelSettingsFocus(provider, modelId);
    onOpenSettings?.("models");
  }, [onOpenSettings]);
  // A chat's folder and whether it may use the computer; the server owns both.
  const chatAccess = useChatAccess(session?.id, chatOnly && Boolean(session) && !isNew, handleChatAccessRebuilt);
  const handleToggleChatUnlocked = useCallback((nextUnlocked: boolean) => {
    if (sessionBusy) {
      addNotice({ type: "error", message: t("chat.chatUnlockBusy") });
      return;
    }
    void chatAccess?.setUnlocked(nextUnlocked);
  }, [addNotice, chatAccess, sessionBusy, t]);
  // The model asked for a shell this chat does not have: offer the permission right here.
  const chatNeedsShell = Boolean(
    chatAccess?.state.available && !chatAccess.state.unlocked && !sessionBusy && lastTurnHitChatShellBlock(messages),
  );
  // The desktop window stays hidden until the conversation it opens on is
  // loaded (or its load failed and the error is what the user will see).
  useReportDesktopReady(!loading, "chat");
  const [quotedSelection, setQuotedSelection] = useState<{
    text: string;
    top: number;
    left: number;
    sourceEntryId?: string;
  } | null>(null);
  const [quoteInputOpen, setQuoteInputOpen] = useState(false);
  const [quoteSubmitting, setQuoteSubmitting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const quotePopoverRef = useRef<HTMLDivElement | null>(null);
  const quoteChatInputRef = useRef<ChatInputHandle | null>(null);
  const closeQuotedSelection = useCallback(() => {
    setQuotedSelection(null);
    setQuoteInputOpen(false);
    setQuoteError(null);
  }, []);

  useEffect(() => {
    if (!quoteSelectionEnabled) closeQuotedSelection();
  }, [quoteSelectionEnabled, closeQuotedSelection]);

  const captureQuotedSelection = useCallback(() => {
    if (!quoteSelectionEnabled || quoteInputOpen) return;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const root = messageContentRef.current;
    if (!selection || selection.isCollapsed || !range || !root || !root.contains(range.commonAncestorContainer)) {
      setQuotedSelection(null);
      return;
    }
    const text = selection.toString().trim();
    if (!text) {
      setQuotedSelection(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const ancestor = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer as Element
      : range.commonAncestorContainer.parentElement;
    const start = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer as Element
      : range.startContainer.parentElement;
    const end = range.endContainer.nodeType === Node.ELEMENT_NODE
      ? range.endContainer as Element
      : range.endContainer.parentElement;
    const sourceEntryId = [ancestor, start, end]
      .map((element) => element?.closest<HTMLElement>("[data-message-role=\"assistant\"]")?.dataset.entryId)
      .find((entryId): entryId is string => Boolean(entryId));
    setQuotedSelection({
      text,
      top: Math.min(window.innerHeight - 44, rect.bottom + 8),
      left: Math.max(64, Math.min(window.innerWidth - 64, rect.left + rect.width / 2)),
      sourceEntryId,
    });
  }, [messageContentRef, quoteSelectionEnabled, quoteInputOpen]);

  useEffect(() => {
    if (!quoteInputOpen || !quotedSelection) return;
    quoteChatInputRef.current?.insertIfEmpty(buildQuotedSelection(quotedSelection.text));
  }, [quoteInputOpen, quotedSelection]);

  useLayoutEffect(() => {
    const popover = quotePopoverRef.current;
    if (!popover || !quotedSelection) return;
    const viewport = window.visualViewport;
    const position = () => {
      const rect = popover.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      popover.style.top = `${Math.max(top + 8, Math.min(quotedSelection.top, top + (viewport?.height ?? window.innerHeight) - rect.height - 8))}px`;
      popover.style.left = `${Math.max(left + 8, Math.min(quotedSelection.left - rect.width / 2, left + (viewport?.width ?? window.innerWidth) - rect.width - 8))}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(popover);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  }, [quotedSelection, quoteInputOpen, quoteError]);

  useEffect(() => {
    if (!quotedSelection) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!quoteInputOpen && !quotePopoverRef.current?.contains(event.target as Node)) closeQuotedSelection();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isImeComposing(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!quoteSubmitting) closeQuotedSelection();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [quotedSelection, quoteInputOpen, quoteSubmitting, closeQuotedSelection]);

  // C3 (upstream): the selection goes into the composer as a Markdown quote at
  // the caret, in a paragraph of its own, with a blank line to type after.
  const quoteSelectionHere = useCallback(() => {
    if (!quotedSelection) return;
    chatInputRef?.current?.insertQuote(buildQuotedSelection(quotedSelection.text));
    // No `removeAllRanges()` here: inserting focuses the composer, and that
    // focus already collapses the page's selection. Calling it afterwards also
    // clears the composer's own selection and drops its caret to offset 0
    // (upstream #1319), so the quote would be typed in front of instead of after.
    closeQuotedSelection();
  }, [chatInputRef, quotedSelection, closeQuotedSelection]);

  // C1: "Ask in side chat" forks this session, named after the selection, and
  // sends the quote and question there; the main chat stays where it is.
  const askSelectionInSideChat = useCallback(async (prompt: string) => {
    if (quoteSubmitting || !prompt.trim() || !quotedSelection) return;
    setQuoteSubmitting(true);
    setQuoteError(null);
    unlockAudio?.();
    try {
      const refusal = await startSideChat(prompt, quotedSelection.text);
      if (refusal === null) {
        closeQuotedSelection();
        return;
      }
      quoteChatInputRef.current?.restoreSubmission(prompt);
      setQuoteError(refusal);
    } catch (error) {
      quoteChatInputRef.current?.restoreSubmission(prompt);
      setQuoteError(error instanceof Error ? error.message : String(error));
    } finally {
      setQuoteSubmitting(false);
    }
  }, [quotedSelection, quoteSubmitting, closeQuotedSelection, startSideChat, unlockAudio]);

  // C1: the composer's Side chat button while a run streams sends the draft there.
  const askInSideChat = useCallback(async (message: string) => {
    let refusal: string | null;
    try {
      refusal = await startSideChat(message);
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error);
    }
    if (refusal === null) return;
    chatInputRef?.current?.restoreSubmission(message);
    addNotice({ type: "error", message: refusal });
  }, [addNotice, chatInputRef, startSideChat]);

  const initialPromptSentRef = useRef(false);
  useEffect(() => {
    if (loading || error || !initialPrompt || initialPromptSentRef.current) return;
    initialPromptSentRef.current = true;
    onInitialPromptConsumed?.();
    void handleSend(initialPrompt);
  }, [initialPrompt, loading, error, handleSend, onInitialPromptConsumed]);

  const conversationTurns = useMemo<ConversationTurnLocation[]>(() => {
    const turns: ConversationTurnLocation[] = [];
    for (let userIdx = 0; userIdx < messages.length; userIdx++) {
      const question = getUserInputText(messages[userIdx]);
      if (!question) continue;
      let answer: string | null = null;
      for (let idx = userIdx + 1; idx < messages.length && messages[idx].role !== "user"; idx++) {
        answer = getAssistantPreviewText(messages[idx]) ?? answer;
      }
      turns.push({ index: turns.length, question, answer });
    }
    return turns;
  }, [messages]);

  // Fork/navigate stay referentially stable across busy transitions; gating
  // happens at call time (ref) and visually via the data-session-busy CSS
  // hook. Toggling these props between undefined and a function would defeat
  // every MessageView memo twice per agent turn.
  const sessionBusyRef = useRef(sessionBusy);
  sessionBusyRef.current = sessionBusy;


  // One sound when a dialog appears with none on screen. A dialog queued behind
  // another one surfaces the moment the user answers that one, so it stays quiet.
  useEffect(() => {
    const surfaced = Boolean(extensionDialog) && !extensionDialogShownRef.current;
    extensionDialogShownRef.current = Boolean(extensionDialog);
    if (!completionNotificationsEnabled || !surfaced) return;
    playDoneSoundRef.current();
  }, [completionNotificationsEnabled, extensionDialog]);

  // Register the abort handler for the global Esc shortcut
  // A side chat's tab leaves it to the main chat (C1).
  useEffect(() => {
    if (!panel) registerAbortHandler(sessionBusy && !extensionUiWaiting ? handleAbort : null);
  }, [panel, sessionBusy, extensionUiWaiting, handleAbort]);

  // --- Lazy-load historical messages ---
  // Only render the last N messages initially. When the user scrolls to the
  // top, load another page while keeping the scroll position stable.
  const lazyLoadSessionKey = session?.id ?? newSessionCwd ?? null;
  const [visibleCount, setVisibleCount] = useState(
    () => (lazyLoadSessionKey != null ? sessionVisibleCounts.get(lazyLoadSessionKey) : undefined) ?? VISIBLE_PAGE_SIZE,
  );
  const [appliedLazyLoadSessionKey, setAppliedLazyLoadSessionKey] = useState(lazyLoadSessionKey);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const prevScrollDistanceRef = useRef<number | null>(null);
  const loadingOlderRef = useRef(false);
  const restoreStartedRef = useRef(false);
  const pendingScrollRestoreRef = useRef(pendingScrollRestore);
  pendingScrollRestoreRef.current = pendingScrollRestore;
  const [pendingSearchScroll, setPendingSearchScroll] = useState<Props["searchTarget"]>(null);

  // ChatWindow intentionally stays mounted across session switches. Reset all
  // per-viewport state during render so the next commit cannot paint the old
  // session's window or consume its pending restoration state.
  if (lazyLoadSessionKey !== appliedLazyLoadSessionKey) {
    if (appliedLazyLoadSessionKey != null) {
      sessionVisibleCounts.set(appliedLazyLoadSessionKey, visibleCount);
    }
    setAppliedLazyLoadSessionKey(lazyLoadSessionKey);
    setVisibleCount(
      (lazyLoadSessionKey != null ? sessionVisibleCounts.get(lazyLoadSessionKey) : undefined)
        ?? VISIBLE_PAGE_SIZE,
    );
    const nextPosition = searchTarget ? null : initialScrollPosition ?? null;
    setPendingScrollRestore(nextPosition && !nextPosition.atBottom ? nextPosition : null);
    setRestoreAnchorReady(false);
    restoreStartedRef.current = false;
    loadingOlderRef.current = false;
    prevScrollDistanceRef.current = null;
    setPendingSearchScroll(null);
  }
  const searchMessage = messages[entryIds.indexOf(pendingSearchScroll?.entryId ?? "")];
  const searchBlock = searchMessage?.role === "assistant"
    ? (pendingSearchScroll?.blockIndex === undefined
      ? searchMessage.content.find((block) => block.type === "text")
      : searchMessage.content[pendingSearchScroll.blockIndex])
    : undefined;
  const searchHistoryRef = useRef({ entryIds, historyCursor, hasEarlierMessages });
  searchHistoryRef.current = { entryIds, historyCursor, hasEarlierMessages };
  const scrollMemorySessionIdRef = useRef(session?.id ?? null);
  scrollMemorySessionIdRef.current = session?.id ?? null;
  const onScrollPositionChangeRef = useRef(onScrollPositionChange);
  onScrollPositionChangeRef.current = onScrollPositionChange;

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const content = messageContentRef.current;
    if (!container || !content) return;
    return () => {
      const sessionId = scrollMemorySessionIdRef.current;
      const savePosition = onScrollPositionChangeRef.current;
      if (!sessionId || !savePosition) return;
      if (pendingScrollRestoreRef.current) return;
      if (isScrollAtTail(container.scrollTop, container.clientHeight, container.scrollHeight)) {
        savePosition(sessionId, { atBottom: true });
        return;
      }
      const viewportTop = container.getBoundingClientRect().top;
      const candidates = Array.from(content.children).flatMap((element) => {
        if (!(element instanceof HTMLElement) || !element.dataset.entryId) return [];
        const rect = element.getBoundingClientRect();
        return [{ entryId: element.dataset.entryId, top: rect.top, bottom: rect.bottom }];
      });
      const anchor = findChatScrollAnchor(candidates, viewportTop);
      if (!anchor) return;
      savePosition(sessionId, {
        atBottom: false,
        ...anchor,
        oldestEntryId: searchHistoryRef.current.historyCursor,
      });
    };
  }, [messageContentRef, scrollContainerRef]);

  useEffect(() => {
    if (searchTarget) setPendingScrollRestore(null);
  }, [searchTarget]);

  useEffect(() => {
    const position = pendingScrollRestore;
    const sessionId = session?.id;
    if (!position || !sessionId || loading || searchTarget || restoreStartedRef.current) return;
    restoreStartedRef.current = true;
    const controller = new AbortController();

    const locate = async () => {
      const initialHistory = searchHistoryRef.current;
      if (initialHistory.entryIds.includes(position.anchorEntryId)) {
        setVisibleCount((current) => Math.max(current, initialHistory.entryIds.length * 2));
        setRestoreAnchorReady(true);
        return;
      }

      loadingOlderRef.current = true;
      let before = initialHistory.historyCursor;
      let hasMore = initialHistory.hasEarlierMessages;
      try {
        while (hasMore && before && !controller.signal.aborted) {
          const context = await loadContext(sessionId, activeLeafId, before, { signal: controller.signal });
          if (controller.signal.aborted) return;
          if (!context) {
            scrollToBottom("instant");
            setPendingScrollRestore(null);
            return;
          }
          setVisibleCount((current) => current + Math.max(VISIBLE_PAGE_SIZE, context.messages.length * 2));
          if (context.entryIds.includes(position.anchorEntryId)) {
            setRestoreAnchorReady(true);
            return;
          }
          if (context.oldestEntryId === position.oldestEntryId) break;
          before = context.oldestEntryId;
          hasMore = context.hasMore;
        }
        if (!controller.signal.aborted) {
          scrollToBottom("instant");
          setPendingScrollRestore(null);
        }
      } finally {
        loadingOlderRef.current = false;
      }
    };

    void locate();
    return () => {
      controller.abort();
      // A branch change cancels restoration and must reveal the new context.
      setPendingScrollRestore(null);
    };
  }, [activeLeafId, loadContext, loading, pendingScrollRestore, scrollToBottom, searchTarget, session?.id]);

  useLayoutEffect(() => {
    const position = pendingScrollRestore;
    const content = messageContentRef.current;
    if (!position || !content || searchTarget) return;
    const element = Array.from(content.children).find((candidate) => (
      candidate instanceof HTMLElement && candidate.dataset.entryId === position.anchorEntryId
    ));
    if (element instanceof HTMLElement) {
      scrollToMessage(element, position.anchorOffset);
      setPendingScrollRestore(null);
      return;
    }
    if (restoreAnchorReady) {
      scrollToBottom("instant");
      setPendingScrollRestore(null);
    }
  }, [entryIds, messageContentRef, pendingScrollRestore, restoreAnchorReady, scrollToBottom, scrollToMessage, searchTarget, visibleCount]);

  useEffect(() => {
    if (!searchTarget || loading) return;
    const controller = new AbortController();
    const locate = async () => {
      const history = searchHistoryRef.current;
      let found = history.entryIds.includes(searchTarget.entryId);
      if (!found && !sessionBusy && history.hasEarlierMessages && history.historyCursor && !loadingOlderRef.current) {
        loadingOlderRef.current = true;
        const container = scrollContainerRef.current;
        if (container) prevScrollDistanceRef.current = captureScrollDistance(container.scrollHeight, container.scrollTop);
        // ponytail: one extra page of 200 entries; deeper or other-branch hits just open the session.
        const context = await loadContext(searchTarget.sessionId, activeLeafId, history.historyCursor, { tail: 200, signal: controller.signal });
        loadingOlderRef.current = false;
        found = Boolean(context && context.entryIds.includes(searchTarget.entryId));
      }
      if (controller.signal.aborted) return;
      if (found) {
        prevScrollDistanceRef.current = null;
        setVisibleCount((current) => Math.max(current, (searchHistoryRef.current.entryIds.length + 200) * 2));
        setPendingSearchScroll(searchTarget);
      } else {
        onSearchTargetHandled?.(searchTarget);
      }
    };
    void locate();
    return () => controller.abort();
  }, [searchTarget, loading, activeLeafId, sessionBusy, loadContext, onSearchTargetHandled, scrollContainerRef]);

  useLayoutEffect(() => {
    if (!pendingSearchScroll || pendingSearchScroll !== searchTarget) return;
    const selector = `[data-entry-id="${CSS.escape(pendingSearchScroll.entryId)}"]`;
    const element = scrollContainerRef.current?.querySelector<HTMLElement>(searchMessage?.role === "user" ? selector : `${selector} [data-search-target]`);
    if (element) {
      scrollToMessage(element);
      element.animate([
        { backgroundColor: "var(--bg-selected)" },
        { backgroundColor: "transparent" },
      ], { duration: 2500 });
    }
    setPendingSearchScroll(null);
    onSearchTargetHandled?.(pendingSearchScroll);
  }, [pendingSearchScroll, searchTarget, searchMessage, scrollContainerRef, scrollToMessage, onSearchTargetHandled]);

  // IntersectionObserver on the sentinel div at the top of the message list.
  // When it becomes visible, load the next page of older messages.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const container = scrollContainerRef.current;
    if (!sentinel || !container) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        // No older history loaded yet: fetch the previous page from the server
        // and prepend it (loadContext handles prepend + scroll anchoring).
        // Skip while a page is already loading or nothing older exists.
        if (loadingOlderRef.current) return;
        if (!hasEarlierMessages) return;
        const oldestId = historyCursor;
        if (!oldestId) return;
        const sid = session?.id ?? sessionIdRef.current;
        if (!sid) return;
        loadingOlderRef.current = true;
        prevScrollDistanceRef.current = captureScrollDistance(container.scrollHeight, container.scrollTop);
        void loadContext(sid, activeLeafId, oldestId).finally(() => {
          loadingOlderRef.current = false;
        });
      },
      { root: container, threshold: 0 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [historyCursor, hasEarlierMessages, session, activeLeafId, loadContext, sessionIdRef, scrollContainerRef]);

  // Keep the rendered window at least as large as what's loaded, so prepended
  // (older) pages stay visible instead of being sliced off the top.
  useEffect(() => {
    setVisibleCount((current) => Math.max(current, messages.length));
  }, [messages.length]);

  // After visibleCount increases (more messages prepended), restore the
  // scroll position so the viewport doesn't jump.
  useEffect(() => {
    if (prevScrollDistanceRef.current == null) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTop = restoreScrollTop(container.scrollHeight, prevScrollDistanceRef.current);
    prevScrollDistanceRef.current = null;
  }, [visibleCount, scrollContainerRef]);
  // Push session stats up to AppShell for the stats panel and ring hover summary.
  // Compare scalar fields to avoid loops from new object identity each render.
  const statsKey = sessionStats
    ? [
      sessionStats.sessionId,
      sessionStats.sessionFile ?? "",
      sessionStats.sessionName ?? "",
      sessionStats.userMessages,
      sessionStats.assistantMessages,
      sessionStats.toolCalls,
      sessionStats.toolResults,
      sessionStats.totalMessages,
      sessionStats.tokens.input,
      sessionStats.tokens.output,
      sessionStats.tokens.cacheRead,
      sessionStats.tokens.cacheWrite,
      sessionStats.tokens.total,
      sessionStats.cost ?? 0,
      sessionStats.totalActiveMs ?? 0,
    ].join("|")
    : null;
  const sessionStatsRef = useRef(sessionStats);
  sessionStatsRef.current = sessionStats;
  useEffect(() => {
    onSessionStatsChange?.(sessionStatsRef.current);
  }, [statsKey, onSessionStatsChange]);
  useEffect(() => () => { onSessionStatsChange?.(null); }, [onSessionStatsChange]);

  // Push context usage up to AppShell as well.
  const ctxKey = contextUsage
    ? `${contextUsage.percent ?? "null"}|${contextUsage.contextWindow}|${contextUsage.tokens ?? "null"}`
    : null;
  const contextUsageRef = useRef(contextUsage);
  contextUsageRef.current = contextUsage;
  useEffect(() => {
    onContextUsageChange?.(contextUsageRef.current);
  }, [ctxKey, onContextUsageChange]);
  useEffect(() => () => { onContextUsageChange?.(null); }, [onContextUsageChange]);

  const cwd = chatOnly ? undefined : session?.cwd ?? newSessionCwd;
  // A chat with its own folder opens what it made in the right panel; a legacy
  // chat (shared hidden cwd) has no folder to show. The browser takes the folder
  // from the server-classified session, never from a path it builds itself.
  const chatFolderCwd = chatOnly && session?.chatFolder ? session.cwd : undefined;
  const openFile = chatOnly ? (chatFolderCwd ? onOpenFile : undefined) : onOpenFile;
  const projectImportBusyRef = useRef(false);

  // Documents/other files are copied into the project root and @mentioned so
  // the agent can read them with its normal tools — not inlined into the prompt.
  const importProjectFiles = useCallback((projectFiles: File[]) => {
    if (projectFiles.length === 0) return;
    if (chatOnly) {
      // A chat has no project to copy into: text files ride inside the message.
      void (async () => {
        const rejected = await chatInputRef?.current?.addTextFiles(projectFiles) ?? [];
        if (rejected.length === 0) return;
        const detail = rejected.slice(0, 3).map((item) => {
          const limit = item.reason === "too-many"
            ? String(item.limit)
            : "limit" in item ? formatAttachmentSize(item.limit) : "";
          return `${item.name}: ${t(`chat.attachReason.${item.reason}`, { limit })}`;
        }).join("; ");
        addNotice({ type: "error", message: t("chat.attachRejected", { detail }) });
      })();
      return;
    }
    if (!cwd) {
      addNotice({ type: "error", message: t("chat.dropNeedsProject") });
      return;
    }
    if (projectImportBusyRef.current) return;
    projectImportBusyRef.current = true;

    void (async () => {
      try {
        const result = await importDroppedProjectFiles(cwd, projectFiles);
        if (result.mentionText) {
          chatInputRef?.current?.insertText(result.mentionText);
          chatInputRef?.current?.focus();
        }
        if (result.uploaded.length > 0) onProjectFilesImported?.();

        const failureParts = [
          ...result.errors.map((item) => `${item.name}: ${item.error}`),
          ...result.rejected.map((item) => `${item.name}: ${item.reason}`),
        ];
        if (failureParts.length > 0) {
          addNotice({
            type: result.mentionText ? "warning" : "error",
            message: t("chat.dropProjectPartialFailure", { detail: failureParts.slice(0, 3).join("; ") }),
          });
        } else if (result.uploaded.length > 0 || result.skipped.length > 0) {
          addNotice({
            type: "success",
            message: t("chat.dropProjectSuccess", {
              count: result.uploaded.length + result.skipped.length,
            }),
          });
        }
      } catch (error) {
        addNotice({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        projectImportBusyRef.current = false;
      }
    })();
  }, [addNotice, chatInputRef, chatOnly, cwd, onProjectFilesImported, t]);

  const onDrop = useCallback((files: File[]) => {
    const { images, projectFiles } = partitionChatDroppedFiles(files);

    // Images stay on the multimodal attachment path (blocked while the agent is busy).
    if (images.length > 0 && !sessionBusy) {
      chatInputRef?.current?.addImages(images);
    }
    importProjectFiles(projectFiles);
  }, [chatInputRef, importProjectFiles, sessionBusy]);

  // The composer's "+" picker. The desktop WebView's file panel ignores the
  // input's `accept`, so any file can come back here: split it like a drop
  // instead of letting non-images vanish on the image-only path. Images may be
  // attached while a run is going, as before (they are sent with the next prompt).
  const onAttachFiles = useCallback((files: File[]) => {
    const { images, projectFiles } = partitionChatDroppedFiles(files);
    if (images.length > 0) chatInputRef?.current?.addImages(images);
    importProjectFiles(projectFiles);
  }, [chatInputRef, importProjectFiles]);

  const { isDragOver, handleDragEnter, handleDragOver, handleDragLeave, handleDrop } = useDragDrop(onDrop);

  // While a run goes, an extension message that opened it anchors its turn before the reply lands.
  const openTail = agentRunning || streamState.isStreaming;
  const turnAnchors = useMemo(() => getTurnAnchors(messages, { openTail }), [messages, openTail]);
  // Stable Map identity: `messages` doesn't change during streaming updates
  // (the streaming message lives in streamState), so memoized MessageViews
  // skip re-rendering on every message_update event. An inline `new Map()`
  // here used to defeat MessageView's memo() on each streamed chunk.
  const toolResultsMap = useMemo(() => {
    const map = new Map(activeToolResults);
    for (const msg of messages) {
      if (msg.role === "toolResult") {
        map.set((msg as ToolResultMessage).toolCallId, msg as ToolResultMessage);
      }
    }
    return map;
  }, [activeToolResults, messages]);
  const inputHistory = useMemo(() => buildComposerHistory(messages), [messages]);
  const openReviewRef = useRef<((path: string) => void) | null>(null);
  const [reviewOwner, setReviewOwner] = useState<string | null>(null);
  const reviewCwd = reviewTarget && session && !chatOnly && !panel && !loading ? session.cwd : undefined;
  const tailBusy = sessionBusy || streamState.isStreaming || isCompacting || Boolean(retryInfo);
  const summaries = useMemo(() => reviewCwd ? summarizeTurns(messages, turnAnchors, entryIds, reviewCwd, tailBusy) : null,
    [reviewCwd, messages, turnAnchors, entryIds, tailBusy]);
  const summary = summaries?.latest ?? null;

  const overviewVisible = Boolean(executionTarget);
  const overviewAnswer = useMemo(() => {
    if (!overviewVisible || summary?.reason !== "stop") return null;
    const final = messages[entryIds.lastIndexOf(summary.id)];
    return final ? getAssistantPreviewText(final) : null;
  }, [overviewVisible, summary, messages, entryIds]);

  const isEmptyNew = isNew && !loading && !error && messages.length === 0 && !streamState.isStreaming && !sessionBusy;
  useScrollbarVisibility(scrollContainerRef, Boolean(session?.id) || !isEmptyNew);

  // The message scrollport always shows its (usually invisible) scrollbar track,
  // so its width never changes with content. `scrollbar-gutter` would say the
  // same thing, but WebKit — the macOS desktop shell — does not reliably honour
  // it, so a short session growing past one screen shifted the column sideways.
  // The track still takes space on the right, which leaves the centred column
  // half a scrollbar left of the composer's. A hidden twin of the scrollport
  // reports how wide the track is (0 for overlay scrollbars) and the scrollport
  // pads its left edge by the same amount, so the message column, the composer
  // and the window all share one centre axis.
  const scrollbarGutterProbeRef = useRef<HTMLDivElement | null>(null);
  const [scrollbarGutter, setScrollbarGutter] = useState(0);
  useLayoutEffect(() => {
    const probe = scrollbarGutterProbeRef.current;
    if (!probe) return;
    const measure = () => {
      const next = Math.max(0, probe.offsetWidth - probe.clientWidth);
      setScrollbarGutter((previous) => (previous === next ? previous : next));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(probe);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // The bottom composer floats over the scrollport, so the text beside and
  // under its rounded box stays visible instead of being cut at a row edge.
  // The list ends with a spacer of the composer's live height so the last
  // lines can still scroll clear of it, and extension overlays stop above it
  // through --chat-composer-inset. Both are written straight to the DOM from
  // the ResizeObserver: upstream dropped an earlier state-driven spacer
  // because the extra render made streaming scroll-follow jitter.
  const composerOverlayRef = useRef<HTMLDivElement | null>(null);
  const composerOverlaySpacerRef = useRef<HTMLDivElement | null>(null);
  const chatContentRegionRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const composer = composerOverlayRef.current;
    const spacer = composerOverlaySpacerRef.current;
    const region = chatContentRegionRef.current;
    const container = scrollContainerRef.current;
    if (isEmptyNew || !composer || !spacer || !region || !container) return;
    let applied = -1;
    const apply = () => {
      const next = Math.ceil(composer.getBoundingClientRect().height);
      if (next === applied) return;
      // A viewport following the tail keeps following it as the composer
      // grows or shrinks; one scrolled into history keeps its scrollTop, and
      // the spacer sits below everything, so its content does not move.
      const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight <= 2;
      applied = next;
      spacer.style.height = `${next}px`;
      region.style.setProperty("--chat-composer-inset", `${next}px`);
      if (atBottom) container.scrollTop = container.scrollHeight;
    };
    apply();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    observer?.observe(composer);
    return () => {
      observer?.disconnect();
      region.style.removeProperty("--chat-composer-inset");
    };
  }, [isEmptyNew, scrollContainerRef]);

  const hasStreamingContent = Boolean(streamState.streamingMessage?.content.length);
  const messageCwd = chatOnly ? chatFolderCwd : session?.cwd ?? newSessionCwd ?? undefined;
  // Keys that do not change when a sent or streamed message gets its entry id
  // on the post-run reload; keying by the id remounted the sent bubble.
  const messageKeyTrackerRef = useRef<{ sessionId: string | null; tracker: ReturnType<typeof createMessageKeyTracker> } | null>(null);
  const messageKeySessionId = session?.id ?? sessionIdRef.current ?? null;
  const messageKeys = useMemo(() => {
    let current = messageKeyTrackerRef.current;
    // A new session's id appears only after its first send; keep the tracker
    // across that null -> id step so the first bubble survives it too.
    if (!current || (current.sessionId !== null && current.sessionId !== messageKeySessionId)) {
      current = { sessionId: messageKeySessionId, tracker: createMessageKeyTracker() };
      messageKeyTrackerRef.current = current;
    }
    current.sessionId = messageKeySessionId;
    return assignMessageKeys(current.tracker, messages, entryIds);
  }, [messageKeySessionId, messages, entryIds]);
  const promptAnchorSpacerRef = useRef<HTMLDivElement | null>(null);
  const promptAnchorSpacerHeightRef = useRef(0);
  const promptAnchorMeasureFrameRef = useRef<number | null>(null);
  const promptAnchorAdjustmentDoneRef = useRef(false);
  const promptAnchorUpdateRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const spacer = promptAnchorSpacerRef.current;
    if (!agentRunning || !promptAnchorActive) {
      promptAnchorUpdateRef.current = null;
      promptAnchorSpacerHeightRef.current = 0;
      promptAnchorAdjustmentDoneRef.current = false;
      if (spacer) spacer.style.height = "";
      return;
    }

    const container = scrollContainerRef.current;
    const messageContent = messageContentRef.current;
    const userMessage = lastUserMsgRef.current;
    if (!container || !messageContent || !userMessage || !spacer) return;

    let disposed = false;
    const updatePromptAnchorSpacer = () => {
      if (
        disposed
        || scrollContainerRef.current !== container
        || messageContentRef.current !== messageContent
        || lastUserMsgRef.current !== userMessage
        || promptAnchorSpacerRef.current !== spacer
      ) return;

      const containerTop = container.getBoundingClientRect().top;
      const userMessageTop = userMessage.getBoundingClientRect().top
        - containerTop
        + container.scrollTop;
      const targetTop = Math.max(0, userMessageTop - 16);
      const contentEnd = spacer.getBoundingClientRect().top
        - containerTop
        + container.scrollTop;
      const nextPromptAnchorSpacerHeight = getPromptAnchorSpacerHeight(
        targetTop,
        contentEnd,
        container.clientHeight,
        composerOverlaySpacerRef.current?.getBoundingClientRect().height ?? 0,
      );

      const isInitialMeasurement = !promptAnchorAdjustmentDoneRef.current;
      const needsInitialAdjustment = isInitialMeasurement
        && nextPromptAnchorSpacerHeight > 0;
      if (isInitialMeasurement) promptAnchorAdjustmentDoneRef.current = true;
      if (nextPromptAnchorSpacerHeight === promptAnchorSpacerHeightRef.current) return;

      promptAnchorSpacerHeightRef.current = nextPromptAnchorSpacerHeight;
      spacer.style.height = nextPromptAnchorSpacerHeight > 0
        ? `${nextPromptAnchorSpacerHeight}px`
        : "";
      if (needsInitialAdjustment) scrollUserMsgToTop();
    };

    promptAnchorUpdateRef.current = updatePromptAnchorSpacer;
    const schedulePromptAnchorMeasure = () => {
      if (disposed || promptAnchorMeasureFrameRef.current !== null) return;
      promptAnchorMeasureFrameRef.current = requestAnimationFrame(() => {
        promptAnchorMeasureFrameRef.current = null;
        updatePromptAnchorSpacer();
      });
    };

    updatePromptAnchorSpacer();
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(schedulePromptAnchorMeasure);
    observer?.observe(container);
    observer?.observe(messageContent);
    observer?.observe(userMessage);
    return () => {
      disposed = true;
      if (promptAnchorUpdateRef.current === updatePromptAnchorSpacer) {
        promptAnchorUpdateRef.current = null;
      }
      observer?.disconnect();
      if (promptAnchorMeasureFrameRef.current !== null) {
        cancelAnimationFrame(promptAnchorMeasureFrameRef.current);
        promptAnchorMeasureFrameRef.current = null;
      }
    };
  }, [
    agentRunning,
    lastUserMsgRef,
    messageContentRef,
    messages.length,
    promptAnchorActive,
    scrollContainerRef,
    scrollUserMsgToTop,
  ]);

  useLayoutEffect(() => {
    promptAnchorUpdateRef.current?.();
  }, [streamState.streamingMessage]);

  useArtifactPublisher(
    session?.id ?? sessionIdRef.current,
    messages,
    streamState.isStreaming ? streamState.streamingMessage : null,
    // While an earlier message is being edited, sending would replace that
    // branch, so the request waits in the composer instead.
    (text) => {
      if (editEntryId) chatInputRef?.current?.insertText(text);
      else void handleSend(text);
    },
    // A preview's `sendPrompt` only fills the composer; the user sends it.
    chatInputRef ? (text) => chatInputRef.current?.insertText(text) : undefined,
  );


  const availableThinkingLevels = displayModelValue
    ? (modelThinkingLevels[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;

  const currentThinkingLevelMap = displayModelValue
    ? (modelThinkingLevelMaps[`${displayModelValue.provider}:${displayModelValue.modelId}`] ?? null)
    : null;

  // Jump to a conversation turn from the navigator rail. Turns can sit
  // outside the rendered window, so expand the window to the full branch
  // first, then scroll once the anchor is mounted. The window counts rendered
  // items, not messages: a turn's "Process details" group is one more item, so
  // messages.length alone left the first turn outside the window.
  const selectConversationTurn = useCallback((turnIndex: number) => {
    setVisibleCount((current) => Math.max(current, messages.length * 2));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      const anchor = container?.querySelector<HTMLElement>(`[data-conversation-turn="${turnIndex}"]`);
      if (!container || !anchor) return;
      const top = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 16;
      container.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }));
  }, [messages.length, scrollContainerRef]);

  const chatInputElement = (
    <ChatInput
      ref={chatInputRef}
      onSend={handleSend}
      onClearDraft={cancelEdit}
      onAttachFiles={onAttachFiles}
      onAbort={handleAbort}
      onSideChat={onSideSession && !isHiddenRelation(session?.relation) ? askInSideChat : undefined}
      onSteer={agentRunning ? handleSteer : undefined}
      onFollowUp={agentRunning ? handleFollowUp : undefined}
      onPromptWithStreamingBehavior={agentRunning ? handlePromptWithStreamingBehavior : undefined}
      isStreaming={sessionBusy}
      model={displayModelValue}
      isAutoModelSelection={isAutoModelSelection}
      modelNames={modelNames}
      modelList={modelList}
      modelError={modelError}
      workspaceUnavailable={workspaceUnavailable}
      onRecheckWorkspace={onRecheckWorkspace}
      modelScopeWarnings={modelScopeWarnings}
      onDismissModelScopeWarnings={dismissModelScopeWarnings}
      onOpenModelsConfig={onOpenModelsConfig}
      onModelChange={handleModelChange}
      modelSettingsSlot={modelSettingsSlot}
      modelSwitching={modelSwitching}
      defaultModel={defaultModel}
      onSetDefaultModel={handleSetDefaultModel}
      onCompact={session && messages.length > 0 ? handleCompact : undefined}
      onAbortCompaction={handleAbortCompaction}
      isCompacting={isCompacting}
      compactError={compactError}
      compactNotice={compactNotice}
      compactResult={compactResult}
      summarizationRetry={summarizationRetry}
      toolPreset={toolPreset}
      onToolPresetChange={!chatOnly && (session || isNew) ? handleToolPresetChange : undefined}
      thinkingLevel={thinkingLevel}
      isAutoThinkingSelection={isAutoThinkingSelection}
      onThinkingLevelChange={session || isNew ? handleThinkingLevelChange : undefined}
      availableThinkingLevels={availableThinkingLevels}
      thinkingLevelMap={currentThinkingLevelMap}
      savedDefaultThinkingLevel={savedDefaultThinkingLevel}
      onSetDefaultThinkingLevel={session || isNew ? handleSetDefaultThinkingLevel : undefined}
      retryInfo={retryInfo}
      onAbortRetry={handleAbortRetry}
      branchSummaryPending={branchSummaryPending}
      routedModel={routedModel}
      onAbortBranchSummary={handleAbortBranchSummary}
      queuedMessages={queuedMessages}
      onQueuedMessageAction={handleQueuedMessageAction}
      inputHistory={inputHistory}
      onRecallQueue={handleRecallQueue}
      slashCommands={slashCommands}
      slashCommandsLoading={slashCommandsLoading}
      onLoadSlashCommands={loadSlashCommands}
      extensionUiOpen={Boolean(extensionDialog || extensionCustomUi)}
      extensionUiWaiting={extensionUiWaiting}
      onBuiltinCommand={handleBuiltinSlashCommand}
      onAudioUnlock={unlockAudio}
      autoFocus={isNew}
      showStarters={isEmptyNew && !panel}
      draftKey={session?.id ?? newSessionDraftKey ?? undefined}
      cwd={chatOnly ? undefined : session?.cwd ?? newSessionCwd}
      projectPath={chatOnly ? undefined : session?.projectRoot ?? session?.cwd ?? newSessionCwd}
      onSelectProject={chatOnly ? undefined : onSelectProject}
      projectOptions={chatOnly ? [] : projectOptions}
      onProjectChange={chatOnly ? undefined : onProjectChange}
      chatOnly={chatOnly}
      chatAccess={chatAccess}
      onToggleChatUnlocked={handleToggleChatUnlocked}
      onSessionStatsPanelOpen={onSessionStatsPanelOpen}
      contextUsage={contextUsage}
      sessionStats={sessionStats}
    />
  );

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-red-400">
        {executionTarget && !chatOnly && createPortal(
          <div className="execution-overview" role="alert">
            <p>{error}</p>
            <button type="button" className="native-button" onClick={retryLoad}>{t("common.retry")}</button>
          </div>, executionTarget.slot,
        )}
        <div>{error}</div>
        <button
          type="button"
          className="file-viewer-icon-button"
          onClick={retryLoad}
          style={{ width: "auto", height: 32, gap: 5, padding: "0 12px", border: "none", fontSize: "var(--fs-caption)", fontWeight: "var(--fw-medium)" }}
        >
          {t("common.retry")}
        </button>
      </div>
    );
  }

  const shownExtensionWidgets = visibleExtensionWidgets(extensionWidgets);
  const aboveEditorWidgets = shownExtensionWidgets.filter((widget) => widget.placement !== "belowEditor");
  const belowEditorWidgets = shownExtensionWidgets.filter((widget) => widget.placement === "belowEditor");
  const hasExtensionStatus = formatExtensionStatusLine(extensionStatuses).length > 0;

  return (
    <div
      className="chat-window chat-content relative flex h-full min-w-0 flex-col overflow-hidden"
      data-session-busy={sessionBusy ? "true" : undefined}
      data-welcome={isEmptyNew || undefined}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {reviewTarget?.shortcutSlot && summary && summary.files.length > 0 && createPortal(
        <button type="button" className="file-workbench-icon-button" title={t("review.changes", { count: summary.files.length })}
          aria-label={t("review.changes", { count: summary.files.length })}
          onClick={() => (openReviewRef.current ?? reviewTarget.openDiff)(summary.files[0].filePath)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 3h9l5 5v13H5zM14 3v6h5M8 12h5m-2.5-2.5v5M8 17h7" />
          </svg>
        </button>, reviewTarget.shortcutSlot,
      )}
      {executionTarget && session && !chatOnly && createPortal(
        <ExecutionOverview
          key={session.id}
          session={session}
          members={executionTarget.members}
          runningIds={executionTarget.runningIds}
          onSelect={executionTarget.onSelect}
          onReturn={executionTarget.onReturn}
          onOpenDiff={reviewTarget && (path => (openReviewRef.current ?? reviewTarget.openDiff)(path))}
          messages={messages}
          anchors={turnAnchors}
          summary={summary}
          answer={overviewAnswer}
          onShowAnswer={() => {
            executionTarget.onReturn();
            const target = summary && scrollContainerRef.current?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(summary.id)}"]`);
            if (target) scrollToMessage(target);
            else scrollToBottom("instant");
          }}
          hasEarlier={hasEarlierMessages}
          loading={loading}
          busy={sessionBusy || streamState.isStreaming}
          waiting={extensionUiWaiting}
          compacting={isCompacting}
          retrying={Boolean(retryInfo)}
          phase={bashRunning ? { kind: "running_command" } : agentPhase}
          observedStart={observedRunStart}
        />, executionTarget.slot,
      )}
      {/* Search owns only rendered transcript text. Reveal the local window on
          open, but keep server history paging explicit and reuse loadContext's
          session/request guards. A leaf switch is a new search scope too. */}
      <ConversationFind
        contentRef={messageContentRef}
        scopeKey={`${lazyLoadSessionKey}:${activeLeafId}`}
        onReveal={() => setVisibleCount((count) => Math.max(count, messages.length))}
        hasEarlier={hasEarlierMessages}
        busy={sessionBusy || loading}
        onLoadEarlier={async () => {
          if (!session?.id || !historyCursor || loadingOlderRef.current || sessionBusy) return;
          // Share the sentinel's paging lock so search and scroll cannot prepend
          // the same page concurrently. Do not fetch older pages during a run.
          loadingOlderRef.current = true;
          try {
            const context = await loadContext(session.id, activeLeafId, historyCursor, { tail: 200 });
            if (context) setVisibleCount((count) => count + context.messages.length);
          } finally {
            loadingOlderRef.current = false;
          }
        }}
      />
      {/* Zero-content twin of the message scrollport: same scrollbar styling and
          a forced track, so it reports the exact width the real scrollbar takes
          before any content renders one. */}
      <div
        ref={scrollbarGutterProbeRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 h-px w-24 overflow-y-scroll opacity-0"
      />

      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-50 flex animate-[drop-zone-in_0.15s_ease_both] items-center justify-center bg-[var(--accent-soft)] backdrop-blur-[1px]">
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {[0, 0.8, 1.6].map((delay) => (
              <div
                key={delay}
                className="absolute h-[720px] w-[720px] rounded-full border-[1.5px] border-solid border-[var(--accent-border)] animate-[drop-ripple_2.4s_ease-out_infinite_backwards]"
                style={{ transformOrigin: "center", animationDelay: `${delay}s` }}
              />
            ))}
          </div>
          {/* Neutral gray constants: SVG presentation attributes can't resolve
              CSS vars, and this gray reads fine on both light and dark. */}
          <div className="relative z-[1] flex flex-col items-center gap-3 px-6 text-center">
            <svg
              width="280" height="280" viewBox="0 0 140 140" fill="none" xmlns="http://www.w3.org/2000/svg"
              className="drop-shadow-[0_6px_18px_var(--focus-ring)]"
            >
              <rect x="28" y="44" width="84" height="60" rx="8" fill="rgba(120,120,128,0.10)" stroke="rgba(120,120,128,0.55)" strokeWidth="1.8"/>
              <path d="M36 100 L54 72 L68 88 L80 74 L104 100Z" fill="rgba(120,120,128,0.18)" stroke="rgba(120,120,128,0.45)" strokeWidth="1.4" strokeLinejoin="round"/>
              <circle cx="96" cy="58" r="8" fill="rgba(120,120,128,0.24)" stroke="rgba(120,120,128,0.60)" strokeWidth="1.6"/>
              <g stroke="rgba(120,120,128,0.50)" strokeWidth="1.4" strokeLinecap="round">
                <line x1="96" y1="46" x2="96" y2="43"/>
                <line x1="96" y1="70" x2="96" y2="73"/>
                <line x1="84" y1="58" x2="81" y2="58"/>
                <line x1="108" y1="58" x2="111" y2="58"/>
                <line x1="87.5" y1="49.5" x2="85.4" y2="47.4"/>
                <line x1="104.5" y1="66.5" x2="106.6" y2="68.6"/>
                <line x1="104.5" y1="49.5" x2="106.6" y2="47.4"/>
                <line x1="87.5" y1="66.5" x2="85.4" y2="68.6"/>
              </g>
            </svg>
            <div style={{ maxWidth: 320, color: "var(--text)", fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)", lineHeight: 1.35 }}>
              {t(chatOnly ? "chat.dropImagesHint" : "chat.dropFilesHint")}
            </div>
            <div style={{ maxWidth: 360, color: "var(--text-muted)", fontSize: "var(--fs-caption)", lineHeight: 1.4 }}>
              {t(chatOnly ? "chat.dropImagesDetail" : "chat.dropFilesDetail")}
            </div>
          </div>
        </div>
      )}

      <div
        style={{
          position: "absolute",
          top: 12,
          left: 0,
          right: isMobile ? 0 : CHAT_MINIMAP_WIDTH,
          zIndex: 40,
          display: "flex",
          // Toasts live in the top-right corner
          justifyContent: "flex-end",
          padding: `0 ${CHAT_COLUMN_PADDING}`,
          pointerEvents: "none",
        }}
      >
        <NoticeShelf notices={notices} floating onPauseChange={setNoticePaused} />
      </div>

      {/* Composer overlays the scrollport; trailing spacer clears the last lines. */}
      <div ref={chatContentRegionRef} className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {extensionDialog && (
          <ExtensionDialog key={extensionDialog.id} request={extensionDialog} waitingCount={waitingExtensionDialogCount}
            session={session} onBackToTasks={onBackToTasks} workspacePageOpen={workspacePageOpen} onRespond={respondToExtensionUi} />
        )}
        {extensionCustomUi && (
          <ExtensionCustomPanel key={extensionCustomUi.id} request={extensionCustomUi} waitingCount={waitingExtensionCustomUiCount} onInput={sendExtensionCustomInput} />
        )}
        {!isEmptyNew && <>
        <div
          ref={scrollContainerRef}
          // The message list is the one place long output has to be dragged through,
          // so it shows its scrollbar instead of hiding it behind the minimap (#788).
          // The track is always there (its thumb only shows while scrolling), so
          // the centred column cannot shift when a short session grows past one
          // screen; the left padding mirrors it to centre the column on the
          // composer's axis.
          className="chat-scroll-container scrollbar-subtle min-w-0 flex-1 overflow-x-hidden overflow-y-scroll pt-4"
          style={{
            paddingLeft: scrollbarGutter > 0 ? scrollbarGutter : undefined,
            visibility: pendingScrollRestore && !loading ? "hidden" : undefined,
          }}
        >
          <div style={{ minWidth: 0, padding: `0 ${CHAT_COLUMN_PADDING}` }}>
            <div ref={messageContentRef} onPointerUp={captureQuotedSelection} style={{ width: "100%", minWidth: 0, maxWidth: "var(--chat-content-max-width, 820px)", margin: "0 auto" }}>
            {loading ? (
              <div className="chat-loading-hint">{t("chat.loadingSession")}</div>
            ) : (() => {
              let lastUserIdx = -1;
              for (let i = messages.length - 1; i >= 0; i--) {
                if (messages[i].role === "user") { lastUserIdx = i; break; }
              }
              // Anchor for live-tail detection. A compaction summary or subagent
              // completion can sit after the last user message and own the
              // still-streaming segment. lastUserIdx stays the scroll target.
              let lastAnchorIdx = -1;
              for (let i = messages.length - 1; i >= 0; i--) {
                if (turnAnchors[i]) { lastAnchorIdx = i; break; }
              }

              const visibleRefIndexByMessage = new Map<number, number>();
              let refIdx = 0;
              messages.forEach((msg, idx) => {
                if (hasTurnRef(msg, turnAnchors[idx])) {
                  visibleRefIndexByMessage.set(idx, refIdx++);
                }
              });

              // Turn numbers for the navigator rail: they must count user messages
              // exactly like `conversationTurns`, whose indexes the rail selects.
              const turnIndexByMessageIndex = new Map<number, number>();
              let nextTurnIndex = 0;
              messages.forEach((msg, idx) => {
                if (getUserInputText(msg)) turnIndexByMessageIndex.set(idx, nextTurnIndex++);
              });

              const attachVisibleRef = (idx: number, refIndex: number) => (el: HTMLDivElement | null) => {
                messageRefs.current[refIndex] = el;
                if (idx === lastUserIdx) { (lastUserMsgRef as { current: HTMLDivElement | null }).current = el; }
              };

              const renderMessage = (idx: number, options: { attachRef?: boolean; keyPrefix?: string; messageOverride?: AgentMessage; showTimestamp?: boolean; writtenFiles?: WrittenFile[]; recoverTruncation?: boolean; keepModel?: boolean } = {}): ReactNode => {
                const msg = options.messageOverride ?? messages[idx];
                // C1: a side chat's hidden boundary message is drawn as the line where it starts.
                if (msg.role === "custom" && msg.customType === SIDE_BOUNDARY_MESSAGE_TYPE) return <SideChatDivider key="side-chat-divider" />;
                const isVisible = hasTurnRef(msg, turnAnchors[idx]);
                const currentRefIdx = visibleRefIndexByMessage.get(idx);
                const keyPrefix = options.keyPrefix ?? "message";
                const messageKey = messageKeys[idx] ?? idx;
                let showTimestamp = false;
                if (msg.role === "assistant") {
                  showTimestamp = true;
                  for (let j = idx + 1; j < messages.length; j++) {
                    if (turnAnchors[j]) break;
                    if (messages[j].role === "assistant") { showTimestamp = false; break; }
                  }
                  // Hide on the currently-streaming tail (the streaming bubble owns the live timestamp)
                  if (showTimestamp && streamState.isStreaming && idx === messages.length - 1) {
                    showTimestamp = false;
                  }
                }
                if (options.showTimestamp !== undefined) showTimestamp = options.showTimestamp;
                // The model name once per run of steps from one model: a 47-step turn
                // repeated it 47 times (13% of the open turn). The answer keeps it.
                let hideModel = false;
                if (msg.role === "assistant" && !options.keepModel) {
                  const current = messages[idx] as AssistantMessage;
                  for (let j = idx - 1; j >= 0 && !turnAnchors[j]; j--) {
                    if (messages[j].role !== "assistant") continue;
                    const previous = messages[j] as AssistantMessage;
                    hideModel = previous.provider === current.provider && previous.model === current.model;
                    break;
                  }
                }
                const view = (
                  <MessageView
                    key={`${keyPrefix}-view-${messageKey}`}
                    message={msg}
                    toolsPending={agentRunning && idx > lastUserIdx}
                    toolResults={toolResultsMap}
                    modelNames={modelNames}
                    cwd={messageCwd}
                    onOpenFile={openFile}
                    onOpenSession={onOpenSession}
                    entryId={entryIds[idx]}
                    searchBlock={entryIds[idx] === pendingSearchScroll?.entryId ? searchBlock : undefined}
                    onFork={bashRunning || isNew ? undefined : handleFork}
                    forking={forkingEntryId === entryIds[idx]}
                    onEditContent={handleEditContent}
                    editDisabled={sessionBusy}
                    onCancelEdit={cancelEdit}
                    isEditing={editEntryId === entryIds[idx]}
                    showTimestamp={showTimestamp}
                    hideModel={hideModel}
                    prevTimestamp={idx > 0 ? (messages[idx - 1] as AgentMessage & { timestamp?: number }).timestamp : undefined}
                    sessionId={session?.id ?? sessionIdRef.current ?? undefined}
                    writtenFiles={options.writtenFiles}
                    onCompact={options.recoverTruncation ? handleCompact : undefined}
                    isCompacting={options.recoverTruncation ? isCompacting : undefined}
                    compactError={options.recoverTruncation ? compactError : undefined}
                    onOpenModelSettings={onOpenSettings ? openModelSettings : undefined}
                  />
                );
                if (!isVisible || currentRefIdx === undefined) return view;
                return (
                  <div
                    key={`${keyPrefix}-${messageKey}`}
                    data-entry-id={entryIds[idx]}
                    data-conversation-turn={turnIndexByMessageIndex.get(idx)}
                    ref={options.attachRef === false ? undefined : attachVisibleRef(idx, currentRefIdx)}>
                    {view}
                  </div>
                );
              };

              // Runs of tool-only steps fold into one row (lib/tool-step-groups.ts).
              // A folded row also takes the refs of the steps inside, so the
              // conversation navigator and search still land somewhere visible.
              const pushToolSteps = (target: ReactNode[], items: Array<{ idx: number; message: AgentMessage; node: () => ReactNode }>, live: boolean) => {
                for (const segment of groupToolSteps(items, (item) => stepKind(item.message), { keepLastVisible: live })) {
                  if (segment.kind === "single") {
                    target.push(segment.item.node());
                    continue;
                  }
                  const first = segment.items[0];
                  const refIndices = segment.items.map((item) => visibleRefIndexByMessage.get(item.idx)).filter((value): value is number => value !== undefined);
                  target.push(
                    <ToolStepGroup
                      key={`tool-steps-${messageKeys[first.idx] ?? first.idx}`}
                      summary={summarizeToolSteps(segment.items.map((item) => item.message), toolResultsMap)}
                      running={live}
                      reveal={Boolean(pendingSearchScroll && segment.items.some((item) => entryIds[item.idx] === pendingSearchScroll.entryId))}
                      registerRef={refIndices.length > 0 ? (element) => { for (const refIndex of refIndices) messageRefs.current[refIndex] = element as HTMLDivElement | null; } : undefined}
                    >
                      {segment.items.map((item) => item.node())}
                    </ToolStepGroup>,
                  );
                }
              };
              const turnItems = (from: number, to: number) => {
                const items: Array<{ idx: number; message: AgentMessage; node: () => ReactNode }> = [];
                for (let renderIdx = from; renderIdx < to; renderIdx++) items.push({ idx: renderIdx, message: messages[renderIdx], node: () => renderMessage(renderIdx) });
                return items;
              };

              const rendered: ReactNode[] = [];
              for (let idx = 0; idx < messages.length;) {
                const hasAnchor = turnAnchors[idx];
                if (!hasAnchor && idx !== 0) {
                  rendered.push(renderMessage(idx));
                  idx += 1;
                  continue;
                }

                // The first history page starts at a fixed entry count, so a turn
                // longer than that page begins without its anchor. Group the
                // leading segment anyway instead of flattening the whole turn.
                const userIdx = hasAnchor ? idx : -1;
                const groupStartIdx = hasAnchor ? idx : 0;
                let endIdx = idx + 1;
                while (endIdx < messages.length && !turnAnchors[endIdx]) endIdx += 1;

                const finalAssistantIdx = findFinalAssistantIndex(messages, userIdx, endIdx);

                const isLiveTail = (sessionBusy || streamState.isStreaming) && endIdx === messages.length && userIdx === lastAnchorIdx;
                if (finalAssistantIdx === -1 || isLiveTail) {
                  pushToolSteps(rendered, turnItems(groupStartIdx, endIdx), isLiveTail);
                  idx = endIdx;
                  continue;
                }

                if (hasAnchor) rendered.push(renderMessage(userIdx));

                const finalAssistant = messages[finalAssistantIdx] as AssistantMessage;
                const { answerMessage: finalAnswerMessage, processMessage: finalProcessMessage } = getFinalSplit(finalAssistant);

                const processItems: Array<{ idx: number; message: AgentMessage; node: () => ReactNode }> = [];
                let processToolCount = 0;
                let processRefIdx: number | undefined;
                let revealProcess = false;

                for (let processIdx = userIdx + 1; processIdx <= finalAssistantIdx; processIdx++) {
                  const processMessage = messages[processIdx];
                  if (processMessage.role === "custom") {
                    revealProcess ||= Boolean(pendingSearchScroll && pendingSearchScroll.entryId === entryIds[processIdx]);
                    processItems.push({ idx: processIdx, message: processMessage, node: () => renderMessage(processIdx, { attachRef: false, keyPrefix: "process" }) });
                    continue;
                  }
                  if (processMessage.role !== "assistant") continue;
                  const message = processIdx === finalAssistantIdx ? finalProcessMessage : processMessage;
                  const blocks = getDisplayableAssistantBlocks(message);
                  if (blocks.length === 0) continue;
                  processRefIdx ??= visibleRefIndexByMessage.get(processIdx);
                  processToolCount += countToolCallBlocks(blocks);
                  revealProcess ||= Boolean(pendingSearchScroll && entryIds[processIdx] === pendingSearchScroll.entryId && (!searchBlock || blocks.includes(searchBlock)));
                  processItems.push({ idx: processIdx, message, node: () => renderMessage(processIdx, {
                    attachRef: false,
                    keyPrefix: "process",
                    messageOverride: message,
                    showTimestamp: false,
                  }) });
                }
                const processViews: ReactNode[] = [];
                pushToolSteps(processViews, processItems, false);

                if (processViews.length > 0) {
                  rendered.push(
                    <div
                      key={`process-group-${messageKeys[groupStartIdx] ?? groupStartIdx}`}
                      ref={processRefIdx === undefined ? undefined : (el) => { messageRefs.current[processRefIdx] = el; }}
                    >
                      {/* Re-key on answer availability: useState reads defaultExpanded only
                          on mount, so a turn first rendered without an answer (expanded)
                          would otherwise stay open once its answer shows up, e.g. when
                          switching between an answered and an unanswered leaf of the same
                          turn. Manual toggles survive every other re-render. */}
                      <ProcessDetailsGroup key={finalAnswerMessage ? "answered" : "unanswered"} messageCount={processItems.length} toolCallCount={processToolCount} defaultExpanded={!finalAnswerMessage} reveal={revealProcess} t={t}>
                        {processViews}
                      </ProcessDetailsGroup>
                    </div>,
                  );
                }

                const turn = summaries?.byAnchor.get(userIdx);
                if (finalAnswerMessage) {
                  // Each tool call is stored as its own assistant entry, so the
                  // final answer alone carries no record of what the turn wrote.
                  // Gather the turn's assistant blocks and derive the file list
                  // from the write/edit calls among them.
                  const writtenFiles = turn ? undefined : getTurnWrittenFiles(finalAssistant, messages.slice(userIdx + 1, finalAssistantIdx + 1), toolResultsMap, messageCwd);
                  rendered.push(renderMessage(finalAssistantIdx, {
                    messageOverride: finalAnswerMessage,
                    keepModel: true,
                    writtenFiles,
                    recoverTruncation: endIdx === messages.length && !streamState.isStreaming && !hasAssistantAnswer(finalAnswerMessage),
                  }));
                }
                if (turn && reviewTarget && session) {
                  // Two turns can edit the same path. Only the turn that opened
                  // review owns the viewer bar; the overview targets the tail.
                  const key = `${session.id}:${turn.id}`;
                  rendered.push(
                    <TurnSummary key={key} summary={turn} review={reviewTarget} cwd={session.cwd}
                      reviewing={reviewOwner === key} onReview={() => setReviewOwner(key)}
                      openRef={turn === summary ? openReviewRef : undefined} />,
                  );
                }
                for (let renderIdx = finalAssistantIdx + 1; renderIdx < endIdx; renderIdx++) {
                  rendered.push(renderMessage(renderIdx));
                }
                idx = endIdx;
              }
              const { startIndex } = getVisibleRenderWindow(rendered.length, visibleCount);
              const hasMore = startIndex > 0 || hasEarlierMessages;
              return (
                <>
                  {hasMore && (
                     <div ref={sentinelRef} className="py-3 text-center text-xs text-text-muted">
                       {t("chat.loadEarlier")}
                    </div>
                  )}
                  {rendered.slice(startIndex)}
                </>
              );
            })()}
            {streamState.isStreaming && hasStreamingContent && streamState.streamingMessage && (
              <MessageView message={streamState.streamingMessage as AgentMessage} toolResults={toolResultsMap} isStreaming modelNames={modelNames} cwd={messageCwd} onOpenFile={openFile} onOpenSession={onOpenSession} />
            )}

            {agentRunning && !hasStreamingContent && (agentPhase || isCompacting) && (
              <div className="break-words py-2 text-[13px] text-text-muted">
                <span className="animate-[pulse_1.5s_infinite]">{phaseLabel(agentPhase, t, isCompacting)}</span>
              </div>
            )}

            {bashRunning && !pendingBash && (
              <div className="py-2 text-[13px] text-text-muted">
                 <span className="animate-[pulse_1.5s_infinite]">{t("chat.runningCommand")}</span>
              </div>
            )}

            {pendingBash && (
              <MessageView
                message={{
                  role: "bashExecution",
                  command: pendingBash.command,
                  output: pendingBash.output,
                  excludeFromContext: pendingBash.excludeFromContext,
                } as BashExecutionMessage}
                sessionId={session?.id ?? sessionIdRef.current ?? undefined}
                onOpenSession={onOpenSession}
              />
            )}

            <div ref={promptAnchorSpacerRef} aria-hidden="true" />
            <div ref={composerOverlaySpacerRef} aria-hidden="true" />
            </div>
          </div>
        </div>
          <ConversationNavigator
            turns={conversationTurns}
            scrollContainerRef={scrollContainerRef}
            contentRef={messageContentRef}
            enabled={conversationNavigatorEnabled}
            onSelect={selectConversationTurn}
          />
        </>
        }
      </div>

      {quoteSelectionEnabled && quotedSelection && createPortal(
        <div
          ref={quotePopoverRef}
          role={quoteInputOpen ? "dialog" : "toolbar"}
          aria-label={t(quoteInputOpen ? "chat.newQuoteChat" : "chat.askSelection")}
          style={{
            position: "fixed",
            top: quotedSelection.top,
            left: quotedSelection.left,
            zIndex: 260,
            display: "flex",
            flexWrap: "wrap",
            gap: 3,
            width: quoteInputOpen ? "min(420px, calc(100vw - 16px))" : undefined,
            maxWidth: "calc(100vw - 16px)",
            maxHeight: "calc(var(--app-viewport-height, 100dvh) - 16px)",
            overflowY: "auto",
            padding: quoteInputOpen ? 12 : 3,
            border: "var(--hairline) solid var(--border)",
            borderRadius: "var(--radius-sm)",
            background: "var(--bg)",
            boxShadow: "var(--shadow-popover)",
          }}
        >
          {quoteInputOpen ? (
            <fieldset
              disabled={quoteSubmitting}
              aria-busy={quoteSubmitting}
              style={{ width: "100%", minWidth: 0, margin: 0, padding: 0, border: "none", display: "flex", flexDirection: "column", gap: 10 }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-caption)", fontWeight: "var(--fw-semibold)" }}>{t("chat.askInSideChat")}</span>
                <button type="button" className="file-viewer-icon-button" title={t("i18n.close")} aria-label={t("i18n.close")} disabled={quoteSubmitting} onClick={closeQuotedSelection} style={{ border: "none" }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              </div>
              <ChatInput
                ref={quoteChatInputRef}
                compact
                onSend={askSelectionInSideChat}
                onAbort={closeQuotedSelection}
                isStreaming={false}
              />
              {quoteError && <div role="alert" style={{ color: "var(--danger)", fontSize: "var(--fs-caption)", overflowWrap: "anywhere" }}>{quoteError}</div>}
            </fieldset>
          ) : <>
          <button
            type="button"
            className="file-viewer-icon-button"
            title={t("chat.quoteSelection")}
            aria-label={t("chat.quoteSelection")}
            onPointerDown={(event) => event.preventDefault()}
            onClick={quoteSelectionHere}
            style={{ width: "auto", height: 35, flex: "0 0 auto", gap: 5, padding: "0 10px", border: "none", fontSize: "var(--fs-caption)", fontWeight: "var(--fw-medium)" }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" />
              <path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" />
            </svg>
            <span>{t("chat.quoteSelection")}</span>
          </button>
          {/* A tab offers only Quote: a side chat does not nest. */}
          {onSideSession && !isHiddenRelation(session?.relation) && (
            <button
              type="button"
              className="file-viewer-icon-button"
              title={t("chat.askInSideChat")}
              aria-label={t("chat.askInSideChat")}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => { setQuoteInputOpen(true); window.getSelection()?.removeAllRanges(); }}
              style={{ width: "auto", height: 35, flex: "0 0 auto", gap: 5, padding: "0 10px", border: "none", fontSize: "var(--fs-caption)", fontWeight: "var(--fw-medium)" }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a8 8 0 0 1-8 8H5.5a2 2 0 0 1-1.4-3.4A8 8 0 1 1 21 12z" />
              </svg>
              <span>{t("chat.askInSideChat")}</span>
            </button>
          )}
          </>}
        </div>,
        document.body,
      )}

      {/* Inset by the scrollbar track on both sides: the message column is
          inset by it on the left (padding) and right (the track itself), so
          the composer keeps the same width once the window is narrower than
          the max column width. */}
      <div
        ref={composerOverlayRef}
        className={isEmptyNew ? "relative shrink-0" : "chat-composer-overlay absolute inset-x-0 z-20"}
        style={{
          ...(isEmptyNew ? {} : { bottom: "env(safe-area-inset-bottom)" }),
          ...(scrollbarGutter > 0 ? { paddingInline: scrollbarGutter } : {}),
        }}
      >
        {!isEmptyNew && (
          <div
            style={{
              position: "absolute",
              bottom: "100%",
              left: 0,
              right: isMobile ? 0 : CHAT_MINIMAP_WIDTH,
              display: "flex",
              justifyContent: "center",
              paddingBottom: 10,
              pointerEvents: "none",
              zIndex: 20,
            }}
          >
            <button
              type="button"
              className={`chat-scroll-to-bottom${showScrollToBottom && !pendingScrollRestore ? " is-visible" : ""}`}
              title={t("chat.scrollToLatest")}
              aria-label={t("chat.scrollToLatest")}
              onClick={resumeLiveFollow}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 5v14M5 12l7 7 7-7" />
              </svg>
            </button>
          </div>
        )}
        {aboveEditorWidgets.length > 0 && (
          <div className="mb-2 w-full" style={{ padding: `0 ${CHAT_COLUMN_PADDING}` }}>
            <div style={{ maxWidth: "var(--chat-content-max-width, 820px)", margin: "0 auto" }}>
              <ExtensionWidgets widgets={aboveEditorWidgets} />
            </div>
          </div>
        )}
        {chatNeedsShell && chatAccess && (
          <ChatShellPrompt
            busy={chatAccess.busy}
            error={chatAccess.error}
            onAllow={() => {
              void chatAccess.setUnlocked(true).then((ok) => {
                if (ok) void handleSend(t("chat.chatShellPromptContinue"));
              });
            }}
          />
        )}
        {isEmptyNew && (
          <NewSessionWelcome
            cwd={newSessionCwd}
            isChat={chatOnly}
          />
        )}
        {chatInputElement}
        {isEmptyNew && !panel && !extensionUiWaiting && !workspaceUnavailable && onOpenSession
          && recentWork && recentWork.cwd === newSessionCwd && recentWork.chat === chatOnly && (
            <RecentSessions items={recentWork.items} onOpen={onOpenSession} />
          )}
        {(belowEditorWidgets.length > 0 || hasExtensionStatus) && (
          <div className={`extension-status-shelf${belowEditorWidgets.length > 0 ? " has-widgets" : ""}${hasExtensionStatus ? " has-status" : ""}`}>
            {belowEditorWidgets.length > 0 && <ExtensionWidgets widgets={belowEditorWidgets} />}
            {hasExtensionStatus && <ExtensionStatusLine statuses={extensionStatuses} />}
          </div>
        )}
      </div>
      {isEmptyNew && <div className="min-h-0 flex-1" />}
    </div>
  );
}

// Toast 整体高度上限；文本区高度上限 = 整体上限 - 上下 padding(14*2) - 上下边框(1*2)
const NOTICE_MAX_HEIGHT_PX = 500;
const NOTICE_TEXT_MAX_HEIGHT_PX = NOTICE_MAX_HEIGHT_PX - 30;

function NoticeShelf({ notices, floating = false, onPauseChange }: { notices: NoticeItem[]; floating?: boolean; onPauseChange?: (id: string | null) => void }) {
  if (notices.length === 0) return null;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        // Right-anchored: every toast's right edge aligns here, widths extend leftward
        alignItems: "flex-end",
        marginBottom: floating ? 0 : 10,
      }}
    >
      {notices.map((notice, index) => {
        const color = notice.type === "error"
          ? "var(--danger)"
          : notice.type === "warning"
            ? "var(--warning)"
            : notice.type === "success"
              ? "var(--success)"
              : "var(--accent)";
        return (
          <div
            key={notice.id}
            className={`notice-shelf-item is-${notice.type}${floating ? " is-floating" : ""}`}
            onMouseEnter={() => onPauseChange?.(notice.id)}
            onMouseLeave={(event) => {
              if (!event.currentTarget.contains(document.activeElement)) onPauseChange?.(null);
            }}
            onFocus={() => onPauseChange?.(notice.id)}
            onBlur={(event) => {
              if (!event.currentTarget.matches(":hover")) onPauseChange?.(null);
            }}
            style={{
              display: "flex",
              // Top-align children so the type dot sits by the first line on multi-line toasts
              alignItems: "flex-start",
              gap: 10,
              minHeight: 60,
              height: "auto",
              // 整体高度上限：超出后由文本区内部滚动承担（见下方 span 的 overflowY），
              // 容器自身保持 hidden，小圆点固定在顶部不随文本滚动
              maxHeight: NOTICE_MAX_HEIGHT_PX,
              // The floating wrapper is pointerEvents:"none" (click-through by design),
              // so the toast itself must opt back into interactivity or hover events never reach it
              pointerEvents: "auto",
              marginBottom: index === notices.length - 1 ? 0 : 6,
              overflow: "hidden",
              borderRadius: "var(--radius-lg)",
              border: "var(--hairline) solid color-mix(in srgb, var(--border) 70%, transparent)",
              background: "var(--bg)",
              color: "var(--text-muted)",
              width: "fit-content",
              maxWidth: "min(100%, 620px)",
              boxShadow: floating
                ? "0 1px 2px rgba(15,23,42,0.05), 0 10px 28px -14px rgba(15,23,42,0.24)"
                : "var(--shadow-composer)",
              fontSize: 14,
              lineHeight: 1.5,
              transformOrigin: "top right",
              // Use backwards fill for the entrance animation so height styles return to
              // inline styles once it finishes; otherwise the keyframe's fixed 60px would
              // stick around in fill mode and permanently clamp the expanded toast
              animation: notice.exiting
                ? "notice-shelf-out 0.18s ease-in forwards"
                : "notice-shelf-in 0.18s ease-out backwards",
              padding: "0 12px",
            }}
          >
            <span
              className="notice-shelf-indicator"
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: color,
                flexShrink: 0,
                // Align with the optical center of the first text line: 14px vertical
                // padding + (21px line box - 7px dot) / 2
                marginTop: 21,
              }}
            />
            <span
              tabIndex={0}
              style={{ padding: "14px 0", minWidth: 0, maxWidth: "100%", maxHeight: NOTICE_TEXT_MAX_HEIGHT_PX, overflowY: "auto", scrollbarWidth: "thin", whiteSpace: "pre-line", wordBreak: "break-word" }}
            >
              {notice.message}
            </span>
          </div>
        );
      })}
    </div>
  );
}

type ExtensionDialogRequest = Extract<ExtensionUiRequest, { method: "select" | "confirm" | "input" | "editor" }>;

function getExtensionDialogSummary(request: ExtensionDialogRequest): string | undefined {
  if (request.method === "select" && request.options.length > 0) return request.options[0];
  if (request.method === "confirm") {
    const firstLine = request.message.split("\n").find((line) => line.trim());
    return firstLine?.trim();
  }
  return undefined;
}

function extractMcpAuthorizationUrl(request: ExtensionDialogRequest): string | null {
  if (request.method !== "input") return null;
  const text = `${request.title}\n${request.placeholder ?? ""}`;
  const match = text.match(/https:\/\/[^\s<>"']+/i);
  return match?.[0] ?? null;
}

/** "+N more": requests of the same kind queued behind the one on screen, each shown once that one closes. */
function ExtensionWaitingCount({ count }: { count: number }) {
  const { t } = useI18n();
  if (count <= 0) return null;
  return (
    <span style={{ fontSize: "var(--fs-micro)", fontWeight: "var(--fw-semibold)", color: "var(--accent)", whiteSpace: "nowrap", flexShrink: 0 }}>
      {t("chat.extensionMoreWaiting", { count })}
    </span>
  );
}

/** Corner brackets pointing outward; when expanded they point inward (restore). */
function ExtensionSizeIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {expanded
        ? <path d="M3.5 1v2.5H1M6.5 1v2.5H9M6.5 9v-2.5H9M3.5 9v-2.5H1" />
        : <path d="M1 3.5V1h2.5M6.5 1H9v2.5M9 6.5V9H6.5M3.5 9H1V6.5" />}
    </svg>
  );
}

function ExtensionDialog({
  session,
  onBackToTasks,
  workspacePageOpen,
  request,
  waitingCount,
  onRespond,
}: {
  session: SessionInfo | null;
  onBackToTasks?: () => void;
  workspacePageOpen?: boolean;
  request: ExtensionDialogRequest;
  /** Further dialogs queued behind this one; each opens after this one is answered. */
  waitingCount: number;
  onRespond: (request: ExtensionDialogRequest, response: { value: string } | { confirmed: boolean } | { cancelled: true }) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(request.method === "editor" ? request.prefill ?? "" : "");
  const [collapsed, setCollapsed] = useState(false);
  // #947: dialogs open at the historical width and grow only when their own content
  // cannot fit (a code block or table that would scroll sideways), so no extension has
  // to ask for room and the extension API stays pi's. Maximize is the user's own override.
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [fitWidth, setFitWidth] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const toggleFull = useCallback(() => setFull((prev) => !prev), []);
  useLayoutEffect(() => {
    if (collapsed) return;
    const dialog = dialogRef.current;
    const body = bodyRef.current;
    if (!dialog || !body) return;
    let disposed = false;
    const fit = () => {
      if (disposed) return;
      const blocks = body.querySelectorAll<HTMLElement>("pre, .markdown-table-wrap");
      if (blocks.length === 0) return;
      const needed = fitExtensionDialogWidth(
        dialog.offsetWidth,
        Array.from(blocks, (block) => block.scrollWidth - block.clientWidth),
      );
      // Only ever grow: shrinking again would make the dialog jump while it is read.
      if (needed !== null) setFitWidth((prev) => (prev !== null && prev >= needed ? prev : needed));
    };
    fit();
    // Highlighted code replaces its plain fallback after the first paint, and a web
    // font can change glyph widths once it arrives.
    const mutations = new MutationObserver(fit);
    mutations.observe(body, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(fit);
    return () => {
      disposed = true;
      mutations.disconnect();
    };
  }, [collapsed]);
  const [now, setNow] = useState(() => Date.now());
  const focusFirstOption = useCallback((element: HTMLDivElement | null) => element?.focus(), []);
  const confirmation = request.method === "confirm";
  const cancelRef = useRef<HTMLButtonElement>(null);
  const wasCovered = useRef(workspacePageOpen);
  useEffect(() => {
    if (wasCovered.current && !workspacePageOpen && confirmation) cancelRef.current?.focus({ preventScroll: true });
    wasCovered.current = workspacePageOpen;
  }, [workspacePageOpen, confirmation]);
  const summary = getExtensionDialogSummary(request);
  const authorizationUrl = extractMcpAuthorizationUrl(request);
  const remainingSeconds = request.expiresAt === undefined
    ? null
    : Math.max(0, Math.ceil((request.expiresAt - now) / 1000));

  useEffect(() => {
    if (request.expiresAt === undefined) return;
    // The server closes expired requests via extension_ui_closed.
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [request.expiresAt]);

  const countdown = remainingSeconds !== null && (
    <span style={{ fontSize: "var(--fs-micro)", color: "var(--text-dim)", whiteSpace: "nowrap", flexShrink: 0 }}>
      {t("chat.extensionExpiresIn", { seconds: remainingSeconds })}
    </span>
  );

  const submitValue = () => {
    if (request.method === "confirm") {
      onRespond(request, { confirmed: true });
    } else {
      onRespond(request, { value });
    }
  };

  return (
    <div
      onKeyDown={(event) => {
        if (event.key !== "Escape" || isImeComposing(event)) return;
        event.preventDefault();
        event.stopPropagation();
        onRespond(request, { cancelled: true });
      }}
      style={{
        position: "absolute",
        inset: 0,
        bottom: "var(--chat-composer-inset, 0px)",
        zIndex: "var(--z-chrome)",
        display: "flex",
        alignItems: collapsed ? "flex-start" : "center",
        justifyContent: "center",
        padding: 20,
        pointerEvents: "none",
      }}
    >
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          style={{
            pointerEvents: "auto",
            display: "flex",
            alignItems: "center",
            gap: 10,
            maxWidth: "min(560px, 100%)",
            width: "100%",
            padding: "10px 12px",
            border: "var(--hairline) solid var(--border)",
            borderRadius: "var(--radius-md)",
            background: "var(--bg)",
            boxShadow: "var(--shadow-popover)",
            color: "var(--text)",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <span style={{ fontSize: "var(--fs-micro)", fontWeight: "var(--fw-semibold)", color: "var(--accent)", flexShrink: 0 }}>
            {t("chat.extensionPending")}
          </span>
          <span style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
            {request.title}
          </span>
          {summary && (
            <span style={{ fontSize: "var(--fs-caption)", color: "var(--text-dim)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "34%", flexShrink: 1 }}>
              {summary}
            </span>
          )}
          <ExtensionWaitingCount count={waitingCount} />
          {countdown}
          <span style={{ fontSize: "var(--fs-caption)", color: "var(--text-muted)", flexShrink: 0 }}>
            {t("chat.extensionExpand")}
          </span>
        </button>
      ) : (
      <div
        ref={dialogRef}
        role="dialog"
        data-extension-method={request.method}
        aria-label={request.title}
        style={{
          pointerEvents: "auto",
          // "Full" fills the content region above the composer, keeping the overlay's padding.
          width: full ? "100%" : `min(${fitWidth ?? EXTENSION_DIALOG_BASE_WIDTH}px, 100%)`,
          maxHeight: full ? "100%" : "min(760px, 100%)",
          display: "flex",
          flexDirection: "column",
          border: "var(--hairline) solid var(--border)",
          borderRadius: "var(--radius-md)",
          background: "var(--bg)",
          boxShadow: "var(--shadow-dialog)",
          overflow: "hidden",
        }}
      >
        <div style={{ flexShrink: 1, minHeight: 0, display: "flex", alignItems: "flex-start", gap: 8, padding: "12px 14px", borderBottom: "var(--hairline) solid var(--border)", maxHeight: "50vh", overflowY: "auto" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {confirmation && session && (
              <div className="confirmation-context">
                <bdi>{sessionTitle(session) || t("appshell.untitledTask")}</bdi>
                <bdi>{projectLabel(session, t("workspace.chatTitle"))}</bdi>
              </div>
            )}
            {/* Pi's TUI shows the title verbatim, newlines included; select/input have no
                separate message field, so extensions put multi-line text here. */}
            <div style={{ color: "var(--text)", fontSize: 14, fontWeight: "var(--fw-semibold)", lineHeight: 1.45, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{request.title}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 3, color: "var(--text-dim)", fontSize: "var(--fs-micro)", fontFamily: "var(--font-mono)" }}>
              <span>{t("chat.extensionRequest")}</span>
              <ExtensionWaitingCount count={waitingCount} />
              {countdown}
            </div>
          </div>
          <button
            type="button"
            onClick={toggleFull}
            title={full ? t("chat.extensionRestoreSize") : t("chat.extensionMaximize")}
            aria-label={full ? t("chat.extensionRestoreSize") : t("chat.extensionMaximize")}
            aria-pressed={full}
            style={{
              display: "grid",
              placeItems: "center",
              width: 28,
              height: 28,
              borderRadius: "var(--radius-sm)",
              border: "var(--hairline) solid var(--border)",
              background: "var(--bg-panel)",
              color: "var(--text-muted)",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <ExtensionSizeIcon expanded={full} />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-expanded={true}
            title={t("chat.extensionCollapse")}
            aria-label={t("chat.extensionCollapse")}
            style={{
              display: "grid",
              placeItems: "center",
              width: 28,
              height: 28,
              borderRadius: "var(--radius-sm)",
              border: "var(--hairline) solid var(--border)",
              background: "var(--bg-panel)",
              color: "var(--text-muted)",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="2 3.5 5 6.5 8 3.5" />
            </svg>
          </button>
        </div>

        <div
          ref={bodyRef}
          style={{
            padding: 14,
            flex: "1 1 auto", minHeight: 0, overflowY: "auto",
          }}
        >
          {request.method === "confirm" && (
            <MarkdownBody>{request.message}</MarkdownBody>
          )}
          {request.method === "select" && (
            <div
              onKeyDown={(event) => {
                if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) return;
                const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-extension-option]"));
                const index = buttons.indexOf(event.target as HTMLElement);
                if (index < 0) return;
                event.preventDefault();
                const next = event.key === "Home" ? 0
                  : event.key === "End" ? buttons.length - 1
                  : (index + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
                buttons[next].focus({ preventScroll: true });
                buttons[next].scrollIntoView({ block: "nearest" });
              }}
              style={{ display: "grid", gap: 8 }}
            >
              {request.options.map((option, index) => (
                <div
                  key={option}
                  role="button"
                  tabIndex={0}
                  data-extension-option
                  aria-label={option}
                  ref={index === 0 ? focusFirstOption : undefined}
                  onClick={() => onRespond(request, { value: option })}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onRespond(request, { value: option });
                  }}
                  style={{
                    width: "100%",
                    padding: "9px 10px",
                    borderRadius: "var(--radius-md)",
                    border: "var(--hairline) solid var(--border)",
                    background: "var(--bg-panel)",
                    color: "var(--text)",
                    cursor: "pointer",
                    textAlign: "left",
                    fontSize: "var(--fs-body)",
                    overflowWrap: "anywhere",
                    // Match the scroller's padding so keyboard navigation never parks the
                    // option flush against the edge, where whole-pixel scroll snapping and
                    // overflow clipping cut off its focus ring.
                    scrollMargin: 14,
                  }}
                >
                  <div inert>
                    <MarkdownBody>{option}</MarkdownBody>
                  </div>
                </div>
              ))}
            </div>
          )}
          {request.method === "input" && (
            authorizationUrl && (
              <div style={{ marginBottom: 10 }}>
                <a
                  href={authorizationUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  style={{
                    display: "inline-flex",
                    maxWidth: "100%",
                    alignItems: "center",
                    gap: 7,
                    padding: "7px 10px",
                    border: "var(--hairline) solid color-mix(in srgb, var(--accent) 42%, transparent)",
                    borderRadius: "var(--radius-md)",
                    background: "color-mix(in srgb, var(--accent) 10%, transparent)",
                    color: "var(--accent)",
                    fontSize: "var(--fs-caption)",
                    fontWeight: "var(--fw-semibold)",
                    textDecoration: "none",
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M15 3h6v6" />
                    <path d="M10 14 21 3" />
                    <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
                  </svg>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {t("mcp.openAuthorization")}
                  </span>
                </a>
              </div>
            )
          )}
          {request.method === "input" && (
            <input
              autoFocus
              value={value}
              placeholder={request.placeholder}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isImeComposing(e)) submitValue();
              }}
              style={{
                width: "100%",
                padding: "9px 10px",
                borderRadius: "var(--radius-md)",
                border: "var(--hairline) solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
                outline: "none",
                fontSize: "var(--fs-body)",
              }}
            />
          )}
          {request.method === "editor" && (
            <textarea
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !isImeComposing(e)) submitValue();
              }}
              style={{
                width: "100%",
                minHeight: 220,
                padding: 10,
                borderRadius: "var(--radius-md)",
                border: "var(--hairline) solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text)",
                outline: "none",
                resize: "vertical",
                fontSize: "var(--fs-body)",
                lineHeight: 1.55,
                fontFamily: "var(--font-mono)",
              }}
            />
          )}
        </div>

        <div style={{ flexShrink: 0, display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 14px", borderTop: "var(--hairline) solid var(--border)", background: "var(--bg-panel)" }}>
          {confirmation && onBackToTasks && (
            <button type="button" className="confirmation-back" onClick={onBackToTasks}>{t("tasks.back")}</button>
          )}
          <button
            ref={cancelRef}
            autoFocus={request.method === "confirm" || (request.method === "select" && request.options.length === 0)}
            onClick={() => onRespond(request, { cancelled: true })}
            style={{
              padding: "6px 10px",
              borderRadius: "var(--radius-sm)",
              border: "var(--hairline) solid var(--border)",
              background: "var(--bg)",
              color: "var(--text-muted)",
              cursor: "pointer",
            }}
          >
             {t("chat.cancel")}
          </button>
          {request.method === "confirm" ? (
            <button
              onClick={submitValue}
              style={{
                padding: "6px 10px",
                borderRadius: "var(--radius-sm)",
                border: "var(--hairline) solid var(--accent)",
                background: "var(--accent)",
                color: "var(--accent-contrast)",
                cursor: "pointer",
              }}
            >
               {t("chat.confirm")}
            </button>
          ) : request.method !== "select" ? (
            <button
              onClick={submitValue}
              style={{
                padding: "6px 10px",
                borderRadius: "var(--radius-sm)",
                border: "var(--hairline) solid var(--accent)",
                background: "var(--accent)",
                color: "var(--accent-contrast)",
                cursor: "pointer",
              }}
            >
               {t("chat.submit")}
            </button>
          ) : null}
        </div>
      </div>
      )}
    </div>
  );
}

type ExtensionCustomRequest = Extract<ExtensionUiRequest, { method: "custom" }>;

function ExtensionCustomPanel({
  request,
  waitingCount,
  onInput,
}: {
  request: ExtensionCustomRequest;
  /** Further custom panels queued behind this one; each opens after this one closes. */
  waitingCount: number;
  onInput: (request: ExtensionCustomRequest, data: string) => void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const [collapsed, setCollapsed] = useState(false);
  const displayLines = normalizeCustomPanelLines(request.lines);
  const summary = displayLines.find((line) => line.trim())?.trim();

  useEffect(() => {
    if (!collapsed) inputRef.current?.focus();
  }, [collapsed]);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        bottom: "var(--chat-composer-inset, 0px)",
        zIndex: 95,
        display: "flex",
        alignItems: collapsed ? "flex-start" : "center",
        justifyContent: "center",
        padding: 20,
        pointerEvents: "none",
      }}
    >
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          style={{
            pointerEvents: "auto",
            display: "flex",
            alignItems: "center",
            gap: 10,
            maxWidth: "min(920px, 100%)",
            width: "100%",
            padding: "10px 12px",
            border: "var(--hairline) solid var(--border)",
            borderRadius: "var(--radius-md)",
            background: "var(--bg)",
            boxShadow: "var(--shadow-popover)",
            color: "var(--text)",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <span style={{ fontSize: "var(--fs-micro)", fontWeight: "var(--fw-semibold)", color: "var(--accent)", flexShrink: 0 }}>
            {t("chat.extensionPending")}
          </span>
          <span style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
            {t("chat.extensionPanel")}
          </span>
          {summary && (
            <span style={{ fontSize: "var(--fs-caption)", color: "var(--text-dim)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "34%", flexShrink: 1 }}>
              {summary}
            </span>
          )}
          <ExtensionWaitingCount count={waitingCount} />
          <span style={{ fontSize: "var(--fs-caption)", color: "var(--text-muted)", flexShrink: 0 }}>
            {t("chat.extensionExpand")}
          </span>
        </button>
      ) : (
      <div
        role="dialog"
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest("button")) inputRef.current?.focus();
        }}
        style={{
          pointerEvents: "auto",
          position: "relative",
          // #947: the extension already wrapped its lines to the width it asked for;
          // show them whole when that is wider than the usual 920px instead of scrolling.
          width: "max-content",
          minWidth: "min(920px, 100%)",
          maxWidth: "100%",
          maxHeight: "min(760px, 100%)",
          display: "flex",
          flexDirection: "column",
          border: "var(--hairline) solid var(--border)",
          borderRadius: "var(--radius-md)",
          background: "var(--bg)",
          boxShadow: "var(--shadow-dialog)",
          overflow: "hidden",
          outline: "none",
        }}
      >
        <textarea
          ref={inputRef}
           aria-label={t("chat.extensionInput")}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onKeyDown={(event) => {
            if (composingRef.current || isImeComposing(event)) return;
            const data = toTerminalKeyData(event);
            if (!data) return;
            event.preventDefault();
            event.stopPropagation();
            onInput(request, data);
          }}
          onInput={(event) => {
            if (composingRef.current || isImeComposing(event)) return;
            const text = event.currentTarget.value;
            event.currentTarget.value = "";
            if (text) onInput(request, text);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            const input = event.currentTarget;
            queueMicrotask(() => {
              const text = input.value;
              input.value = "";
              if (text) onInput(request, text);
            });
          }}
          onPaste={(event) => {
            event.preventDefault();
            const text = event.clipboardData.getData("text");
            if (text) onInput(request, asBracketedPaste(text));
          }}
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            padding: 0,
            border: 0,
            opacity: 0,
            pointerEvents: "none",
          }}
        />
        <div style={{ flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 12px", borderBottom: "var(--hairline) solid var(--border)" }}>
           <div style={{ color: "var(--text)", fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)" }}>{t("chat.extensionPanel")}</div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ExtensionWaitingCount count={waitingCount} />
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-expanded={true}
              title={t("chat.extensionCollapse")}
              aria-label={t("chat.extensionCollapse")}
              style={{
                display: "grid",
                placeItems: "center",
                width: 28,
                height: 28,
                borderRadius: "var(--radius-sm)",
                border: "var(--hairline) solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text-muted)",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="2 3.5 5 6.5 8 3.5" />
              </svg>
            </button>
            <button
              onClick={() => onInput(request, "\x03")}
              style={{
                padding: "5px 9px",
                borderRadius: "var(--radius-sm)",
                border: "var(--hairline) solid var(--border)",
                background: "var(--bg-panel)",
                color: "var(--text-muted)",
                cursor: "pointer",
                fontSize: "var(--fs-caption)",
              }}
            >
               {t("chat.close")}
            </button>
          </div>
        </div>
        <pre
          style={{
            margin: 0,
            padding: 14,
            minHeight: 0,
            overflow: "auto",
            background: "var(--bg-panel)",
            color: "var(--text)",
            fontFamily: "var(--font-mono)",
            fontSize: "var(--fs-body)",
            lineHeight: 1.45,
            whiteSpace: "pre",
          }}
        >
          <AnsiText text={displayLines.join("\n")} />
        </pre>
      </div>
      )}
    </div>
  );
}

function SideChatDivider() {
  const { t } = useI18n();
  return (
    <div role="separator" className="side-chat-divider">
      <span aria-hidden="true" />
      <span>{t("sideChat.divider")}</span>
      <span aria-hidden="true" />
    </div>
  );
}
