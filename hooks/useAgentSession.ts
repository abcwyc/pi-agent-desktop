"use client";

import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo, useReducer } from "react";
import type {
  AgentMessage,
  BlockingExtensionUiRequest,
  ExtensionUiRequest,
  ExtensionWidgetItem,
  SessionInfo,
  SessionTreeNode,
  ToolResultMessage,
  UserMessage,
} from "@/lib/types";
import { readAgentRunActivity, readConnectedRunActivity } from "@/lib/agent-run-state";
import { isBlockingExtensionUiRequest } from "@/lib/browser-notifications";
import { normalizeToolCalls } from "@/lib/normalize";
import { attachmentAwareTitle, splitAttachedFiles } from "@/lib/chat-attachments";
import { getUserMessageDraftImages, getUserMessageText } from "@/lib/user-message-content";
import { isMissingModelCredentials, planFailedTurnRetry } from "@/lib/provider-error";
import { isPromptRejectedError, sendAgentCommand } from "@/lib/agent-client";
import { missingCwdFromBody } from "@/lib/missing-cwd";
import { mergeComposerQueueSnapshot, type ComposerQueueActionResult, type PendingComposerMessage } from "@/lib/composer-queue-types";
import { fetchWithRetry } from "@/lib/fetch-timeout";
import type { ModelScopeWarning } from "@/lib/model-scope-warnings";
import { rememberScrollPosition, sessionScrollTops } from "@/lib/scroll-memory";
import {
  deleteSessionViewSnapshot,
  getSessionViewSnapshot,
  setSessionViewSnapshot,
} from "@/lib/session-view-cache";
import { clearDraft, getDraft, rekeyDraft, restoreDraftSubmission } from "@/lib/draft-store";
import { getPreferredToolPreset, setPreferredToolPreset } from "@/lib/tool-preset-preference";
import { CONFIGURED_TOOL_PRESET, getPresetFromToolNames, getToolNamesForPreset, type ToolEntry, type ToolPreset } from "@/lib/tool-presets";
import type { SessionStatsInfo } from "@/lib/pi-types";
import { mergeSessionStats, type SessionFileStats } from "@/lib/session-stats";
import { userMessageKey } from "@/lib/prompt-recovery";
import { createIdleMessageReads, entriesAfter } from "@/lib/idle-message-read";
import { isHiddenCustomMessage } from "@/lib/message-display";
import {
  AgentEventConnection,
  canReleaseHiddenEventStream,
  SESSION_LEASE_TIMEOUT_MS,
  sessionLeaseShowsActivity,
  type SessionLeaseReply,
} from "@/lib/agent-event-connection";
import { HIDDEN_PAGE_GRACE_MS } from "@/hooks/usePageHidden";
import { AGENT_EVENT_HEARTBEAT_MS, isNestedToolExecutionEvent, isSystemMessageEvent } from "@/lib/agent-event-wire";
import { getToolExecutionProgress } from "@/lib/tool-execution-progress";
import { CODEMODE_TOOL_NAME, getCodemodeProgress } from "@/lib/codemode-view";
import { updateExtensionWidgets } from "@/lib/extension-widgets";
import { createShownNotices, extensionErrorMessage } from "@/lib/startup-issues";
import { bareMcpOpensSettings } from "@/lib/mcp-command";
import type { SettingsSection } from "@/lib/settings-navigation";
import type { CacheWarmingInfo, ExtensionStatusItem, LeafChangeOptions, RoutedModelInfo } from "@/lib/types";
import {
  enqueueExtensionUiRequest,
  removeExtensionUiRequest,
  retainExtensionUiRequests,
  upsertExtensionUiRequest,
} from "@/lib/extension-ui-queue";
import {
  CHAT_SCROLL_REATTACH_TOLERANCE,
  CHAT_SCROLL_TAIL_TOLERANCE,
  getLiveFollowAttached,
  isScrollAtTail,
  shouldShowScrollToLatest,
} from "@/lib/chat-lazy-load";
import { findChatScrollAnchor, type ChatScrollPosition } from "@/lib/chat-scroll-position";
import { useI18n } from "@/hooks/useI18n";
import { createSideChat, SIDE_REFUSAL_MESSAGES } from "@/lib/side-chat-client";
import { branchSummaryHolds, useBranchSummary } from "@/hooks/useBranchSummary";
import { compactNoopMessage, useCompactNotice } from "@/hooks/useCompactNotice";
import { useScopeWarningDismissal } from "@/hooks/useScopeWarningDismissal";
import { useAbortRetry } from "@/hooks/useAbortRetry";
import { useForkAgentEvents, type PendingBash, type SummarizationRetry } from "@/hooks/useForkAgentEvents";
import {
  INITIAL_STREAMING_STATE,
  streamReducer,
  type ClientAssistantMessageEvent,
} from "@/lib/streaming-message";

export interface SessionData {
  sessionId: string;
  filePath: string;
  totalActiveMs: number;
  tree: SessionTreeNode[];
  leafId: string | null;
  toolNames?: string[];
  /** Opaque freshness token for the session view cache (summary tree reads). */
  snapshotRevision?: string | null;
  /** "summary" when `tree` carries the body-free navigation format. */
  treeFormat?: "summary";
  context: {
    messages: AgentMessage[];
    entryIds: string[];
    oldestEntryId: string | null;
    hasMore: boolean;
    thinkingLevel: string;
    model: { provider: string; modelId: string } | null;
  };
  /** Cumulative usage over ALL session-file entries (incl. compacted history). */
  stats?: SessionFileStats;
  /** True when GET ?force=1 dropped a stale live wrapper and rebuilt from disk. */
  wrapperRebuilt?: boolean;
}

interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

interface CompactCommandResult {
  tokensBefore?: number;
  estimatedTokensAfter?: number;
}

interface LastAssistantTextResponse {
  text?: string;
}

type AgentStateResponse = {
  model?: { provider: string; id: string };
  contextUsage?: { percent: number | null; contextWindow: number; tokens: number | null } | null;
  systemPrompt?: string;
  thinkingLevel?: string;
  isStreaming?: boolean;
  isPromptRunning?: boolean;
  /** Read through readAgentRunActivity() (lib/agent-run-state.ts), not on their own. */
  isRunning?: boolean;
  isAgentRunActive?: boolean;
  isBashRunning?: boolean;
  isCompacting?: boolean;
  /** In-memory partial assistant message, present while a run is streaming. */
  streamingMessage?: AgentMessage;
  extensionStatuses?: ExtensionStatusItem[];
  extensionWidgets?: ExtensionWidgetItem[];
  routedModel?: RoutedModelInfo;
  cacheWarming?: CacheWarmingInfo;
  queuedMessages?: { steering?: string[]; followUp?: string[]; pending?: PendingComposerMessage[]; pendingVersion?: number } | null;
  autoCompactionEnabled?: boolean;
  autoRetryEnabled?: boolean;
  steeringMode?: string;
  followUpMode?: string;
};

export interface QueuedMessages {
  steering: string[];
  followUp: string[];
  pending?: PendingComposerMessage[];
  pendingVersion?: number;
}

function mergeQueuedMessages(previous: QueuedMessages, q?: AgentStateResponse["queuedMessages"]): QueuedMessages {
  return { steering: q?.steering ?? [], followUp: q?.followUp ?? [], ...mergeComposerQueueSnapshot(previous, q ?? {}) };
}

type ExtensionUiDialogRequest = Extract<ExtensionUiRequest, { method: "select" | "confirm" | "input" | "editor" }>;
type ExtensionUiCustomRequest = Extract<ExtensionUiRequest, { method: "custom" }>;
export type NoticeType = "info" | "success" | "warning" | "error";

export type NoticeItem = {
  id: string;
  message: string;
  type: NoticeType;
  /** Override only brief action feedback; errors keep the default duration. */
  durationMs?: number;
  exiting?: boolean;
};

type NoticeState = {
  visible: NoticeItem[];
  pending: NoticeItem[];
};

type NoticeAction =
  | { type: "add"; notice: NoticeItem }
  | { type: "mark_oldest_exiting" }
  | { type: "remove"; id: string };

export type AgentPhase =
  | { kind: "waiting_model" }
  | { kind: "running_command" }
  | { kind: "running_tools"; tools: { id: string; name: string; progress?: string }[] }
  | null;

export interface CompactResultInfo {
  reason: "manual" | "threshold" | "overflow" | "auto" | string;
  tokensBefore: number;
  estimatedTokensAfter: number;
}

export interface SlashCommandInfo {
  name: string;
  description?: string;
  source: "extension" | "prompt" | "skill";
  sourceInfo?: {
    path: string;
    source: string;
    scope: "user" | "project" | "temporary";
    origin: "package" | "top-level";
    baseDir?: string;
  };
}

export type BuiltinSlashCommandResult =
  | { handled: false }
  | { handled: true; message?: string; error?: string; action?: "openSessionStats" | "openSettings" | "openSideChat" };

/** How a run ended, for completion feedback: `aborted` when it was stopped rather than finished. */
export interface AgentEndInfo {
  aborted: boolean;
  /** Top-level tool calls this view saw during the run (a run joined mid-way undercounts). */
  toolCalls?: number;
  /** Wall time since this view saw the run start. */
  durationMs?: number;
}

export interface UseAgentSessionOptions {
  session: SessionInfo | null;
  sessionRunning?: boolean;
  newSessionCwd: string | null;
  newSessionDraftKey: string | null;
  /** Hidden model-only workspace: always no tools and no shell commands. */
  chatWorkspace?: boolean;
  /** A run ended; `aborted` when it was stopped rather than finished (pi's `agent_settled.aborted`). */
  onAgentEnd?: (end: AgentEndInfo) => void;
  /** An extension's `ctx.shutdown()` ended this session's runtime, as pi quits. Its file may remain. */
  onSessionEnded?: (sessionId: string) => void;
  onAttentionNeeded?: (request: BlockingExtensionUiRequest) => void;
  onSessionCreated?: (session: SessionInfo, sourceDraftKey: string) => void;
  onSessionForked?: (newSessionId: string) => void;
  /** C1 (`/side`, ADR 0007): a side chat was forked from this session; open its tab.
   *  `prompt` is the first message the tab sends, or null to start empty. */
  onSideSession?: (session: SessionInfo, prompt: string | null) => void;
  modelsRefreshKey?: number;
  chatInputRef?: React.RefObject<ChatInputHandle | null>;
  onBranchDataChange?: (tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null, options?: LeafChangeOptions) => void, locked: boolean) => void;
  onSystemPromptChange?: (prompt: string | null) => void;
  onSystemToolsChange?: (tools: ToolEntry[] | null) => void;
  /** Registers an action that lazily starts the session and loads its prompt and tools. */
  onSystemInfoLoaderChange?: (
    loader: ((kind: "system" | "tools" | "mcp") => Promise<void>) | null,
  ) => void;
  onSessionStatsPanelOpen?: () => void;
  /** Opens Settings on a section; a bare `/mcp` the built-in MCP extension owns opens Settings › MCP. */
  onOpenSettings?: (section: SettingsSection) => void;
  setToolPreset?: (preset: ToolPreset) => void;
  deferInitialScroll?: boolean;
  onScrollPositionChange?: (sessionId: string, position: ChatScrollPosition) => void;
}

export type ThinkingLevelOption = "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
type ConcreteThinkingLevel = Exclude<ThinkingLevelOption, "auto">;

function asConcreteThinkingLevel(value?: string | null): ConcreteThinkingLevel | null {
  if (!value || value === "auto") return null;
  return value as ConcreteThinkingLevel;
}

// Session id -> user entry being edited. ChatWindow remounts per session, so a
// pending edit lives here as long as that session's in-memory draft does.
const pendingHistoryEdits = new Map<string, string>();

const PROMPT_SETTLE_INITIAL_DELAY_MS = 800;
const PROMPT_SETTLE_POLL_MS = 600;
const PROMPT_SETTLE_MAX_MS = 20_000;
const EVENT_STREAM_IDLE_GRACE_MS = 30_000;
const AGENT_STATE_RECONCILE_MS = 15_000;
const BASH_STATE_RECONCILE_MS = 1_000;
const EVENT_STREAM_READY_TIMEOUT_MS = 60_000;
const EVENT_STREAM_RECONNECT_DELAY_MS = 1_000;
const SESSION_LEASE_RENEW_INTERVAL_MS = 30_000;
// A ready stream silent for two and a half heartbeats is dead (AgentEventConnection reconnects).
const EVENT_STREAM_STALE_MS = AGENT_EVENT_HEARTBEAT_MS * 2.5;
type SessionLeaseOutcome = SessionLeaseReply | "unanswered" | null;
// Retry temporary model-list failures without requiring a page refresh.
const MODELS_RETRY_DELAYS_MS = [2_000, 5_000, 10_000];
/** Longest the model list waits for the session read before it is requested anyway. */
const MODELS_AFTER_SESSION_MAX_WAIT_MS = 1_500;
const MAX_NOTICES = 5;
const NOTICE_VISIBLE_MS = 5000;
const NOTICE_EXIT_ANIMATION_MS = 180;
// A session's startup issues come with every stream it opens (lib/rpc-manager.ts): this page
// shows each once, through reconnects and returns to the session.
const isFirstNoticeShowing = createShownNotices();
function createNoticeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function markOldestNoticeExiting(notices: NoticeItem[]): NoticeItem[] {
  const index = notices.findIndex((notice) => !notice.exiting);
  if (index === -1) return notices;
  return notices.map((notice, i) => (
    i === index ? { ...notice, exiting: true } : notice
  ));
}

function fillPendingNotices(visible: NoticeItem[], pending: NoticeItem[]): NoticeState {
  let nextVisible = visible;
  let nextPending = pending;
  while (nextPending.length > 0 && nextVisible.length < MAX_NOTICES) {
    const [next, ...rest] = nextPending;
    nextVisible = [...nextVisible, next];
    nextPending = rest;
  }
  if (nextPending.length > 0 && !nextVisible.some((notice) => notice.exiting)) {
    nextVisible = markOldestNoticeExiting(nextVisible);
  }
  return { visible: nextVisible, pending: nextPending };
}

function noticeReducer(state: NoticeState, action: NoticeAction): NoticeState {
  switch (action.type) {
    case "add": {
      // Identical retries (for example repeated Edit from here clicks) should
      // not create a stack of notices for one unchanged user action.
      if (state.visible.some((notice) => notice.id === action.notice.id)
        || state.pending.some((notice) => notice.id === action.notice.id)) return state;
      if (state.visible.some((notice) => notice.exiting) || state.visible.length >= MAX_NOTICES) {
        return {
          visible: state.visible.some((notice) => notice.exiting)
            ? state.visible
            : markOldestNoticeExiting(state.visible),
          pending: [...state.pending, action.notice],
        };
      }
      return { ...state, visible: [...state.visible, action.notice] };
    }
    case "mark_oldest_exiting":
      return { ...state, visible: markOldestNoticeExiting(state.visible) };
    case "remove": {
      const visible = state.visible.filter((notice) => notice.id !== action.id);
      return fillPendingNotices(visible, state.pending);
    }
    default:
      return state;
  }
}

function readCompactResult(result: unknown, reason: string): CompactResultInfo | null {
  if (!result || typeof result !== "object") return null;
  const r = result as CompactCommandResult;
  if (typeof r.tokensBefore !== "number" || typeof r.estimatedTokensAfter !== "number") return null;
  return { reason, tokensBefore: r.tokensBefore, estimatedTokensAfter: r.estimatedTokensAfter };
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  setText: (text: string) => void;
  pasteText: (text: string) => void;
  insertIfEmpty: (content: string) => void;
  replaceMessage: (message: UserMessage) => boolean;
  prependText: (text: string) => void;
  addImages: (files: File[]) => void;
  rekeyDraft: (previousKey: string, nextKey: string) => void;
  restoreSubmission: (text: string, images?: Array<{ data: string; mimeType: string }>, targetDraftKey?: string) => void;
}

export interface AttachedImage {
  data: string;
  mimeType: string;
  previewUrl: string;
}

type SelectedModel = { provider: string; modelId: string };
type ModelEntry = { id: string; name: string; provider: string; providerName?: string };
type ModelsResponse = {
  models: Record<string, string>;
  modelList?: ModelEntry[];
  defaultModel?: SelectedModel | null;
  defaultThinkingLevel?: string | null;
  savedDefaultThinkingLevel?: string | null;
  thinkingLevels?: Record<string, string[]>;
  thinkingLevelMaps?: Record<string, Record<string, string | null>>;
  thinkingLevelPins?: Record<string, string>;
  modelError?: string;
  modelScopeWarnings?: ModelScopeWarning[];
};

/** `clear_queue` and `abort`: queued texts and images. */
type RecalledPrompts = { steering?: string[]; followUp?: string[]; images?: Array<{ data: string; mimeType: string }> };

type SlashCommandsResponse = {
  commands?: SlashCommandInfo[];
};

/** Reads and clears the finished run's size for onAgentEnd. */
function takeRunStats(
  ref: { current: { startedAt: number; toolCalls: number } | null },
  aborted: boolean,
): AgentEndInfo {
  const stats = ref.current;
  ref.current = null;
  if (!stats) return { aborted };
  return { aborted, toolCalls: stats.toolCalls, durationMs: Date.now() - stats.startedAt };
}

export function useAgentSession(opts: UseAgentSessionOptions) {
  const {
    session, newSessionCwd, newSessionDraftKey, onAgentEnd, onSessionEnded, onAttentionNeeded, onSessionCreated, onSessionForked, onSideSession,
    modelsRefreshKey, onBranchDataChange, onSystemPromptChange, onSystemToolsChange, onSystemInfoLoaderChange, onSessionStatsPanelOpen,
    onOpenSettings, chatWorkspace = false,
  } = opts;
  const { t } = useI18n();

  const isNew = session === null && newSessionCwd !== null;

  const [data, setData] = useState<SessionData | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [error, setError] = useState<string | null>(null);
  const [activeLeafId, setActiveLeafId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [activeToolResults, setActiveToolResults] = useState<Map<string, ToolResultMessage>>(new Map());
  const [entryIds, setEntryIds] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [streamState, dispatch] = useReducer(streamReducer, INITIAL_STREAMING_STATE);
  const [agentRunning, setAgentRunning] = useState(false);
  const [bashRunning, setBashRunning] = useState(false);
  const [pendingBash, setPendingBash] = useState<PendingBash | null>(null);
  // Retry backoff for compaction/branch-summary regeneration (SDK 0.86
  // `summarization_retry_*`): shown next to the compact indicator so a
  // stuck-looking "Compacting…" explains itself.
  const [summarizationRetry, setSummarizationRetry] = useState<SummarizationRetry | null>(null);
  const [modelNames, setModelNames] = useState<Record<string, string>>({});
  const [modelList, setModelList] = useState<ModelEntry[]>([]);
  const [modelError, setModelError] = useState<string | null>(null);
  // An empty list means "no provider connected" only once it has been read.
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [modelScopeWarnings, setModelScopeWarnings] = useState<ModelScopeWarning[]>([]);
  const { visibleModelScopeWarnings, dismissModelScopeWarnings } = useScopeWarningDismissal(modelScopeWarnings);
  const [modelThinkingLevels, setModelThinkingLevels] = useState<Record<string, string[]>>({});
  const [modelThinkingLevelMaps, setModelThinkingLevelMaps] = useState<Record<string, Record<string, string | null>>>({});
  const [newSessionModel, setNewSessionModel] = useState<SelectedModel | null>(null);
  const [newSessionDefaultModel, setNewSessionDefaultModel] = useState<SelectedModel | null>(null);
  const [toolPreset, setToolPreset] = useState<ToolPreset>(
    chatWorkspace ? "none" : CONFIGURED_TOOL_PRESET,
  );
  const [newSessionThinkingLevel, setNewSessionThinkingLevel] = useState<ConcreteThinkingLevel | null>(null);
  const [newSessionDefaultThinkingLevel, setNewSessionDefaultThinkingLevel] = useState<ConcreteThinkingLevel | null>(null);
  const [savedDefaultThinkingLevel, setSavedDefaultThinkingLevel] = useState<ConcreteThinkingLevel | null>(null);
  const [currentThinkingOverride, setCurrentThinkingOverride] = useState<ConcreteThinkingLevel | null>(null);
  const [liveThinkingLevel, setLiveThinkingLevel] = useState<ConcreteThinkingLevel | null>(null);
  const [retryInfo, setRetryInfo] = useState<{ attempt: number; maxAttempts: number; errorMessage?: string } | null>(null);
  const [contextUsage, setContextUsage] = useState<{ percent: number | null; contextWindow: number; tokens: number | null } | null>(null);
  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [forkingEntryId, setForkingEntryId] = useState<string | null>(null);
  const [currentModelOverride, setCurrentModelOverride] = useState<{ provider: string; modelId: string } | null>(null);
  const [liveModel, setLiveModel] = useState<{ provider: string; modelId: string } | null>(null);
  // Under a virtual model: where the latest response was routed (pi's footer "auto → …").
  const [routedModel, setRoutedModel] = useState<RoutedModelInfo | null>(null);
  const [cacheWarming, setCacheWarming] = useState<CacheWarmingInfo | null>(null);
  const [pendingModel, setPendingModel] = useState<{ provider: string; modelId: string } | null>(null);
  const [modelSwitching, setModelSwitching] = useState(false);
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactError, setCompactError] = useState<string | null>(null);
  const [compactResult, setCompactResult] = useState<CompactResultInfo | null>(null);
  const { compactNotice, setCompactNotice, reportCompactFailure } = useCompactNotice({ compactError, setCompactError, setCompactResult });
  const [agentPhase, setAgentPhase] = useState<AgentPhase>(null);
  const [promptAnchorActive, setPromptAnchorActive] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [slashCommands, setSlashCommands] = useState<SlashCommandInfo[]>([]);
  const [slashCommandsLoading, setSlashCommandsLoading] = useState(false);
  const [noticeState, dispatchNotice] = useReducer(noticeReducer, { visible: [], pending: [] });
  const [sessionStatsOverride, setSessionStatsOverride] = useState<SessionStatsInfo | null>(null);
  const [extensionDialogs, setExtensionDialogs] = useState<ExtensionUiDialogRequest[]>([]);
  const [extensionCustomUis, setExtensionCustomUis] = useState<ExtensionUiCustomRequest[]>([]);
  // Open extension dialogs and panels, read by a fresh composer's session_start stream.
  const extensionUiCountRef = useRef(0);
  extensionUiCountRef.current = extensionDialogs.length + extensionCustomUis.length;
  const [extensionStatuses, setExtensionStatuses] = useState<ExtensionStatusItem[]>([]);
  const [extensionWidgets, setExtensionWidgets] = useState<ExtensionWidgetItem[]>([]);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessages>({ steering: [], followUp: [] });

  const eventConnectionRef = useRef<AgentEventConnection | null>(null);
  const eventStreamGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventStreamGraceGenerationRef = useRef(0);
  const eventStreamGraceActiveRef = useRef(false);
  // True while a hidden page has let go of the selected session's idle stream
  // (HTTP/1.1 allows a browser six connections per origin, shared by its tabs).
  const eventStreamReleasedRef = useRef(false);
  // Moves on each time a released stream is opened again, so the release
  // effect arms its grace anew for a page still hidden.
  const [eventStreamReattachCount, setEventStreamReattachCount] = useState(0);
  // The lease request in flight: the renewal tick and the release check share it.
  const leaseRequestRef = useRef<{ sid: string; promise: Promise<SessionLeaseOutcome> } | null>(null);
  const reattachEventStreamRef = useRef<(sid: string) => void>(() => {});
  const sessionIdRef = useRef<string | null>(session?.id ?? null);
  const [appliedIdentity, setAppliedIdentity] = useState<string | null>(session?.id ?? null);
  // Bumped whenever the applied session identity changes: two loads of the
  // SAME session id (A -> B -> A) must still be distinguishable, so a
  // straggler async refresh from the first A load cannot overwrite state
  // written after the second A load landed.
  const sessionGenerationRef = useRef(0);
  // Size of the run in flight, reported with onAgentEnd (the star prompt's "complex task").
  const runStatsRef = useRef<{ startedAt: number; toolCalls: number } | null>(null);
  const pendingInitialScrollTopRef = useRef<number | null>(null);
  const endedSessionRef = useRef<string | null>(null);
  const sessionPropIdRef = useRef<string | null>(session?.id ?? null);
  // False while the session carries no tool selection of its own, so its loadout
  // follows settings.json defaultTools and the picker must say so rather than
  // labelling it with whichever preset the resolved tools happen to match.
  const sessionToolsPinnedRef = useRef(false);
  const agentRunningRef = useRef(false);
  const sdkAgentActiveRef = useRef(false);
  const rpcPromptPendingRef = useRef(false);
  const notifiedPromptRunIdRef = useRef(-1);
  const bashRunningRef = useRef(false);
  const bashRecoveryIdRef = useRef(0);
  const handleAgentEventRef = useRef<((event: AgentEvent) => void) | null>(null);
  const initialScrollDoneRef = useRef(Boolean(opts.deferInitialScroll));
  const lastUserMsgRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollToUserRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const previousScrollTopRef = useRef(0);
  const liveFollowFrameRef = useRef<number | null>(null);
  const executeBashRef = useRef<(command: string, excludeFromContext: boolean) => Promise<void> | undefined>(undefined);
  const handleNavigateRef = useRef<((entryId: string) => Promise<boolean>) | undefined>(undefined);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const messageContentRef = useRef<HTMLDivElement | null>(null);
  const ensuringNewSessionRef = useRef<Promise<string | null> | null>(null);
  // The command list as last loaded, and the get_commands request under way, if
  // any. A bare /mcp reads them to tell whose /mcp it is (handleBuiltinSlashCommand).
  // The generation moves on with every request and every clear, and only a request
  // still current writes its answer: one that set_tools outdated (or a newer request)
  // would otherwise put back the list of a session that is no longer there.
  const slashCommandsRef = useRef<SlashCommandInfo[]>([]);
  const slashCommandsLoadRef = useRef<Promise<SlashCommandInfo[] | null> | null>(null);
  const slashCommandsGenerationRef = useRef(0);
  const newSessionPromotedRef = useRef(false);
  // Set by promoteNewSession: the identity change it causes (draft key -> real
  // id) is the same live conversation, not a session switch.
  const promotedIdentityRef = useRef<{ from: string; to: string } | null>(null);
  const promotedLoadRef = useRef(false);
  /** The opening read of the current session; the model list is requested after it. */
  const sessionOpenLoadRef = useRef<Promise<unknown> | null>(null);
  const newSessionModelOverrideRef = useRef<SelectedModel | null>(null);
  const thinkingLevelOverrideRef = useRef<ConcreteThinkingLevel | null>(null);
  const thinkingLevelPinsRef = useRef<Record<string, string>>({});
  const defaultThinkingLevelRef = useRef<ConcreteThinkingLevel | null>(null);
  const promptRunIdRef = useRef(0);
  const optimisticUserMessageKeyRef = useRef<string | null>(null);
  const modelSwitchPendingRef = useRef(false);
  const draftKeyAliasesRef = useRef(new Map<string, string>());
  const sessionHookMountedRef = useRef(true);
  // In-flight session reads, keyed by session id (or force:<id> for fresh reads).
  const loadFlightsRef = useRef(new Map<string, Promise<unknown>>());
  // Latest settled view state, readable from the unmount cleanup without
  // re-subscribing it. Assigned every render like sessionPropIdRef below.
  const dataRef = useRef<SessionData | null>(null);
  const messagesRef = useRef<AgentMessage[]>([]);
  const entryIdsRef = useRef<string[]>([]);
  const activeLeafIdRef = useRef<string | null>(null);
  const historyCursorRef = useRef<string | null>(null);
  const hasEarlierMessagesRef = useRef(false);

  sessionPropIdRef.current = session?.id ?? null;
  dataRef.current = data;
  messagesRef.current = messages;
  entryIdsRef.current = entryIds;
  activeLeafIdRef.current = activeLeafId;
  historyCursorRef.current = historyCursor;
  hasEarlierMessagesRef.current = hasEarlierMessages;

  if (!eventConnectionRef.current) {
    eventConnectionRef.current = new AgentEventConnection({
      createSource: (sid, resume) => new EventSource(
        `/api/agent/${encodeURIComponent(sid)}/events${resume ? `?resume=${encodeURIComponent(resume)}` : ""}`,
      ),
      onEvent: (event) => handleAgentEventRef.current?.(event as AgentEvent),
      shouldMaintain: (sid) => (
        sessionHookMountedRef.current
        && endedSessionRef.current !== sid
        && sessionIdRef.current === sid
        && (
          agentRunningRef.current
          || eventStreamGraceActiveRef.current
          || (sessionPropIdRef.current === sid && !eventStreamReleasedRef.current)
        )
      ),
      readinessTimeoutMs: EVENT_STREAM_READY_TIMEOUT_MS,
      reconnectDelayMs: EVENT_STREAM_RECONNECT_DELAY_MS,
      staleAfterMs: EVENT_STREAM_STALE_MS,
      onUnexpectedError: (error) => {
        console.error("Failed to maintain the agent event stream:", error);
      },
    });
  }

  const setToolPresetState = opts.setToolPreset ?? setToolPreset;
  const existingSessionId = session?.id;

  useLayoutEffect(() => {
    if (chatWorkspace) {
      setToolPresetState("none");
      return;
    }
    if (!existingSessionId && (!isNew || sessionIdRef.current)) return;
    setToolPresetState(getPreferredToolPreset());
  }, [chatWorkspace, existingSessionId, isNew, setToolPresetState]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    // Scroll the chat container itself instead of scrolling a sentinel element
    // into view: that propagates to every scrollable ancestor, and on mobile
    // the keyboard-shifted document layer visibly jumps the whole app while
    // streaming content follows the tail.
    container.scrollTo({ top: container.scrollHeight, behavior });
    previousScrollTopRef.current = container.scrollTop;
  }, []);

  // Explicit jump-to-latest attaches live follow immediately so streaming
  // growth during the smooth scroll does not strand the viewport mid-page.
  const resumeLiveFollow = useCallback(() => {
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    scrollToBottom("smooth");
  }, [scrollToBottom]);

  // ── Render-phase session-switch bookkeeping ──
  // Save the departing session's scroll position now, while the DOM still
  // shows it: the message list is emptied in this same commit and the browser
  // clamps scrollTop to 0 before any effect cleanup runs — a cleanup-time
  // read would record 0 for every switch (#scroll-restore).
  const sessionIdentity = isNew
    ? (newSessionDraftKey ?? "new")
    : (existingSessionId ?? "");
  const promotedIdentity = promotedIdentityRef.current;
  if (
    sessionIdentity !== appliedIdentity
    && promotedIdentity?.from === appliedIdentity
    && promotedIdentity.to === sessionIdentity
  ) {
    // A new session got its id after the first send. Resetting here emptied
    // the transcript and showed "loading" until the reload landed, so the
    // message just sent vanished and came back. Keep the view; the load
    // effect below still re-reads the session, without the loading state.
    promotedLoadRef.current = true;
    setAppliedIdentity(sessionIdentity);
  } else if (sessionIdentity !== appliedIdentity) {
    const previousIdentity = appliedIdentity;
    setAppliedIdentity(sessionIdentity);
    sessionGenerationRef.current += 1;
    runStatsRef.current = null;
    if (previousIdentity && scrollContainerRef.current) {
      const container = scrollContainerRef.current;
      rememberScrollPosition(previousIdentity, container);
      if (opts.onScrollPositionChange) {
        if (isScrollAtTail(container.scrollTop, container.clientHeight, container.scrollHeight)) {
          opts.onScrollPositionChange(previousIdentity, { atBottom: true });
        } else {
          const viewportTop = container.getBoundingClientRect().top;
          const candidates = Array.from(
            container.querySelectorAll<HTMLElement>("[data-entry-id]:not([data-message-role])"),
          ).map((element) => {
            const rect = element.getBoundingClientRect();
            return { entryId: element.dataset.entryId ?? "", top: rect.top, bottom: rect.bottom };
          }).filter((candidate) => candidate.entryId);
          const anchor = findChatScrollAnchor(candidates, viewportTop);
          if (anchor) {
            opts.onScrollPositionChange(previousIdentity, {
              atBottom: false,
              ...anchor,
              oldestEntryId: historyCursor,
            });
          }
        }
      }
    }
    pendingInitialScrollTopRef.current = sessionScrollTops.get(sessionIdentity) ?? null;
    initialScrollDoneRef.current = Boolean(opts.deferInitialScroll);
    sessionIdRef.current = isNew ? null : existingSessionId ?? null;
    agentRunningRef.current = false;
    bashRunningRef.current = false;
    setData(null);
    setLoading(!isNew);
    setError(null);
    setActiveLeafId(null);
    setMessages([]);
    setActiveToolResults(new Map());
    setEntryIds([]);
    setHistoryCursor(null);
    setHasEarlierMessages(false);
    dispatch({ type: "end" });
    setAgentRunning(false);
    setBashRunning(false);
    setPendingBash(null);
    setIsCompacting(false);
    setCompactError(null);
    setCompactNotice(null);
    setCompactResult(null);
    setRetryInfo(null);
    setSummarizationRetry(null);
    setAgentPhase(null);
    setContextUsage(null);
    setSystemPrompt(null);
    setExtensionStatuses([]);
    setExtensionWidgets([]);
    setQueuedMessages({ steering: [], followUp: [] });
    setLiveModel(null);
    setRoutedModel(null);
    setCacheWarming(null);
    setLiveThinkingLevel(null);
  }

  const currentModel = currentModelOverride ?? liveModel ?? data?.context.model ?? pendingModel ?? null;
  const displayModel = isNew
    ? (newSessionModel ?? newSessionDefaultModel)
    : currentModel ?? (data?.context.messages.length === 0 ? newSessionDefaultModel : null);
  const contextThinkingLevel = asConcreteThinkingLevel(
    data?.context.thinkingLevel && data.context.thinkingLevel !== "off"
      ? data.context.thinkingLevel
      : null,
  );
  const currentThinkingLevel = currentThinkingOverride ?? liveThinkingLevel ?? contextThinkingLevel;
  const displayThinkingLevel = isNew
    ? (newSessionThinkingLevel ?? newSessionDefaultThinkingLevel)
    : currentThinkingLevel ?? (data?.context.messages.length === 0 ? newSessionDefaultThinkingLevel : null);
  const composerDraftKey = session?.id ?? newSessionDraftKey ?? undefined;

  const syncLiveModel = useCallback((state?: AgentStateResponse) => {
    setLiveModel(state?.model
      ? { provider: state.model.provider, modelId: state.model.id }
      : null);
    if (state?.thinkingLevel !== undefined) {
      setLiveThinkingLevel(asConcreteThinkingLevel(state.thinkingLevel));
    }
    setRoutedModel(state?.routedModel ?? null);
    setCacheWarming(state?.cacheWarming ?? null);
  }, []);

  const resolveComposerDraftKey = useCallback((key: string | undefined) => {
    if (!key) return undefined;
    let resolved = key;
    const visited = new Set<string>();
    while (!visited.has(resolved)) {
      visited.add(resolved);
      const next = draftKeyAliasesRef.current.get(resolved);
      if (!next) break;
      resolved = next;
    }
    return resolved;
  }, []);

  const restoreSubmission = useCallback((
    text: string,
    images: readonly Pick<AttachedImage, "data" | "mimeType">[] | undefined,
    targetDraftKey: string | undefined,
  ) => {
    const draftImages = images?.map(({ data, mimeType }) => ({ data, mimeType }));
    const destinationDraftKey = resolveComposerDraftKey(targetDraftKey);
    if (
      !sessionHookMountedRef.current
      && !newSessionPromotedRef.current
      && targetDraftKey === newSessionDraftKey
    ) return;
    const input = opts.chatInputRef?.current;
    if (input) {
      input.restoreSubmission(text, draftImages, destinationDraftKey);
    } else if (destinationDraftKey) {
      restoreDraftSubmission(destinationDraftKey, text, draftImages);
    }
  }, [newSessionDraftKey, opts.chatInputRef, resolveComposerDraftKey]);

  // Editing a past message only prefills the composer; the branch moves when it is sent,
  // so cancelling or reloading never hides the rest of the conversation.
  const [editEntryId, setEditEntryId] = useState(() => {
    const sid = session?.id;
    if (sid && !getDraft(sid)) pendingHistoryEdits.delete(sid);
    return (sid && pendingHistoryEdits.get(sid)) || null;
  });
  const setEdit = useCallback((entryId: string | null) => {
    if (!session?.id) return;
    if (entryId) pendingHistoryEdits.set(session.id, entryId);
    else pendingHistoryEdits.delete(session.id);
    setEditEntryId(entryId);
  }, [session?.id]);
  const cancelEdit = useCallback(() => setEdit(null), [setEdit]);

  const sessionStats = useMemo(() => {
    const selectedModelKey = currentModel ? `${currentModel.provider}/${currentModel.modelId}` : undefined;
    if (sessionStatsOverride) {
      return {
        ...sessionStatsOverride,
        totalActiveMs: data?.totalActiveMs,
        ...(contextUsage ? { contextUsage } : {}),
        ...(selectedModelKey ? { selectedModelKey } : {}),
      };
    }
    const fileStats = data?.stats;
    const stats = mergeSessionStats(fileStats, data?.context.messages ?? [], messages);
    if (stats.tokens.total === 0 && messages.length === 0 && !fileStats) return null;
    return {
      sessionFile: data?.filePath || undefined,
      sessionId: sessionIdRef.current ?? session?.id ?? "",
      sessionName: session?.name,
      ...stats,
      totalActiveMs: data?.totalActiveMs,
      ...(contextUsage ? { contextUsage } : {}),
      ...(cacheWarming ? { cacheWarming } : {}),
      ...(selectedModelKey ? { selectedModelKey } : {}),
    } satisfies SessionStatsInfo;
  }, [messages, sessionStatsOverride, contextUsage, cacheWarming, currentModel, data?.context.messages, data?.filePath, data?.totalActiveMs, data?.stats, session?.id, session?.name]);

  // Re-connecting to a run already in flight (page refresh mid-stream, or a
  // session opened while the agent works): seed the streaming bubble from the
  // wrapper's in-memory message so the partial output is not dropped.
  const seedStreamingSnapshot = useCallback((message: unknown): boolean => {
    if (!message || typeof message !== "object" || (message as { role?: unknown }).role !== "assistant") return false;
    dispatch({ type: "snapshot", message: normalizeToolCalls(message as AgentMessage) });
    return true;
  }, []);

  const loadSession = useCallback(async (sid: string, showLoading = false, includeState = false, options?: { force?: boolean }) => {
    // Single-flight: concurrent reads for the same session (mount + SSE settle +
    // reconcile) share one request unless the caller forces a fresh read.
    const flightKey = options?.force ? `force:${sid}` : sid;
    const inflight = options?.force ? undefined : loadFlightsRef.current.get(flightKey);
    if (inflight) return await inflight;
  const flight = (async (): Promise<unknown> => {
    let messagesLoaded = false;
    const sessionGeneration = sessionGenerationRef.current;
    const isCurrent = () => (
      sessionIdRef.current === sid
      && sessionGenerationRef.current === sessionGeneration
    );
    try {
      if (showLoading) setLoading(true);
      const params = new URLSearchParams({ deferThinking: "1", deferMedia: "1", tree: "summary", wholeTurns: "1" });
      if (options?.force) params.set("force", "1");
      // A hung first attempt must not leave "loading session" on screen
      // forever: abandon it, retry once with a longer deadline. The server
      // finishes its cold-start work regardless, so the retry usually lands
      // warm (see AGENTS.md — the session load must have a deadline).
      const res = await fetchWithRetry(`/api/sessions/${encodeURIComponent(sid)}?${params}`, {
        shouldRetry: isCurrent,
      });
      if (res.status === 404) {
        if (showLoading) {
          setData(null);
          setActiveLeafId(null);
          setMessages([]);
          setEntryIds([]);
          setHistoryCursor(null);
          setHasEarlierMessages(false);
          setError(null);
        }
        deleteSessionViewSnapshot(sid);
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json() as SessionData;
      if (!isCurrent()) return null;
      // Freshness check: when the disk snapshot is unchanged (same opaque
      // revision), keep any history the user already paged in instead of
      // collapsing back to the fresh 50-entry window. The state hooks then
      // only need the server's tree/leaf/stats — never a history reset.
      const cached = getSessionViewSnapshot(sid);
      const revisionUnchanged = Boolean(
        d.snapshotRevision
        && cached?.revision === d.snapshotRevision
        && cached.entryIds.length >= (d.context.entryIds ?? []).length,
      );
      const persistedMessages = revisionUnchanged ? messagesRef.current : d.context.messages;
      setData(revisionUnchanged
        ? {
            ...d,
            context: {
              ...d.context,
              messages: messagesRef.current,
              entryIds: entryIdsRef.current,
              oldestEntryId: historyCursorRef.current,
              hasMore: hasEarlierMessagesRef.current,
            },
          }
        : d);
      setActiveLeafId(d.leafId);
      if (revisionUnchanged) {
        // Refresh the cached snapshot with the newest leaf/tree/stats while
        // preserving the wider loaded window.
        setSessionViewSnapshot({
          sessionId: sid,
          revision: d.snapshotRevision!,
          messages: messagesRef.current,
          entryIds: entryIdsRef.current,
          leafId: d.leafId,
          oldestEntryId: historyCursorRef.current,
          hasMore: hasEarlierMessagesRef.current,
          summaryTree: d.tree,
          thinkingLevel: d.context.thinkingLevel,
          model: d.context.model,
          stats: d.stats,
          totalActiveMs: d.totalActiveMs,
          loadedEntryIds: entryIdsRef.current,
        });
      } else {
        setMessages(persistedMessages);
        setEntryIds(d.context.entryIds ?? []);
        setHistoryCursor(d.context.oldestEntryId);
        setHasEarlierMessages(d.context.hasMore);
      }
      // Tool-preset state is independent of the view cache: it must be applied
      // on every read, cached window or not (#700).
      sessionToolsPinnedRef.current = chatWorkspace || d.toolNames !== undefined;
      setToolPresetState(chatWorkspace
        ? "none"
        : d.toolNames !== undefined
          ? getPresetFromToolNames(d.toolNames)
          : CONFIGURED_TOOL_PRESET);
      setCurrentModelOverride((current) => modelSwitchPendingRef.current ? current : null);
      setCurrentThinkingOverride(null);
      setError(null);
      if (d.treeFormat === "summary" && d.snapshotRevision) {
        setSessionViewSnapshot({
          sessionId: sid,
          revision: d.snapshotRevision,
          messages: persistedMessages,
          entryIds: d.context.entryIds ?? [],
          leafId: d.leafId,
          oldestEntryId: d.context.oldestEntryId,
          hasMore: d.context.hasMore,
          summaryTree: d.tree,
          thinkingLevel: d.context.thinkingLevel,
          model: d.context.model,
          stats: d.stats,
          totalActiveMs: d.totalActiveMs,
          loadedEntryIds: d.context.entryIds ?? [],
        });
      }
      if (d.wrapperRebuilt) {
        eventConnectionRef.current?.close();
        eventConnectionRef.current?.maintain(sid);
      }
      if (!includeState && d.context.thinkingLevel && d.context.thinkingLevel !== "off") {
        setLiveThinkingLevel(asConcreteThinkingLevel(d.context.thinkingLevel));
      }

      messagesLoaded = true;
      if (showLoading) setLoading(false);
      if (!includeState) return null;

      try {
        const stateRes = await fetch(`/api/sessions/${encodeURIComponent(sid)}/state`);
        if (!stateRes.ok) throw new Error(`HTTP ${stateRes.status}`);
        const agentState = await stateRes.json() as { running: boolean; state?: AgentStateResponse };
        if (!isCurrent()) return null;

        const liveState = agentState.state;
        syncLiveModel(liveState);
        if (liveState) {
          if (liveState.contextUsage !== undefined) setContextUsage(liveState.contextUsage ?? null);
          if (liveState.systemPrompt !== undefined) setSystemPrompt(liveState.systemPrompt ?? null);
          if (liveState.extensionStatuses !== undefined) setExtensionStatuses(liveState.extensionStatuses ?? []);
          if (liveState.extensionWidgets !== undefined) setExtensionWidgets(liveState.extensionWidgets ?? []);
          if (liveState.queuedMessages !== undefined) setQueuedMessages(previous => mergeQueuedMessages(previous, liveState.queuedMessages));
        } else if (!agentState.running) {
          setQueuedMessages({ steering: [], followUp: [] });
        }
        if (agentState.running && liveState?.isStreaming) {
          seedStreamingSnapshot(liveState.streamingMessage);
        }
        return agentState;
      } catch (e) {
        console.error("Failed to load agent state:", e);
        return null;
      }
    } catch (e) {
      if (isCurrent()) setError(String(e));
      return "error";
    } finally {
      if (showLoading && !messagesLoaded && isCurrent()) setLoading(false);
    }
    })();
    loadFlightsRef.current.set(flightKey, flight);
    flight.finally(() => {
      if (loadFlightsRef.current.get(flightKey) === flight) loadFlightsRef.current.delete(flightKey);
    });
    return await flight;
  }, [chatWorkspace, seedStreamingSnapshot, setToolPresetState, syncLiveModel]);

  const loadContext = useCallback(async (sid: string, leafId: string | null, before?: string | null, options?: { tail?: number; signal?: AbortSignal }) => {
    const requestId = ++contextLoadIdRef.current;
    const isCurrent = () => (
      sessionIdRef.current === sid
      && contextLoadIdRef.current === requestId
      && !options?.signal?.aborted
    );
    try {
      const params = new URLSearchParams({ deferThinking: "1", deferMedia: "1", wholeTurns: "1" });
      if (leafId) params.set("leafId", leafId);
      // Page upward: ask the server for the `tail` ancestors preceding `before`,
      // then prepend them. Omitting `before` fetches the most-recent `tail`.
      if (before) params.set("before", before);
      if (options?.tail) params.set("tail", String(options.tail));
      const url = `/api/sessions/${encodeURIComponent(sid)}/context?${params}`;
      const res = await fetch(url, { signal: options?.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json() as { context: SessionData["context"] };
      if (!sessionHookMountedRef.current) return false;
      if (!isCurrent()) return false;
      // A "before" request prepends history; it is not a new tail message.
      // Keep the message-length layout effect from pulling the reader back to
      // the bottom before the browser delivers its pending scroll event.
      if (before) isNearBottomRef.current = false;
      setHistoryCursor(d.context.oldestEntryId);
      setHasEarlierMessages(d.context.hasMore);
      setData((prev) => {
        if (!prev || prev.sessionId !== sid) return prev;
        const context = before ? {
          ...prev.context,
          messages: [...d.context.messages, ...prev.context.messages],
          entryIds: [...d.context.entryIds, ...prev.context.entryIds],
          oldestEntryId: d.context.oldestEntryId,
          hasMore: d.context.hasMore,
        } : d.context;
        return { ...prev, context };
      });
      if (before) {
        // Older page: prepend so scroll position stays anchored.
        setMessages((prev) => [...d.context.messages, ...prev]);
        setEntryIds((prev) => [...d.context.entryIds, ...prev]);
      } else {
        setMessages(d.context.messages);
        setEntryIds(d.context.entryIds ?? []);
      }
      return d.context;
    } catch (e) {
      if (isCurrent()) console.error("Failed to load context:", e);
    }
  }, []);

  const loadTools = useCallback(async (sid: string) => {
    const requestId = ++toolsLoadIdRef.current;
    const isCurrent = () => (
      sessionIdRef.current === sid
      && toolsLoadIdRef.current === requestId
    );
    try {
      const tools = await sendAgentCommand<ToolEntry[]>(sid, { type: "get_tools" });
      if (!tools || !isCurrent() || !sessionHookMountedRef.current) return null;
      const { getPresetFromTools } = await import("@/lib/tool-presets");
      setToolPresetState(chatWorkspace
        ? "none"
        : sessionToolsPinnedRef.current
          ? getPresetFromTools(tools)
          : CONFIGURED_TOOL_PRESET);
      onSystemToolsChange?.(tools);
      return tools;
    } catch (e) {
      console.error("Failed to load tools:", e);
      return null;
    }
  }, [chatWorkspace, onSystemToolsChange, setToolPresetState]);

  const promoteNewSession = useCallback((messageCount = 0, firstMessage = "(no messages)") => {
    const sid = sessionIdRef.current;
    if (!isNew || !newSessionCwd || !sid || newSessionPromotedRef.current) return;
    newSessionPromotedRef.current = true;
    const provisionalDraftKey = newSessionDraftKey;
    if (!provisionalDraftKey) return;
    promotedIdentityRef.current = { from: provisionalDraftKey, to: sid };
    if (provisionalDraftKey !== sid) {
      draftKeyAliasesRef.current.set(provisionalDraftKey, sid);
      const input = opts.chatInputRef?.current;
      if (input) input.rekeyDraft(provisionalDraftKey, sid);
      else rekeyDraft(provisionalDraftKey, sid);
    }
    onSessionCreated?.({
      id: sid,
      path: "",
      cwd: newSessionCwd,
      name: undefined,
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
      messageCount,
      firstMessage: attachmentAwareTitle(firstMessage),
      transient: true,
      workspaceKind: chatWorkspace ? "chat" : "project",
    }, provisionalDraftKey);
  }, [chatWorkspace, isNew, newSessionCwd, newSessionDraftKey, onSessionCreated, opts.chatInputRef]);

  // The model and reasoning level a fresh composer's session started with, unless the user
  // picked others since `selectedModel` / `selectedThinkingLevel` were read.
  const applyNewSessionStartState = useCallback((
    state: { model?: SelectedModel | null; thinkingLevel?: string },
    selectedModel: SelectedModel | null,
    selectedThinkingLevel: ConcreteThinkingLevel | null,
  ) => {
    if (state.model && newSessionModelOverrideRef.current === selectedModel) {
      setPendingModel(state.model);
      if (!selectedModel) setNewSessionDefaultModel(state.model);
    }
    if (state.thinkingLevel && thinkingLevelOverrideRef.current === selectedThinkingLevel) {
      setLiveThinkingLevel(asConcreteThinkingLevel(state.thinkingLevel));
      if (!selectedThinkingLevel) {
        setNewSessionDefaultThinkingLevel(asConcreteThinkingLevel(state.thinkingLevel));
      }
    }
  }, []);

  const ensureNewSession = useCallback(async () => {
    if (sessionIdRef.current) return sessionIdRef.current;
    if (!isNew || !newSessionCwd) return sessionIdRef.current;
    if (ensuringNewSessionRef.current) return ensuringNewSessionRef.current;

    const promise = (async () => {
      // Only send explicit user overrides. The server resolves the current
      // enabledModels scope atomically with AgentSession construction.
      const selectedModel = newSessionModelOverrideRef.current;
      const selectedThinkingLevel = thinkingLevelOverrideRef.current;
      if (selectedModel) setPendingModel(selectedModel);
      // Undefined means the user never overrode the loadout: omit the field entirely
      // so pi resolves settings.json defaultTools instead of being pinned to ours (#700).
      const toolNames = chatWorkspace ? [] : getToolNamesForPreset(toolPreset);
      sessionToolsPinnedRef.current = chatWorkspace || toolNames !== undefined;
      const res = await fetch("/api/agent/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cwd: newSessionCwd,
          type: "ensure_session",
          ...(toolNames !== undefined ? { toolNames } : {}),
          ...(selectedModel ? { provider: selectedModel.provider, modelId: selectedModel.modelId } : {}),
          ...(selectedThinkingLevel
            ? { thinkingLevel: selectedThinkingLevel }
            : {}),
        }),
      });
      if (!res.ok) {
        const refusal = await res.json().catch(() => null) as { error?: string } | null;
        const missingCwd = missingCwdFromBody(refusal);
        throw new Error(missingCwd ? t("chat.cwdMissingBody", { cwd: missingCwd }) : refusal?.error ?? `HTTP ${res.status}`);
      }
      const result = await res.json() as {
        sessionId: string;
        model?: SelectedModel | null;
        thinkingLevel?: ThinkingLevelOption;
      };
      const realId = result.sessionId;
      sessionIdRef.current = realId;
      applyNewSessionStartState(result, selectedModel, selectedThinkingLevel);
      return realId;
    })();

    ensuringNewSessionRef.current = promise;
    try {
      return await promise;
    } finally {
      ensuringNewSessionRef.current = null;
    }
  }, [applyNewSessionStartState, chatWorkspace, isNew, newSessionCwd, t, toolPreset]);

  // Opening the System or Tools panel may initialize an otherwise dormant
  // session. This is deliberately a non-prompt command: it creates no message
  // or model run, but lets users inspect the exact prompt before sending one.
  const loadSystemInfo = useCallback(async () => {
    const sid = sessionIdRef.current ?? await ensureNewSession();
    if (!sid) return;

    const [state] = await Promise.all([
      sendAgentCommand<AgentStateResponse>(sid, { type: "get_state" }),
      loadTools(sid),
    ]);
    if (!sessionHookMountedRef.current || sessionIdRef.current !== sid) return;
    syncLiveModel(state);
    setSystemPrompt(state.systemPrompt ?? "");
  }, [ensureNewSession, loadTools, syncLiveModel]);

  const loadSystemInfoFor = useCallback(async (kind: "system" | "tools" | "mcp") => {
    await loadSystemInfo();
    void kind;
    return undefined;
  }, [loadSystemInfo]);

  const replaceSlashCommands = useCallback((commands: SlashCommandInfo[]) => {
    slashCommandsRef.current = commands;
    setSlashCommands(commands);
  }, []);

  // The session's tools changed (set_tools may have rebuilt it as Chat only): forget the
  // list and the request under way, so the next reader asks the session as it is now.
  const clearSlashCommands = useCallback(() => {
    slashCommandsGenerationRef.current += 1;
    slashCommandsLoadRef.current = null;
    replaceSlashCommands([]);
  }, [replaceSlashCommands]);

  // An extension's session_start may wait on a dialog, which only the event stream shows (#1678),
  // and get_commands waits for session_start. A fresh composer has no stream (a prompt and a `!`
  // command open one themselves), so it holds one while the request is out, and lets go of it
  // after, as before, unless something in the page still needs it. A selected session keeps its own.
  const withSessionStartStream = useCallback(async <T,>(sid: string, request: () => Promise<T>): Promise<T> => {
    const fresh = sessionPropIdRef.current === null && sessionHookMountedRef.current;
    if (fresh) void eventConnectionRef.current?.ensureConnected(sid).catch(() => {});
    try {
      return await request();
    } finally {
      if (
        fresh
        && sessionPropIdRef.current === null
        && sessionIdRef.current === sid
        && extensionUiCountRef.current === 0
        && !agentRunningRef.current
        && !bashRunningRef.current
      ) {
        eventConnectionRef.current?.close("grace_end");
      }
    }
  }, []);

  // Null when get_commands failed, which an empty list (a Chat-only session's) must not be mistaken for.
  const requestSlashCommands = useCallback((): Promise<SlashCommandInfo[] | null> => {
    const generation = ++slashCommandsGenerationRef.current;
    const current = () => slashCommandsGenerationRef.current === generation;
    const load = (async () => {
      const sid = sessionIdRef.current ?? await ensureNewSession();
      if (!sid) {
        if (current()) replaceSlashCommands([]);
        return [] as SlashCommandInfo[];
      }
      setSlashCommandsLoading(true);
      try {
        const data = await withSessionStartStream(sid, () => sendAgentCommand<SlashCommandsResponse>(sid, { type: "get_commands" }));
        const commands = data?.commands ?? [];
        if (current()) replaceSlashCommands(commands);
        return commands;
      } catch (e) {
        console.error("Failed to load slash commands:", e);
        if (current()) replaceSlashCommands([]);
        return null;
      } finally {
        // A newer request under way keeps the palette's "Loading" until it answers.
        if (current() || !slashCommandsLoadRef.current) setSlashCommandsLoading(false);
      }
    })();
    slashCommandsLoadRef.current = load;
    const settle = () => {
      if (slashCommandsLoadRef.current === load) slashCommandsLoadRef.current = null;
    };
    load.then(settle, settle);
    return load;
  }, [ensureNewSession, replaceSlashCommands, withSessionStartStream]);

  const loadSlashCommands = useCallback(async () => (await requestSlashCommands()) ?? [], [requestSlashCommands]);

  // The list a bare /mcp is decided by: the request under way (the palette starts
  // one as "/mcp" is typed, often still unanswered at Enter), else the list already
  // loaded, else a new request. Null when it cannot be read: guessing would either
  // swallow another extension's /mcp or send one Settings should have taken.
  const slashCommandsForMcp = useCallback(async (): Promise<SlashCommandInfo[] | null> => {
    const pending = slashCommandsLoadRef.current;
    const known = slashCommandsRef.current;
    if (!pending && known.length > 0) return known;
    const loaded = await (pending ?? requestSlashCommands()).catch(() => null);
    return loaded ?? (known.length > 0 ? known : null);
  }, [requestSlashCommands]);

  const cancelEventStreamGrace = useCallback(() => {
    eventStreamGraceGenerationRef.current += 1;
    eventStreamGraceActiveRef.current = false;
    if (eventStreamGraceTimerRef.current) {
      clearTimeout(eventStreamGraceTimerRef.current);
      eventStreamGraceTimerRef.current = null;
    }
  }, []);

  const closeEvents = useCallback(() => {
    eventConnectionRef.current?.close();
  }, []);

  const ensureEventsConnected = useCallback((sid: string) => (
    eventConnectionRef.current!.ensureConnected(sid)
  ), []);

  const maintainEventsConnected = useCallback((sid: string) => {
    eventConnectionRef.current!.maintain(sid);
  }, []);

  // Keep the selected session's stream open even while its agent is idle. The
  // session itself stays alive on the page's lease renewals (below).
  useEffect(() => {
    const sid = session?.id;
    if (!sid) return;
    // React Strict Mode re-runs every effect after a simulated unmount, in
    // declaration order. The mount-only effect below flips this ref to false
    // in its cleanup and only restores it when it re-runs *after* this one,
    // so without re-asserting it here shouldMaintain() refuses the connection
    // and the selected session never opens its event stream.
    sessionHookMountedRef.current = true;
    eventStreamReleasedRef.current = false;
    maintainEventsConnected(sid);
    return () => {
      if (sessionIdRef.current === sid) eventConnectionRef.current?.close();
    };
  }, [maintainEventsConnected, session?.id]);

  // One lease request: it renews the session's idle timer and reports what is
  // under way there (SessionLeaseReply). A reply that does not come within
  // SESSION_LEASE_TIMEOUT_MS, or no network, is "unanswered"; an error reply is null.
  const requestLease = useCallback((sid: string): Promise<SessionLeaseOutcome> => {
    const pending = leaseRequestRef.current;
    if (pending?.sid === sid) return pending.promise;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SESSION_LEASE_TIMEOUT_MS);
    const request: { sid: string; promise: Promise<SessionLeaseOutcome> } = { sid, promise: Promise.resolve(null) };
    request.promise = (async (): Promise<SessionLeaseOutcome> => {
      try {
        const response = await fetch(`/api/agent/${encodeURIComponent(sid)}/lease`, {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
        });
        return response.ok ? await response.json() as SessionLeaseReply : null;
      } catch (error) {
        // Timed out (queued behind open streams) or no network. A body that is no
        // JSON counts as an error reply.
        return controller.signal.aborted || error instanceof TypeError ? "unanswered" : null;
      } finally {
        clearTimeout(timeout);
        if (leaseRequestRef.current === request) leaseRequestRef.current = null;
      }
    })();
    leaseRequestRef.current = request;
    return request.promise;
  }, []);

  // A page hidden for HIDDEN_PAGE_GRACE_MS lets go of the selected session's
  // stream while nothing needs it (#1283): each one holds a browser connection,
  // and over HTTP/1.1 a few background tabs exhaust the six per origin, so every
  // other request queues in the browser until a tab closes. A run, a `!`
  // command, a compaction or an open extension dialog in the page keeps it
  // without asking. Otherwise the grace ends with a lease request, and the
  // stream closes only if its reply shows nothing under way
  // (canReleaseHiddenEventStream()); the check repeats each grace while hidden.
  const eventStreamIdle = !agentRunning && !bashRunning && !isCompacting
    && extensionDialogs.length === 0 && extensionCustomUis.length === 0;
  useEffect(() => {
    const sid = session?.id;
    if (!sid || !eventStreamIdle) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const releasable = () => (
      !disposed
      && document.visibilityState === "hidden"
      && !eventStreamReleasedRef.current
      && sessionIdRef.current === sid
      && sessionPropIdRef.current === sid
      && !agentRunningRef.current
      && !bashRunningRef.current
    );
    const check = async () => {
      timer = null;
      if (!releasable()) return;
      const reply = await requestLease(sid);
      if (!releasable()) return;
      if (!canReleaseHiddenEventStream(reply)) {
        arm();
        return;
      }
      eventStreamReleasedRef.current = true;
      closeEvents();
    };
    const arm = () => {
      timer ??= setTimeout(() => void check(), HIDDEN_PAGE_GRACE_MS);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        arm();
      } else if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    if (document.visibilityState === "hidden") arm();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [closeEvents, eventStreamIdle, eventStreamReattachCount, requestLease, session?.id]);

  const respondToExtensionUi = useCallback(async (
    request: ExtensionUiDialogRequest,
    response: { value: string } | { confirmed: boolean } | { cancelled: true },
  ) => {
    const sid = sessionIdRef.current;
    setExtensionDialogs((queue) => removeExtensionUiRequest(queue, request.id));
    if (!sid) return;
    try {
      await sendAgentCommand(sid, {
        type: "extension_ui_response",
        id: request.id,
        ...response,
      });
    } catch (e) {
      console.error("Failed to send extension UI response:", e);
      return;
    }
    // A fresh composer heard its model from /api/agent/new, which may have answered while a
    // session_start handler waited on this dialog (#1678); the handler may pick the model next.
    // get_state answers once session_start has finished (or waits on another dialog).
    if (sessionPropIdRef.current !== null) return;
    const selectedModel = newSessionModelOverrideRef.current;
    const selectedThinkingLevel = thinkingLevelOverrideRef.current;
    try {
      const state = await sendAgentCommand<AgentStateResponse>(sid, { type: "get_state" });
      if (!sessionHookMountedRef.current || sessionIdRef.current !== sid || sessionPropIdRef.current !== null) return;
      applyNewSessionStartState({
        model: state.model ? { provider: state.model.provider, modelId: state.model.id } : null,
        thinkingLevel: state.thinkingLevel,
      }, selectedModel, selectedThinkingLevel);
      // Extensions may have changed the prompt the System panel shows as session_start went on.
      if (state.systemPrompt !== undefined) setSystemPrompt(state.systemPrompt);
    } catch {
      // The composer keeps the model it shows; the first run's state corrects it.
    }
  }, [applyNewSessionStartState]);

  const sendExtensionCustomInput = useCallback(async (request: ExtensionUiCustomRequest, data: string) => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    try {
      await sendAgentCommand(sid, {
        type: "extension_ui_input",
        id: request.id,
        data,
      });
    } catch (e) {
      console.error("Failed to send extension custom UI input:", e);
    }
  }, []);

  const addNotice = useCallback((notice: { id?: string; message: string; type?: NoticeType; durationMs?: number }) => {
    const message = notice.message.trim();
    if (!message) return;
    dispatchNotice({
      type: "add",
      notice: {
        id: notice.id ?? createNoticeId(),
        message,
        type: notice.type ?? "info",
        ...(notice.durationMs !== undefined ? { durationMs: notice.durationMs } : {}),
      },
    });
  }, []);

  const handleEditContent = useCallback((message: UserMessage, entryId: string) => {
    if (!session?.id) return;
    const input = opts.chatInputRef?.current;
    if (!input) return;
    // Only mark history as editing after the composer accepts restoration.
    // A draft/pending attachment blocks replacement without losing user input.
    if (!input.replaceMessage(message)) {
      addNotice({ id: "edit-draft-not-empty", type: "warning", durationMs: 3000, message: t("chat.editDraftNotEmpty") });
      return;
    }
    setEdit(entryId);
  }, [addNotice, opts.chatInputRef, session?.id, setEdit, t]);

  const { branchSummarySessionIdRef, branchSummaryPending, summarizeAndNavigate, handleAbortBranchSummary } = useBranchSummary({
    sessionId: session?.id ?? null, sessionIdRef, loadSession, addNotice, t,
  });

  const handleExtensionUiRequest = useCallback((request: ExtensionUiRequest) => {
    if (isBlockingExtensionUiRequest(request)) onAttentionNeeded?.(request);

    switch (request.method) {
      case "select":
      case "confirm":
      case "input":
      case "editor":
        setExtensionDialogs((queue) => enqueueExtensionUiRequest(queue, request));
        break;
      case "notify": {
        if (request.id && !isFirstNoticeShowing(request.id)) break;
        addNotice({
          id: request.id,
          message: request.message,
          type: request.notifyType ?? "info",
        });
        break;
      }
      case "setStatus":
        setExtensionStatuses((prev) => {
          const rest = prev.filter((item) => item.key !== request.statusKey);
          return request.statusText !== undefined
            ? [...rest, { key: request.statusKey, text: request.statusText }]
            : rest;
        });
        break;
      case "setWidget":
        setExtensionWidgets((prev) => updateExtensionWidgets(
          prev,
          request.widgetKey,
          request.widgetLines,
          request.widgetPlacement,
        ));
        break;
      case "setTitle":
        if (request.title) document.title = request.title;
        break;
      case "set_editor_text":
        // pi's editor setText(): the draft is replaced (an empty text clears it).
        opts.chatInputRef?.current?.setText(request.text);
        break;
      case "custom":
        setExtensionCustomUis((queue) => request.closed
          ? removeExtensionUiRequest(queue, request.id)
          : upsertExtensionUiRequest(queue, request));
        break;
    }
  }, [addNotice, onAttentionNeeded, opts.chatInputRef]);

  const settleUiStage = useCallback(() => {
    const wasRunning = agentRunningRef.current;
    agentRunningRef.current = false;
    setAgentRunning(false);
    setAgentPhase(null);
    setRetryInfo(null);
    setActiveToolResults(new Map());
    dispatch({ type: "end" });
    return wasRunning;
  }, []);

  const notifyPromptStage = useCallback((runId: number, aborted = false) => {
    if (notifiedPromptRunIdRef.current === runId) return false;
    notifiedPromptRunIdRef.current = runId;
    onAgentEnd?.(takeRunStats(runStatsRef, aborted));
    return true;
  }, [onAgentEnd]);

  const scheduleEventStreamClose = useCallback((sid: string) => {
    if (sessionPropIdRef.current === sid) {
      cancelEventStreamGrace();
      return;
    }
    cancelEventStreamGrace();
    eventStreamGraceActiveRef.current = true;
    const generation = eventStreamGraceGenerationRef.current;

    const checkServerIdle = async () => {
      if (
        generation !== eventStreamGraceGenerationRef.current
        || sessionIdRef.current !== sid
        || !eventStreamGraceActiveRef.current
      ) return;

      try {
        const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json() as { running?: boolean; state?: AgentStateResponse };
        if (
          generation !== eventStreamGraceGenerationRef.current
          || sessionIdRef.current !== sid
          || !eventStreamGraceActiveRef.current
        ) return;

        const state = data.state;
        syncLiveModel(state);
        const activity = readAgentRunActivity(data);
        if (activity.promptActive) {
          eventStreamGraceActiveRef.current = false;
          eventStreamGraceTimerRef.current = null;
          sdkAgentActiveRef.current = activity.runActive;
          rpcPromptPendingRef.current = activity.promptPending;
          agentRunningRef.current = true;
          setAgentRunning(true);
          setAgentPhase(activity.runActive ? { kind: "waiting_model" } : { kind: "running_command" });
          return;
        }

        // A compaction or a `!` command: keep the stream and look again.
        if (activity.busy) {
          if (activity.compacting) setIsCompacting(true);
          eventStreamGraceTimerRef.current = setTimeout(() => void checkServerIdle(), PROMPT_SETTLE_POLL_MS);
          return;
        }

        eventStreamGraceActiveRef.current = false;
        eventStreamGraceTimerRef.current = null;
        closeEvents();
      } catch {
        // Keep the stream alive while state cannot be verified.
        if (
          generation !== eventStreamGraceGenerationRef.current
          || sessionIdRef.current !== sid
          || !eventStreamGraceActiveRef.current
        ) return;
        eventStreamGraceTimerRef.current = setTimeout(() => void checkServerIdle(), PROMPT_SETTLE_POLL_MS);
      }
    };

    eventStreamGraceTimerRef.current = setTimeout(() => void checkServerIdle(), EVENT_STREAM_IDLE_GRACE_MS);
  }, [cancelEventStreamGrace, closeEvents, syncLiveModel]);

  const finishPromptWithoutStream = useCallback(async (sid: string | null = sessionIdRef.current, runId = promptRunIdRef.current) => {
    // Bail out before loadSession too: a stale finish for a previous run
    // must not overwrite the messages of the run currently streaming.
    if (promptRunIdRef.current !== runId) return;
    try {
      if (sid) await loadSession(sid);
    } finally {
      if (promptRunIdRef.current !== runId) return;
      const promptWasPending = rpcPromptPendingRef.current;
      const agentWasActive = sdkAgentActiveRef.current;
      rpcPromptPendingRef.current = false;
      sdkAgentActiveRef.current = false;
      optimisticUserMessageKeyRef.current = null;
      const wasRunning = settleUiStage();
      if (promptWasPending) {
        notifyPromptStage(runId);
      } else if (agentWasActive && wasRunning) {
        onAgentEnd?.(takeRunStats(runStatsRef, false));
      }
      if (sid) scheduleEventStreamClose(sid);
    }
  }, [loadSession, notifyPromptStage, onAgentEnd, scheduleEventStreamClose, settleUiStage]);

  const waitForPromptSettlement = useCallback(async (sid: string, runId?: number) => {
    await delay(PROMPT_SETTLE_INITIAL_DELAY_MS);
    const startedAt = Date.now();

    while (agentRunningRef.current && Date.now() - startedAt < PROMPT_SETTLE_MAX_MS) {
      if (runId !== undefined && promptRunIdRef.current !== runId) return;
      try {
        const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
        if (res.ok) {
          const data = await res.json() as { running?: boolean; state?: AgentStateResponse };
          const state = data.state;
          syncLiveModel(state);
          if (!readAgentRunActivity(data).promptActive) {
            await finishPromptWithoutStream(sid, runId);
            return;
          }
        }
      } catch {
        // SSE remains the primary completion path.
      }
      await delay(PROMPT_SETTLE_POLL_MS);
    }
  }, [finishPromptWithoutStream, syncLiveModel]);

  const waitForBashSettlement = useCallback(async (sid: string) => {
    const recoveryId = bashRecoveryIdRef.current + 1;
    bashRecoveryIdRef.current = recoveryId;

    while (
      bashRunningRef.current
      && bashRecoveryIdRef.current === recoveryId
      && sessionIdRef.current === sid
    ) {
      await delay(BASH_STATE_RECONCILE_MS);
      try {
        const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
        if (!res.ok) continue;
        const data = await res.json() as { state?: AgentStateResponse };
        syncLiveModel(data.state);
        if (data.state?.isBashRunning) continue;

        await loadSession(sid);
        if (bashRecoveryIdRef.current !== recoveryId || sessionIdRef.current !== sid) return;
        bashRunningRef.current = false;
        setBashRunning(false);
        setPendingBash(null);
        return;
      } catch {
        // Keep polling while the page is mounted; network recovery is transparent.
      }
    }
  }, [loadSession, syncLiveModel]);

  // Reconcile client streaming state with the server. When SSE events are
  // missed (network drop, mobile tab backgrounded, half-open connection),
  // agent_end never arrives and the UI stays in streaming state forever.
  // If the server reports idle while we still think it's running, finish
  // through the same settlement path used by non-streaming prompts.
  const reconcileAgentState = useCallback(async (sid: string) => {
    if (!agentRunningRef.current || sessionIdRef.current !== sid) return;
    const sessionGeneration = sessionGenerationRef.current;
    const runId = promptRunIdRef.current;
    try {
      const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
      if (!res.ok) return;
      const data = await res.json() as { running?: boolean; state?: AgentStateResponse };
      // A slow response can straddle a run boundary (previous run finished
      // and the user already started the next one while this request was in
      // flight) — everything in it is stale, drop it.
      if (
        sessionIdRef.current !== sid
        || sessionGenerationRef.current !== sessionGeneration
        || promptRunIdRef.current !== runId
      ) return;
      const state = data.state;
      syncLiveModel(state);
      // Usage advances between tool calls while the logical prompt is still busy.
      // Sync before the busy return so the ring and stats panel follow the run.
      if (state?.contextUsage !== undefined) setContextUsage(state.contextUsage ?? null);
      // Mirror compaction state unconditionally: a missed compaction_end
      // would otherwise leave the "Stop compaction" UI stuck. No state
      // (wrapper destroyed) means nothing is compacting.
      setIsCompacting(state?.isCompacting ?? false);
      setQueuedMessages(previous => mergeQueuedMessages(previous, state?.queuedMessages));
      const activity = readAgentRunActivity(data);
      if (activity.busy && state) {
        sdkAgentActiveRef.current = activity.runActive;
        rpcPromptPendingRef.current = activity.promptPending;
        if (activity.streaming) seedStreamingSnapshot(state.streamingMessage);
        return;
      }
      if (!agentRunningRef.current) return;
      if (state) {
        if (state.systemPrompt !== undefined) setSystemPrompt(state.systemPrompt ?? null);
        if (state.extensionStatuses !== undefined) setExtensionStatuses(state.extensionStatuses ?? []);
        if (state.extensionWidgets !== undefined) setExtensionWidgets(state.extensionWidgets ?? []);
      }
      await finishPromptWithoutStream(sid, runId);
    } catch {
      // Network still down — the next poll / visibility / online tick retries.
    }
  }, [finishPromptWithoutStream, seedStreamingSnapshot, syncLiveModel]);

  // Recovery net for missed SSE events: while the agent is running, verify
  // against the server periodically and whenever the tab returns to the
  // foreground or the network comes back.
  useEffect(() => {
    if (!agentRunning) return;
    const reconcile = () => {
      // Read the ref on every tick: for brand-new sessions the id is
      // assigned only after ensure_session returns.
      const sid = sessionIdRef.current;
      if (sid) void reconcileAgentState(sid);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") reconcile();
    };
    const interval = setInterval(reconcile, AGENT_STATE_RECONCILE_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", reconcile);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", reconcile);
    };
  }, [agentRunning, reconcileAgentState]);

  useEffect(() => {
    agentRunningRef.current = agentRunning;
  }, [agentRunning]);

  /**
   * A message an extension posted while idle: the branch's newest entries (a
   * tail read) appended after the loaded window, so the pages the reader loaded
   * above stay. A read that does not reach back to the window's last entry, or a
   * window holding messages no entry backs, takes the full read.
   */
  const idleMessageReadWanted = useCallback((sid: string) => (
    sessionHookMountedRef.current && sessionIdRef.current === sid && !agentRunningRef.current
  ), []);
  // The leaf an append moved the view to. activeLeafId stays the last full
  // read's, as the tree the navigator finds it in does; /clone copies this one
  // while the view still ends with that append and no read moved the leaf.
  const appendedLeafRef = useRef<{ base: string | null; lastEntryId: string; leafId: string } | null>(null);
  // A `!` command's record a tail read found before the command's own read.
  const idleReadAfterBashRef = useRef<string | null>(null);
  const readIdleMessages = useCallback(async (sid: string) => {
    // `tail` counts user and assistant entries: 1 reads from the newest of them to the leaf.
    const params = new URLSearchParams({ deferThinking: "1", deferMedia: "1", tail: "1" });
    const res = await fetch(`/api/sessions/${encodeURIComponent(sid)}/context?${params}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { context, leafId } = await res.json() as { context: SessionData["context"]; leafId?: string | null };
    // A run started meanwhile shows its own messages, and its end reads them all.
    if (!idleMessageReadWanted(sid)) return;
    // The window as it is now: a read that landed meanwhile started after the
    // message, so nothing follows its last entry then.
    const anchor = entryIdsRef.current.at(-1);
    const anchorMessage = messagesRef.current.at(-1);
    const added = anchor !== undefined && messagesRef.current.length === entryIdsRef.current.length
      ? entriesAfter(anchor, { messages: context.messages, entryIds: context.entryIds ?? [] })
      : null;
    if (!added) {
      await loadSession(sid);
      return;
    }
    if (added.entryIds.length === 0) return;
    // A `!` command's record ahead of the command's own read would show beside its
    // pending card: that read shows it, and this one comes again after the command.
    if (bashRunningRef.current && added.messages.some((message) => message.role === "bashExecution")) {
      idleReadAfterBashRef.current = sid;
      return;
    }
    // The refs move with the state: a read landing before the render appends after these.
    entryIdsRef.current = [...entryIdsRef.current, ...added.entryIds];
    messagesRef.current = [...messagesRef.current, ...added.messages];
    setEntryIds((prev) => (prev.at(-1) === anchor ? [...prev, ...added.entryIds] : prev));
    setMessages((prev) => (prev.at(-1) === anchorMessage ? [...prev, ...added.messages] : prev));
    if (leafId) appendedLeafRef.current = { base: activeLeafIdRef.current, lastEntryId: added.entryIds.at(-1)!, leafId };
    // The cached view covers them too, or the unmount drops it (snapshotCoversLoadedEntries()).
    // Its revision stays the old one, so coming back still reads the session.
    const snapshot = getSessionViewSnapshot(sid);
    if (snapshot) setSessionViewSnapshot({ ...snapshot, loadedEntryIds: [...snapshot.loadedEntryIds, ...added.entryIds] });
  }, [idleMessageReadWanted, loadSession]);
  const readIdleMessagesRef = useRef(readIdleMessages);
  readIdleMessagesRef.current = readIdleMessages;
  const idleMessageReadsRef = useRef<((sid: string) => void) | null>(null);
  idleMessageReadsRef.current ??= createIdleMessageReads({
    pendingReads: (sid) => [loadFlightsRef.current.get(sid), loadFlightsRef.current.get(`force:${sid}`)],
    read: (sid) => readIdleMessagesRef.current(sid),
    wanted: idleMessageReadWanted,
    onError: (error) => console.error("Failed to read a message sent while idle:", error),
  });

  const { handleForkAgentEvent } = useForkAgentEvents({
    sessionIdRef, agentRunningRef, bashRunningRef, setPendingBash, setSummarizationRetry, loadSession, onSessionForked,
  });

  const handleAgentEvent = useCallback((event: AgentEvent) => {
    if (endedSessionRef.current) return;
    switch (event.type) {
      case "session_ended": {
        const sid = sessionIdRef.current;
        if (!sid || event.sessionId !== sid) return;
        // The owner leaves the session (a fresh composer, or the tab closes) and this view
        // unmounts; until then nothing reconnects, which would start the runtime again.
        endedSessionRef.current = sid;
        cancelEventStreamGrace();
        eventConnectionRef.current?.close();
        deleteSessionViewSnapshot(sid);
        onSessionEnded?.(sid);
        return;
      }
      case "connected": {
        dispatch({ type: "end" });
        if (Array.isArray(event.pendingExtensionUiIds)) {
          // The server replays what it still holds right after this event.
          const pending = new Set(event.pendingExtensionUiIds as string[]);
          setExtensionDialogs((queue) => retainExtensionUiRequests(queue, pending));
          setExtensionCustomUis((queue) => retainExtensionUiRequests(queue, pending));
        }
        {
          // A run, or a prompt being admitted, is shown as running; a compaction outside a run
          // (a manual /compact) only as compacting: nothing settles a "run" there, so marking it
          // running left the spinner up after compaction_end and announced a finished run.
          const activity = readConnectedRunActivity(event as Record<string, unknown>);
          if (activity.promptActive) {
            cancelEventStreamGrace();
            // A prompt only being admitted gets its agent_start later; this page's own prompt
            // keeps its pending flag (only raised here, never cleared).
            sdkAgentActiveRef.current = activity.runActive;
            if (activity.promptPending) rpcPromptPendingRef.current = true;
            agentRunningRef.current = true;
            setAgentRunning(true);
            setAgentPhase({ kind: "waiting_model" });
          }
          if (activity.known) setIsCompacting(activity.compacting);
        }
        break;
      }
      case "agent_start":
        runStatsRef.current ??= { startedAt: Date.now(), toolCalls: 0 };
        cancelEventStreamGrace();
        sdkAgentActiveRef.current = true;
        agentRunningRef.current = true;
        setAgentRunning(true);
        setAgentPhase({ kind: "waiting_model" });
        dispatch({ type: "start" });
        break;
      case "agent_end":
        // One logical prompt can emit multiple agent_end events before retrying,
        // compacting, or continuing messages queued by extension handlers.
        // Keep the stream open until prompt_done/agent_settled and the idle grace.
        if (!agentRunningRef.current) break;
        setAgentPhase(null);
        setRetryInfo(null);
        dispatch({ type: "end" });
        {
          // Capture identity before the async refresh: a slow response can
          // straddle a session switch (A -> B -> A) or a newer run boundary,
          // and must not resurrect the old session's state on top.
          const sid = sessionIdRef.current;
          const sessionGeneration = sessionGenerationRef.current;
          const runId = promptRunIdRef.current;
          if (!sid) break;
          loadSession(sid);
          fetch(`/api/agent/${encodeURIComponent(sid)}`)
            .then((r) => r.json())
            .then((d: { state?: AgentStateResponse }) => {
              if (
                sessionIdRef.current !== sid
                || sessionGenerationRef.current !== sessionGeneration
                || promptRunIdRef.current !== runId
              ) return;
              syncLiveModel(d.state);
              if (d.state?.contextUsage !== undefined) setContextUsage(d.state.contextUsage ?? null);
              if (d.state?.systemPrompt !== undefined) setSystemPrompt(d.state.systemPrompt ?? null);
              if (d.state?.extensionStatuses !== undefined) setExtensionStatuses(d.state.extensionStatuses ?? []);
              if (d.state?.extensionWidgets !== undefined) setExtensionWidgets(d.state.extensionWidgets ?? []);
              // Aborted turns can leave messages queued in pi (delivered with the
              // next turn); dead wrapper (no state) means the queue is gone.
              setQueuedMessages(previous => mergeQueuedMessages(previous, d.state?.queuedMessages));
            })
            .catch(() => {});
        }
        break;
      case "agent_settled": {
        const agentWasActive = sdkAgentActiveRef.current;
        sdkAgentActiveRef.current = false;
        if (!agentWasActive || rpcPromptPendingRef.current) break;

        const sid = sessionIdRef.current;
        const wasRunning = settleUiStage();
        setIsCompacting(false);
        if (sid) {
          void loadSession(sid);
          scheduleEventStreamClose(sid);
        }
        if (wasRunning) onAgentEnd?.(takeRunStats(runStatsRef, event.aborted === true));
        break;
      }
      case "prompt_done":
        {
          const runId = promptRunIdRef.current;
          const promptWasPending = rpcPromptPendingRef.current;
          rpcPromptPendingRef.current = false;
          optimisticUserMessageKeyRef.current = null;
          const firstNotification = notifyPromptStage(runId, event.aborted === true);
          if (!promptWasPending && !firstNotification) break;

          const sid = sessionIdRef.current;
          if (sid) void loadSession(sid);
          // An extension-injected agent may already have started before the
          // command's prompt_done. Keep that active stage visible and let its
          // agent_settled event perform the next completion transition.
          if (!sdkAgentActiveRef.current) {
            settleUiStage();
            if (sid) scheduleEventStreamClose(sid);
          }
        }
        break;
      case "prompt_error":
        addNotice({ type: "error", message: (event.errorMessage as string | undefined) ?? "Command failed" });
        break;
      case "extension_error":
        addNotice({
          type: "error",
          message: extensionErrorMessage(event.extensionPath, (event.error as string | undefined) ?? "Extension command failed"),
        });
        break;
      case "message_start":
      case "message_update": {
        // Ignore streaming events arriving after this run already finished
        // (e.g. SSE data buffered while the tab was frozen, flushed after
        // reconcile) — they would resurrect a ghost streaming bubble.
        if (!agentRunningRef.current) break;
        // Transcript system messages (prompt and tool loadout) are filtered
        // server-side; keep them out of the chat should one arrive.
        if (isSystemMessageEvent(event)) break;
        if (event.type === "message_start") {
          const msg = event.message as AgentMessage | undefined;
          if (msg?.role === "user") break;
          if (msg?.role === "assistant") {
            dispatch({ type: "snapshot", message: msg });
            if (msg.content.length > 0) setAgentPhase(null);
          } else if (msg) {
            setAgentPhase(null);
          }
        } else {
          const delta = event.assistantMessageEvent as ClientAssistantMessageEvent | undefined;
          if (delta) {
            dispatch({ type: "delta", event: delta });
            if (delta.type !== "toolcall_start" && delta.type !== "toolcall_delta") {
              setAgentPhase(null);
            }
          }
        }
        // Live-follow the streaming output only when the user is already near
        // the bottom of the message list. If they scrolled up, leave them there.
        if (!pendingScrollToUserRef.current && isNearBottomRef.current && liveFollowFrameRef.current === null) {
          // Defer the scroll so React has time to update the DOM with the new
          // streaming content; otherwise scrollIntoView may target stale layout.
          liveFollowFrameRef.current = requestAnimationFrame(() => {
            liveFollowFrameRef.current = null;
            if (isNearBottomRef.current) scrollToBottom("auto");
          });
        }
        break;
      }
      case "message_end": {
        // Same late-event guard: after reconcile finished this run,
        // loadSession already loaded this message from the session file —
        // appending it again would duplicate it.
        if (!agentRunningRef.current) {
          // An extension's sendMessage({ display: true }) while idle (a timer, a
          // watcher): pi appends it to the session before this event, so a session
          // read (the live wrapper's SessionManager) shows it, as pi's TUI prints it at once.
          const idle = event.message as { role?: AgentMessage["role"]; display?: boolean } | undefined;
          if (idle?.role === "custom" && !isHiddenCustomMessage(idle) && sessionIdRef.current) {
            idleMessageReadsRef.current?.(sessionIdRef.current);
          }
          break;
        }
        if (isSystemMessageEvent(event)) break;
        const completed = event.message as AgentMessage | undefined;
        if (completed && completed.role === "user") {
          // Delivered steering/follow-up messages surface here as user
          // messages. The run's initial prompt also emits one, but handleSend
          // already appended it optimistically. Consume only the still-adjacent
          // optimistic bubble; later same-text queue deliveries must render.
          const delivered = normalizeToolCalls(completed);
          const deliveredKey = userMessageKey(delivered);
          const optimisticKey = optimisticUserMessageKeyRef.current;
          optimisticUserMessageKeyRef.current = null;
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (optimisticKey && last?.role === "user" && userMessageKey(last) === optimisticKey) {
              return optimisticKey === deliveredKey
                ? prev
                : [...prev.slice(0, -1), delivered];
            }
            return [...prev, delivered];
          });
        } else if (completed) {
          setMessages((prev) => [...prev, normalizeToolCalls(completed)]);
        }
        dispatch({ type: "end" });
        setAgentPhase({ kind: "waiting_model" });
        break;
      }
      case "tool_execution_start": {
        // A call a tool made itself (a codemode script's) belongs to its
        // parent's card; listed here it would show as a top-level running tool,
        // and a call cut off by its script can end after the parent did.
        if (isNestedToolExecutionEvent(event)) break;
        if (runStatsRef.current) runStatsRef.current.toolCalls += 1;
        const id = event.toolCallId as string;
        const name = event.toolName as string;
        setAgentPhase((prev) => {
          const tools = prev?.kind === "running_tools" ? [...prev.tools] : [];
          if (!tools.some((t) => t.id === id)) tools.push({ id, name });
          return { kind: "running_tools", tools };
        });
        break;
      }
      case "tool_execution_update": {
        if (isNestedToolExecutionEvent(event)) break;
        const id = event.toolCallId as string;
        const name = event.toolName as string;
        const partialResult = event.partialResult as Partial<ToolResultMessage> | undefined;
        const content = partialResult?.content;
        // Live output for shells; for codemode, the calls its script has made so far.
        if ((name === "bash" || name === "powershell" || name === CODEMODE_TOOL_NAME) && Array.isArray(content)) {
          setActiveToolResults((prev) => {
            const next = new Map(prev);
            next.set(id, {
              role: "toolResult",
              toolCallId: id,
              toolName: name,
              content,
              isError: partialResult?.isError,
              details: partialResult?.details,
            });
            return next;
          });
        }
        const progress = name === CODEMODE_TOOL_NAME
          ? getCodemodeProgress(event.partialResult)
          : getToolExecutionProgress(event.partialResult);
        setAgentPhase((prev) => {
          const tools = prev?.kind === "running_tools" ? [...prev.tools] : [];
          const existing = tools.find((tool) => tool.id === id);
          const updated = {
            id,
            name: name || existing?.name || "tool",
            progress: progress ?? existing?.progress,
          };
          return {
            kind: "running_tools",
            tools: [...tools.filter((tool) => tool.id !== id), updated],
          };
        });
        break;
      }
      case "tool_execution_end": {
        if (isNestedToolExecutionEvent(event)) break;
        const id = event.toolCallId as string;
        setActiveToolResults((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Map(prev);
          next.delete(id);
          return next;
        });
        setAgentPhase((prev) => {
          if (prev?.kind !== "running_tools") return prev;
          const tools = prev.tools.filter((t) => t.id !== id);
          if (tools.length === 0) return { kind: "waiting_model" };
          return { kind: "running_tools", tools };
        });
        break;
      }
      case "queue_update":
        setQueuedMessages(previous => ({
          ...previous,
          steering: [...((event.steering as string[] | undefined) ?? [])],
          followUp: [...((event.followUp as string[] | undefined) ?? [])],
        }));
        break;
      case "composer_queue_update":
        setQueuedMessages(previous => ({ ...previous, ...mergeComposerQueueSnapshot(previous, {
          pending: event.items as PendingComposerMessage[], pendingVersion: event.pendingVersion as number | undefined,
        }) }));
        break;
      case "auto_retry_start":
        setRetryInfo({ attempt: event.attempt as number, maxAttempts: event.maxAttempts as number, errorMessage: event.errorMessage as string | undefined });
        break;
      case "auto_retry_end":
        setRetryInfo(null);
        break;
      case "compaction_start":
        setIsCompacting(true);
        setCompactError(null);
        setCompactNotice(null);
        setCompactResult(null);
        break;
      case "compaction_end":
        setIsCompacting(false);
        if (event.errorMessage) {
          reportCompactFailure(event.errorMessage as string);
        } else if (!event.aborted) {
          setCompactResult(readCompactResult(event.result, (event.reason as string | undefined) ?? "auto"));
          if (sessionIdRef.current) loadSession(sessionIdRef.current);
        }
        // compaction_end.willRetry means the summary failed and the SDK will
        // retry generation; isCompacting visually ends here and the retry
        // countdown takes over via summarization_retry_scheduled.
        if (!event.willRetry) setSummarizationRetry(null);
        break;
      case "thinking_level_changed":
        setLiveThinkingLevel(asConcreteThinkingLevel(event.level as string));
        break;
      case "editor_paste":
        if (typeof event.text === "string") opts.chatInputRef?.current?.pasteText(event.text);
        break;
      case "extension_ui_request":
        handleExtensionUiRequest(event as ExtensionUiRequest);
        break;
      case "extension_ui_closed":
        setExtensionDialogs((queue) => removeExtensionUiRequest(queue, event.id as string));
        break;
      default:
        handleForkAgentEvent(event);
        break;
    }
  }, [addNotice, opts.chatInputRef, cancelEventStreamGrace, handleExtensionUiRequest, handleForkAgentEvent, loadSession, notifyPromptStage, onAgentEnd, onSessionEnded, reportCompactFailure, scheduleEventStreamClose, scrollToBottom, setCompactNotice, settleUiStage, syncLiveModel]);
  handleAgentEventRef.current = handleAgentEvent;

  const handleSend = useCallback(async (message: string, images?: AttachedImage[], branchFromEntryId?: string) => {
    const trimmedMessage = message.trim();
    if (!trimmedMessage && !images?.length) return;
    if (agentRunningRef.current || bashRunningRef.current || branchSummaryHolds(branchSummarySessionIdRef.current, sessionIdRef.current)) {
      restoreSubmission(message, images, composerDraftKey);
      return;
    }
    const branchEntryId = branchFromEntryId ?? editEntryId;
    if (branchEntryId) {
      // Navigate and prompt are two RPCs: a prompt rejected after navigating
      // keeps the new leaf until the server can apply both atomically.
      const entryId = branchEntryId;
      // A retry is not the edit in the composer, which stays as it is.
      if (!branchFromEntryId) setEdit(null);
      if (!(await handleNavigateRef.current?.(entryId))) {
        if (!branchFromEntryId) setEdit(entryId);
        restoreSubmission(message, images, composerDraftKey);
        return;
      }
    }
    // The composer serializes text attachments into the message before onSend.
    // Keep command admission aligned with its attachment-aware UI: otherwise
    // !text plus a pasted file could be passed to the shell as a script.
    // Parse the existing attachment format rather than trusting a marker alone.
    const hasAttachments = Boolean(images?.length) || splitAttachedFiles(message).files.length > 0;
    const isSlashCommandPrompt = !hasAttachments && trimmedMessage.startsWith("/");

    const isBashCommand = !hasAttachments && trimmedMessage.startsWith("!");
    if (isBashCommand) {
      const isExcluded = trimmedMessage.startsWith("!!");
      const bashCmd = (isExcluded ? trimmedMessage.slice(2) : trimmedMessage.slice(1)).trim();
      if (!bashCmd) {
        restoreSubmission(message, images, composerDraftKey);
        return;
      }
      if (chatWorkspace) {
        addNotice({ type: "error", message: t("chat.chatOnlyNoShell") });
        restoreSubmission(message, images, composerDraftKey);
        return;
      }
      await executeBashRef.current?.(bashCmd, isExcluded);
      return;
    }

    const promptRunId = promptRunIdRef.current + 1;
    cancelEventStreamGrace();
    rpcPromptPendingRef.current = true;

    const imageBlocks = images?.map((img) => ({ type: "image" as const, source: { type: "base64" as const, media_type: img.mimeType, data: img.data } }));
    const userMsg: AgentMessage = {
      role: "user",
      content: imageBlocks?.length
        ? [...(message.trim() ? [{ type: "text" as const, text: message }] : []), ...imageBlocks]
        : message,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    optimisticUserMessageKeyRef.current = userMessageKey(userMsg);
    promptRunIdRef.current = promptRunId;
    runStatsRef.current = { startedAt: Date.now(), toolCalls: 0 };
    agentRunningRef.current = true;
    setAgentRunning(true);
    setAgentPhase(isSlashCommandPrompt ? { kind: "running_command" } : { kind: "waiting_model" });
    dispatch({ type: "start" });
    pendingScrollToUserRef.current = true;
    setPromptAnchorActive(true);

    const piImages = images?.map((img) => ({ type: "image" as const, data: img.data, mimeType: img.mimeType }));
    let sentSessionId: string | null = null;
    let promptRequestStarted = false;

    try {
      if (isNew && newSessionCwd) {
        const selectedModel = newSessionModel;
        const existingSid = sessionIdRef.current ?? await ensuringNewSessionRef.current;
        const sid = existingSid ?? await ensureNewSession();

        if (!sid) throw new Error("Unable to create a session for the prompt");
        sentSessionId = sid;
        if (selectedModel) {
          setPendingModel(selectedModel);
          if (existingSid) {
            await sendAgentCommand(sid, { type: "set_model", provider: selectedModel.provider, modelId: selectedModel.modelId });
          }
        }
        await ensureEventsConnected(sid);
        promptRequestStarted = true;
        await sendAgentCommand(sid, {
          type: "prompt",
          message,
          ...(piImages?.length ? { images: piImages } : {}),
        });
        promoteNewSession(1, message);
      } else if (session) {
        sentSessionId = session.id;
        await ensureEventsConnected(session.id);
        promptRequestStarted = true;
        await sendAgentCommand(session.id, {
          type: "prompt",
          message,
          ...(piImages?.length ? { images: piImages } : {}),
        });
      } else {
        throw new Error("No active session for the prompt");
      }
      if (isSlashCommandPrompt && sentSessionId) {
        void waitForPromptSettlement(sentSessionId, promptRunId);
      }
    } catch (e) {
      console.error("Failed to send message:", e);
      const definitivelyRejected = !promptRequestStarted || isPromptRejectedError(e);
      // A transport/proxy failure after dispatch is ambiguous: the server may
      // have accepted the prompt before the response was lost. Keep SSE alive
      // until server state confirms the run is idle.
      if (!definitivelyRejected && sentSessionId) {
        void waitForPromptSettlement(sentSessionId, promptRunId);
        return;
      }
      rpcPromptPendingRef.current = false;
      setMessages((prev) => {
        const optimisticIndex = prev.lastIndexOf(userMsg);
        return optimisticIndex === -1
          ? prev
          : [...prev.slice(0, optimisticIndex), ...prev.slice(optimisticIndex + 1)];
      });
      const failure = e instanceof Error ? e.message : String(e);
      // pi words this one for its terminal: `/login`, and paths into its own package.
      addNotice({ type: "error", message: isMissingModelCredentials(failure) ? t("chat.noModelCredentials") : failure });
      restoreSubmission(message, images, composerDraftKey);
      optimisticUserMessageKeyRef.current = null;
      // Rejection only describes this submission. Another tab or an event we
      // missed may still have a real run active for the same session, so keep
      // its SSE connection until server state says the wrapper is idle.
      if (sentSessionId) {
        void reconcileAgentState(sentSessionId);
        return;
      }
      agentRunningRef.current = false;
      closeEvents();
      setAgentRunning(false);
      setAgentPhase(null);
      dispatch({ type: "end" });
    }
  }, [isNew, newSessionCwd, newSessionModel, session, ensureNewSession, ensureEventsConnected, promoteNewSession, waitForPromptSettlement, addNotice, cancelEventStreamGrace, chatWorkspace, closeEvents, composerDraftKey, reconcileAgentState, restoreSubmission, editEntryId, setEdit, branchSummarySessionIdRef, t]);

  const executeBash = useCallback(async (command: string, excludeFromContext: boolean) => {
    if (agentRunningRef.current || bashRunningRef.current) return;
    const inputText = `${excludeFromContext ? "!!" : "!"}${command}`;
    if (chatWorkspace) {
      addNotice({ type: "error", message: t("chat.chatOnlyNoShell") });
      restoreSubmission(inputText, undefined, composerDraftKey);
      return;
    }
    bashRunningRef.current = true;
    setPendingBash({ command, excludeFromContext, output: "" });
    setBashRunning(true);
    try {
      const sid = sessionIdRef.current ?? session?.id ?? await ensureNewSession();
      if (!sid) throw new Error("Unable to create a session for the shell command");
      // Connect SSE before dispatching: `bash_execution_update` chunks stream
      // through the per-session event stream, without which a long `!command`
      // shows nothing until it finishes.
      await ensureEventsConnected(sid);
      await sendAgentCommand(sid, {
        type: "bash",
        command,
        excludeFromContext,
      });
      await loadSession(sid);
      promoteNewSession(1, inputText);
    } catch (e) {
      console.error("Failed to execute shell command:", e);
      addNotice({ type: "error", message: e instanceof Error ? e.message : String(e) });
      restoreSubmission(inputText, undefined, composerDraftKey);
    } finally {
      bashRunningRef.current = false;
      setPendingBash(null);
      setBashRunning(false);
      const idleRead = idleReadAfterBashRef.current;
      idleReadAfterBashRef.current = null;
      if (idleRead) idleMessageReadsRef.current?.(idleRead);
    }
  }, [addNotice, chatWorkspace, composerDraftKey, ensureEventsConnected, ensureNewSession, loadSession, promoteNewSession, restoreSubmission, session, t]);
  executeBashRef.current = executeBash;

  /** Recall's and Stop's queued texts and images, back in the composer. */
  const restoreRecalledPrompts = useCallback((recalled: RecalledPrompts | null | undefined) => {
    const text = [...(recalled?.steering ?? []), ...(recalled?.followUp ?? [])].join("\n\n");
    if (recalled?.images?.length) restoreSubmission(text, recalled.images, composerDraftKey);
    else if (text) opts.chatInputRef?.current?.prependText(text);
  }, [composerDraftKey, opts.chatInputRef, restoreSubmission]);

  const handleAbort = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    if (bashRunningRef.current) {
      try {
        await sendAgentCommand(sid, { type: "abort_bash" });
      } catch (e) {
        console.error("Failed to abort bash:", e);
      }
      return;
    }
    try {
      // Stop takes pi's queued messages back for the composer, as Esc does in pi's TUI, with
      // the prompts parked behind a compaction. The fork's own outbox only pauses (it keeps its rows).
      const recalled = await sendAgentCommand<RecalledPrompts | null>(sid, { type: "abort" });
      if (recalled) {
        // The server's queue_update only reaches us while SSE is connected; clear locally too.
        setQueuedMessages((previous) => ({ ...previous, steering: [], followUp: [] }));
        restoreRecalledPrompts(recalled);
      }
    } catch (e) {
      console.error("Failed to abort:", e);
    }
  }, [restoreRecalledPrompts]);

  const handleAbortRetry = useAbortRetry(sessionIdRef);

  /**
   * The failed reply's own button. A turn that ran no tool is sent again from its
   * message (the failed attempt stays as a branch); one that did keeps that work and goes on.
   */
  const handleRetryFailedTurn = useCallback(() => {
    const retry = planFailedTurnRetry(messagesRef.current);
    if (!retry) return;
    if (retry.kind === "continue") {
      void handleSend(t("chat.error.continuePrompt"));
      return;
    }
    const entryId = entryIdsRef.current[retry.index];
    const images = getUserMessageDraftImages(retry.message).map((image) => ({ ...image, previewUrl: `data:${image.mimeType};base64,${image.data}` }));
    void handleSend(getUserMessageText(retry.message), images.length ? images : undefined, entryId);
  }, [handleSend, t]);

  const handleFork = useCallback(async (entryId: string) => {
    if (bashRunningRef.current) return;
    const sid = sessionIdRef.current;
    if (!sid) return;
    setForkingEntryId(entryId);
    try {
      const result = await sendAgentCommand<{ cancelled?: boolean; newSessionId?: string }>(sid, {
        type: "fork",
        entryId,
      });
      const { cancelled, newSessionId } = result ?? {};
      if (!cancelled && newSessionId) {
        onSessionForked?.(newSessionId);
      }
    } catch (e) {
      console.error("Fork failed:", e);
      addNotice({ type: "error", message: t("chat.forkFailed", { error: e instanceof Error ? e.message : String(e) }) });
    } finally {
      setForkingEntryId(null);
    }
  }, [addNotice, onSessionForked, t]);

  const handleNavigate = useCallback(async (entryId: string): Promise<boolean> => {
    if (bashRunningRef.current) return false;
    const sid = sessionIdRef.current;
    if (!sid) return false;
    try {
      const result = await sendAgentCommand<{ cancelled?: boolean }>(sid, {
        type: "navigate_tree",
        targetId: entryId,
      });
      if (result?.cancelled || sessionIdRef.current !== sid) return false;
      await loadSession(sid);
      return sessionIdRef.current === sid;
    } catch (e) {
      console.error("Failed to navigate:", e);
      addNotice({ type: "error", message: t("chat.navigateFailed", { error: e instanceof Error ? e.message : String(e) }) });
      return false;
    }
  }, [addNotice, loadSession, t]);
  handleNavigateRef.current = handleNavigate;

  const handleLeafChange = useCallback(async (leafId: string | null, options?: LeafChangeOptions) => {
    // pi refuses navigate_tree mid-run: it moves the one leaf the running agent
    // appends to. Switching only the view would render the live run under
    // another branch, so the switch waits for the run like the server does.
    if (bashRunningRef.current || agentRunningRef.current || isCompacting || branchSummaryHolds(branchSummarySessionIdRef.current, sessionIdRef.current)) return;
    if (options?.summarize && leafId) {
      await summarizeAndNavigate(leafId, options.customInstructions);
      return;
    }
    setActiveLeafId(leafId);
    const sid = sessionIdRef.current;
    if (!sid) return;
    const loaded = await loadContext(sid, leafId);
    if (loaded && leafId && sessionIdRef.current === sid) {
      // The view already shows the chosen branch; if the agent's pointer cannot
      // follow, the next prompt would continue the old one — say so.
      sendAgentCommand(sid, { type: "navigate_tree", targetId: leafId }).catch((e) => {
        if (sessionIdRef.current !== sid) return;
        addNotice({ type: "error", message: t("chat.navigateFailed", { error: e instanceof Error ? e.message : String(e) }) });
      });
    }
  }, [addNotice, branchSummarySessionIdRef, isCompacting, loadContext, summarizeAndNavigate, t]);

  const handleModelChange = useCallback(async (provider: string, modelId: string) => {
    if (isNew) {
      const selectedModel = { provider, modelId };
      newSessionModelOverrideRef.current = selectedModel;
      setNewSessionModel(selectedModel);
      setPendingModel(selectedModel);
      if (thinkingLevelOverrideRef.current === null) {
        const pinned = thinkingLevelPinsRef.current[`${provider}/${modelId}`];
        setNewSessionDefaultThinkingLevel(
          asConcreteThinkingLevel(pinned) ?? defaultThinkingLevelRef.current,
        );
      }
      const sid = sessionIdRef.current ?? await ensuringNewSessionRef.current;
      if (!sid) return;
      try {
        await sendAgentCommand(sid, { type: "set_model", provider, modelId });
      } catch (e) {
        console.error("Failed to set model:", e);
      }
      return;
    }
    const sid = sessionIdRef.current;
    if (!sid || modelSwitchPendingRef.current) return;
    const target = { provider, modelId };
    const previousOverride = currentModelOverride;
    modelSwitchPendingRef.current = true;
    setCurrentModelOverride(target);
    setModelSwitching(true);
    // C2 (upstream #1527): a switch during a run applies from the run's next
    // model request, as the reasoning level does. Reading the file then would
    // swap the run's messages under the stream, so take the model and level
    // from the live state; the run's end reads the file.
    const midRun = agentRunningRef.current || bashRunningRef.current;
    const syncLiveState = async () => {
      const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`).catch(() => null);
      const d = res?.ok ? await res.json().catch(() => null) as { state?: AgentStateResponse } | null : null;
      if (d?.state && sessionHookMountedRef.current && sessionIdRef.current === sid) syncLiveModel(d.state);
    };
    try {
      const selected = await sendAgentCommand<{ provider: string; id: string }>(sid, { type: "set_model", provider, modelId });
      setLiveModel({ provider: selected.provider, modelId: selected.id });
      modelSwitchPendingRef.current = false;
      if (midRun) {
        setCurrentModelOverride(null);
        await syncLiveState();
      } else {
        // Pi persists model_change synchronously. Reload the canonical session so
        // the model, thinking level, and active leaf all advance together.
        await loadSession(sid);
      }
    } catch (e) {
      console.error("Failed to set model:", e);
      modelSwitchPendingRef.current = false;
      setCurrentModelOverride(previousOverride);
      addNotice({
        type: "error",
        message: `Failed to switch model: ${e instanceof Error ? e.message : String(e)}`,
      });
      // A failed response can still follow a server-side write (for example, a
      // dropped connection), so let the server settle the displayed model.
      if (midRun) await syncLiveState();
      else await loadSession(sid, false, true);
    } finally {
      modelSwitchPendingRef.current = false;
      setModelSwitching(false);
    }
  }, [addNotice, currentModelOverride, isNew, loadSession, setNewSessionModel, syncLiveModel]);

  const handleCompact = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid || isCompacting) return;
    setIsCompacting(true);
    setCompactError(null);
    setCompactNotice(null);
    setCompactResult(null);
    try {
      const result = await sendAgentCommand<CompactCommandResult>(sid, { type: "compact" });
      setCompactResult(readCompactResult(result, "manual"));
      // includeState: manual compact ends no model run, so no agent_end ever
      // refreshes contextUsage — the ring would keep the pre-compact percentage
      // until the next turn (PR #38).
      await loadSession(sid, true, true);
    } catch (e) {
      reportCompactFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setIsCompacting(false);
    }
  }, [isCompacting, loadSession, reportCompactFailure, setCompactNotice]);

  const loadModels = useCallback(async (signal?: AbortSignal) => {
    const modelCwd = newSessionCwd ?? session?.cwd ?? "";
    const modelsUrl = modelCwd ? `/api/models?cwd=${encodeURIComponent(modelCwd)}` : "/api/models";
    let d: ModelsResponse;
    try {
      const res = await fetch(modelsUrl, signal ? { signal } : undefined);
      if (!res.ok) {
        let detail = "";
        try {
          const body: unknown = await res.json();
          if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
            detail = body.error;
          }
        } catch (e) {
          if (e instanceof DOMException && e.name === "AbortError") throw e;
          // Non-JSON error responses fall back to the HTTP status.
        }
        throw new Error(detail || `Failed to load models (HTTP ${res.status})`);
      }
      d = await res.json() as ModelsResponse;
      signal?.throwIfAborted();
    } catch (e) {
      if (!signal?.aborted && !(e instanceof DOMException && e.name === "AbortError")) {
        setModelError(e instanceof Error ? e.message : String(e));
      }
      throw e;
    }
    setModelNames(d.models);
    setModelError(d.modelError ?? null);
    setModelScopeWarnings(d.modelScopeWarnings ?? []);
    setModelThinkingLevels(d.thinkingLevels ?? {});
    setModelThinkingLevelMaps(d.thinkingLevelMaps ?? {});
    const nextModelList = d.modelList ?? [];
    setModelList(nextModelList);
    setModelsLoaded(true);
    const displayDefaultModel = d.defaultModel
      ? nextModelList.find((m) => m.id === d.defaultModel?.modelId && m.provider === d.defaultModel?.provider)
      : undefined;
    setNewSessionDefaultModel(displayDefaultModel
      ? { provider: displayDefaultModel.provider, modelId: displayDefaultModel.id }
      : null);
    thinkingLevelPinsRef.current = d.thinkingLevelPins ?? {};
    defaultThinkingLevelRef.current = asConcreteThinkingLevel(d.defaultThinkingLevel);
    setSavedDefaultThinkingLevel(asConcreteThinkingLevel(d.savedDefaultThinkingLevel));
    if (isNew && !sessionIdRef.current) {
      // The first listed model is not necessarily the runtime's automatic choice.
      // An `enabledModels` pattern may pin a thinking level (`anthropic/*:high`).
      // Like pi, apply it to the model a new session starts with.
      const pinned = displayDefaultModel && d.thinkingLevelPins?.[`${displayDefaultModel.provider}/${displayDefaultModel.id}`];
      if (thinkingLevelOverrideRef.current === null) {
        setNewSessionDefaultThinkingLevel(
          asConcreteThinkingLevel(pinned) ?? defaultThinkingLevelRef.current,
        );
      }
    }
  }, [isNew, newSessionCwd, session?.cwd]);

  // Picking a model or reasoning level is session-scoped, as in the TUI. The
  // selectors' star is the explicit Ctrl+S equivalent: it saves the global
  // default new sessions start with and also selects it for this chat.
  const saveDefaultPreferences = useCallback(async (
    edit: { provider: string; modelId: string } | { thinkingLevel: ConcreteThinkingLevel },
  ) => {
    const cwd = newSessionCwd ?? session?.cwd;
    const res = await fetch("/api/models/default", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(cwd ? { cwd } : {}), ...edit }),
    });
    if (res.ok) return;
    let detail = "";
    try {
      const body: unknown = await res.json();
      if (body && typeof body === "object" && "error" in body && typeof body.error === "string") detail = body.error;
    } catch {
      // Non-JSON error responses fall back to the HTTP status.
    }
    throw new Error(detail || `HTTP ${res.status}`);
  }, [newSessionCwd, session?.cwd]);

  const reloadModelsQuietly = useCallback(() => {
    // The star already updated the marker; a failed refresh keeps the old list.
    loadModels().catch(() => {});
  }, [loadModels]);

  const handleSetDefaultModel = useCallback(async (provider: string, modelId: string) => {
    try {
      await saveDefaultPreferences({ provider, modelId });
    } catch (e) {
      addNotice({ type: "error", message: `Failed to save default model: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    addNotice({ type: "success", message: `Default model: ${provider}/${modelId}` });
    setNewSessionDefaultModel({ provider, modelId });
    if (displayModel?.provider !== provider || displayModel?.modelId !== modelId) {
      await handleModelChange(provider, modelId);
    }
    reloadModelsQuietly();
  }, [addNotice, displayModel, handleModelChange, reloadModelsQuietly, saveDefaultPreferences]);

  /**
   * Fork this session into a side chat and open its tab: `/side`, the Agents
   * switcher and the selected-text popover (C1). `prompt` is its first message,
   * `name` what to call it instead of that message's first line. Answers the
   * refusal to show, or null.
   */
  const startSideChat = useCallback(async (prompt: string | null, name?: string): Promise<string | null> => {
    // The route refuses these too; a tab has nowhere to open another tab from.
    const relationKind = opts.session?.relation?.kind;
    if (relationKind === "side" || relationKind === "subagent") return t(SIDE_REFUSAL_MESSAGES[relationKind]);
    // No ensureNewSession(): forking a session that does not exist yet has nothing to inherit.
    const sourceId = sessionIdRef.current;
    if (!sourceId) return t("sideChat.error.noSession");
    const result = await createSideChat(sourceId, t, name);
    if ("error" in result) return result.error;
    onSideSession?.(result.session, prompt);
    return null;
  }, [onSideSession, opts.session?.relation?.kind, t]);

  const handleBuiltinSlashCommand = useCallback(async (text: string): Promise<BuiltinSlashCommandResult> => {
    if (!text.startsWith("/")) return { handled: false };
    const match = text.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
    if (!match) return { handled: false };

    const [, commandName, rawArgs = ""] = match;
    const args = rawArgs.trim();
    if (commandName === "side") {
      // Before ensureNewSession(): a fresh composer has nothing to fork.
      const error = await startSideChat(args || null);
      if (error) addNotice({ type: "error", message: error });
      return error ? { handled: true, error } : { handled: true, action: "openSideChat" };
    }
    const complete = (result: BuiltinSlashCommandResult): BuiltinSlashCommandResult => {
      if (!result.handled) return result;
      if (result.error) {
        addNotice({ type: "error", message: result.error });
      } else if (!result.action) {
        // A command that opens a panel says nothing: the panel is the answer.
        addNotice({ type: "success", message: result.message ?? "Command completed" });
      }
      return result;
    };

    try {
      // Inside the try: a refusal (the project folder is gone) is shown, and the draft stays.
      const sid = sessionIdRef.current ?? await ensureNewSession();
      switch (commandName) {
        case "compact": {
          if (!sid || isCompacting) return complete({ handled: true, error: "No active session to compact" });
          setIsCompacting(true);
          setCompactError(null);
          setCompactNotice(null);
          setCompactResult(null);
          const result = await sendAgentCommand<CompactCommandResult>(sid, {
            type: "compact",
            ...(args ? { customInstructions: args } : {}),
          });
          setCompactResult(readCompactResult(result, "manual"));
          // includeState refreshes contextUsage — see handleCompact (PR #38).
          if (await loadSession(sid, true, true)) promoteNewSession();
          return complete({ handled: true, message: "Compacted context" });
        }

        case "auto-compact": {
          if (!sid) return complete({ handled: true, error: "No active session" });
          // Read the live wrapper (this POST starts it if idle) so the toggle
          // follows settings.json, not the React default of `true`.
          const liveState = await sendAgentCommand<AgentStateResponse>(sid, { type: "get_state" });
          const nextEnabled = !(liveState?.autoCompactionEnabled ?? true);
          await sendAgentCommand(sid, {
            type: "set_auto_compaction",
            enabled: nextEnabled,
          });
          return complete({
            handled: true,
            message: nextEnabled
              ? "Auto-compaction enabled"
              : "Auto-compaction disabled",
          });
        }

        case "reload": {
          if (!sid) return complete({ handled: true, error: "No active session to reload" });
          await sendAgentCommand(sid, { type: "reload" });
          await Promise.all([
            loadSession(sid, false, true),
            loadTools(sid),
            loadSlashCommands(),
            loadModels(),
          ]);
          return complete({ handled: true, message: "Reloaded session resources" });
        }

        case "name": {
          if (!sid) return complete({ handled: true, error: "No active session to name" });
          if (!args) return complete({ handled: true, error: "Usage: /name <name>" });
          await sendAgentCommand(sid, { type: "set_session_name", name: args });
          if (await loadSession(sid)) promoteNewSession();
          return complete({ handled: true, message: `Session renamed to ${args}` });
        }

        case "session": {
          if (!sid) return complete({ handled: true, error: "No active session" });
          const sessionGeneration = sessionGenerationRef.current;
          const runId = promptRunIdRef.current;
          const stats = await sendAgentCommand<SessionStatsInfo>(sid, { type: "get_session_stats" });
          if (
            sessionIdRef.current !== sid
            || sessionGenerationRef.current !== sessionGeneration
            || promptRunIdRef.current !== runId
          ) return { handled: true };
          if (stats) {
            setSessionStatsOverride(stats);
            if (stats.contextUsage !== undefined) setContextUsage(stats.contextUsage ?? null);
          }
          onSessionStatsPanelOpen?.();
          return complete({ handled: true, action: "openSessionStats" });
        }

        case "mcp": {
          // Only a bare /mcp, and only when pi's built-in MCP extension owns it or
          // nothing does (lib/mcp-command.ts): another extension's /mcp is sent as
          // before, and so is every subcommand, since `/mcp login`, `logout` and
          // `reconnect` act on this session's own connections. Returning before
          // onSend leaves no "/mcp" bubble and no sidebar row for a new chat; a
          // streaming run is not touched.
          if (args || !onOpenSettings) return { handled: false };
          const commands = await slashCommandsForMcp();
          if (!commands || !bareMcpOpensSettings(commands)) return { handled: false };
          onOpenSettings("mcp");
          return complete({ handled: true, action: "openSettings" });
        }

        case "copy": {
          if (!sid) return complete({ handled: true, error: "No active session" });
          const data = await sendAgentCommand<LastAssistantTextResponse>(sid, { type: "get_last_assistant_text" });
          const textToCopy = data?.text ?? "";
          if (!textToCopy) return complete({ handled: true, error: "No assistant message to copy" });
          await navigator.clipboard.writeText(textToCopy);
          return complete({ handled: true, message: "Copied last assistant message" });
        }

        case "clone": {
          if (!sid) return complete({ handled: true, error: "No active session to clone" });
          if (agentRunningRef.current || bashRunningRef.current) {
            return complete({ handled: true, error: "Cannot clone while the session is running" });
          }
          const appended = appendedLeafRef.current;
          const result = await sendAgentCommand<{ cancelled?: boolean; newSessionId?: string }>(sid, {
            type: "clone",
            leafId: appended?.base === activeLeafId && appended.lastEntryId === entryIdsRef.current.at(-1)
              ? appended.leafId
              : activeLeafId,
          });
          if (result?.cancelled || !result?.newSessionId) {
            return complete({ handled: true, error: "Cannot clone an empty or unsaved session" });
          }
          const completed = complete({ handled: true, message: "Cloned current session branch" });
          onSessionForked?.(result.newSessionId);
          return completed;
        }

        default:
          return { handled: false };
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (commandName === "compact" && compactNoopMessage(message)) {
        // The composer banner already says why; an error toast on top would repeat it.
        reportCompactFailure(message);
        return { handled: true };
      }
      return complete({ handled: true, error: message });
    } finally {
      if (commandName === "compact") setIsCompacting(false);
    }
  }, [activeLeafId, addNotice, reportCompactFailure, ensureNewSession, startSideChat, isCompacting, loadModels, loadSession, loadSlashCommands, loadTools, promoteNewSession, onOpenSettings, onSessionForked, onSessionStatsPanelOpen, slashCommandsForMcp, setCompactNotice]);

  // Let AgentSession.prompt decide atomically whether to queue against the
  // current run or start a new turn if it settled while the request was in
  // flight. Direct steer/followUp calls can strand a message in an idle queue.
  const sendStreamingPrompt = useCallback(async (
    message: string,
    behavior: "steer" | "followUp",
    images?: AttachedImage[],
  ) => {
    const sid = sessionIdRef.current;
    const restore = () => restoreSubmission(message, images, composerDraftKey);
    // A pending history edit must branch when sent, never join the current run.
    if (editEntryId) {
      restore();
      return;
    }
    if (!sid) {
      restore();
      addNotice({ type: "error", message: "No active session for the queued message" });
      return;
    }
    const piImages = images?.map((img) => ({ type: "image" as const, data: img.data, mimeType: img.mimeType }));
    try {
      await sendAgentCommand(sid, {
        type: "prompt",
        message,
        streamingBehavior: behavior,
        ...(piImages?.length ? { images: piImages } : {}),
      });
    } catch (e) {
      console.error("Failed to submit streaming prompt:", e);
      // A transport failure after dispatch is ambiguous: the server may have
      // accepted the queued prompt before the response was lost. Restoring in
      // that case would invite a duplicate turn.
      if (isPromptRejectedError(e)) restore();
      addNotice({
        type: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }, [addNotice, composerDraftKey, editEntryId, restoreSubmission]);

  const handleSteer = useCallback(async (message: string, images?: AttachedImage[]) => {
    await sendStreamingPrompt(message, "steer", images);
  }, [sendStreamingPrompt]);

  const handlePromptWithStreamingBehavior = useCallback(async (
    message: string,
    behavior: "steer" | "followUp",
    images?: AttachedImage[],
  ) => {
    await sendStreamingPrompt(message, behavior, images);
  }, [sendStreamingPrompt]);

  const handleFollowUp = useCallback(async (message: string, images?: AttachedImage[]) => {
    const sid = sessionIdRef.current;
    const generation = sessionGenerationRef.current;
    if (!sid || editEntryId) {
      restoreSubmission(message, images, composerDraftKey);
      return;
    }
    try {
      await sendAgentCommand(sid, {
        type: "queue_composer", message,
        images: images?.map(image => ({ type: "image", data: image.data, mimeType: image.mimeType })),
      });
    } catch (error) {
      // Only explicit server rejection proves the outbox did not accept it.
      if (error instanceof Error && "status" in error) restoreSubmission(message, images, composerDraftKey);
      if (sessionGenerationRef.current === generation) addNotice({ type: "error", message: String(error) });
    }
  }, [addNotice, composerDraftKey, editEntryId, restoreSubmission]);

  const handleQueuedMessageAction = useCallback(async (id: string, action: "send" | "edit" | "delete") => {
    const sid = sessionIdRef.current;
    const generation = sessionGenerationRef.current;
    if (!sid) return;
    const key = composerDraftKey;
    try {
      const result = await sendAgentCommand<ComposerQueueActionResult>(sid, {
        type: action === "send" ? "send_composer_message" : "take_composer_message", id,
      });
      if (sessionGenerationRef.current === generation) {
        setQueuedMessages(previous => ({ ...previous, ...mergeComposerQueueSnapshot(previous, result) }));
      }
      const item = result.item;
      if (action === "edit" && item) {
        const images = item.images?.map(image => ({
          data: image.data, mimeType: image.mimeType,
          previewUrl: `data:${image.mimeType};base64,${image.data}`,
        }));
        // Restores into the captured session draft, preserving any text already typed.
        restoreSubmission(item.message, images, key);
      }
    } catch (error) {
      if (sessionGenerationRef.current === generation) addNotice({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }, [addNotice, composerDraftKey, restoreSubmission]);

  const handleAbortCompaction = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    try {
      await sendAgentCommand(sid, { type: "abort_compaction" });
    } catch (e) {
      console.error("Failed to abort compaction:", e);
    }
  }, []);

  const handleRecallQueue = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    try {
      const result = await sendAgentCommand<RecalledPrompts>(sid, { type: "clear_queue" });
      // clearQueue also emits an empty queue_update, but that only reaches us
      // while SSE is connected — clear locally so idle recalls update the UI.
      setQueuedMessages(previous => ({ ...previous, steering: [], followUp: [] }));
      restoreRecalledPrompts(result);
    } catch (e) {
      console.error("Failed to recall queued messages:", e);
      addNotice({ type: "error", message: "Failed to recall queued messages" });
    }
  }, [addNotice, restoreRecalledPrompts]);

  const handleThinkingLevelChange = useCallback(async (level: ThinkingLevelOption) => {
    if (level === "auto") {
      thinkingLevelOverrideRef.current = null;
      setNewSessionThinkingLevel(null);
      setCurrentThinkingOverride(null);
      return;
    }
    if (isNew) {
      thinkingLevelOverrideRef.current = level;
      setNewSessionThinkingLevel(level);
    } else {
      setCurrentThinkingOverride(level);
    }
    const sid = sessionIdRef.current ?? await ensuringNewSessionRef.current;
    if (!sid) return;
    try {
      await sendAgentCommand(sid, { type: "set_thinking_level", level });
      if (sessionHookMountedRef.current && sessionIdRef.current === sid) {
        setLiveThinkingLevel(level);
        setCurrentThinkingOverride(null);
      }
    } catch (e) {
      console.error("Failed to set thinking level:", e);
      setCurrentThinkingOverride(null);
    }
  }, [isNew]);

  const handleSetDefaultThinkingLevel = useCallback(async (level: ConcreteThinkingLevel) => {
    try {
      await saveDefaultPreferences({ thinkingLevel: level });
    } catch (e) {
      addNotice({ type: "error", message: `Failed to save default reasoning level: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    addNotice({ type: "success", message: `Default reasoning level: ${level}` });
    setSavedDefaultThinkingLevel(level);
    if (displayThinkingLevel !== level) await handleThinkingLevelChange(level);
    reloadModelsQuietly();
  }, [addNotice, displayThinkingLevel, handleThinkingLevelChange, reloadModelsQuietly, saveDefaultPreferences]);

  const handleToolPresetChange = useCallback(async (preset: ToolPreset) => {
    if (chatWorkspace) {
      setToolPresetState("none");
      return;
    }
    const toolNames = getToolNamesForPreset(preset);
    setPreferredToolPreset(preset);
    setToolPresetState(preset);
    const sid = sessionIdRef.current ?? await ensuringNewSessionRef.current;
    if (!sid) {
      sessionToolsPinnedRef.current = toolNames !== undefined;
      return;
    }
    try {
      // Omitting toolNames retracts the session's pin so it follows the configured
      // defaults again; the server rebuilds the session to resolve them.
      const result = await sendAgentCommand<{ sessionId?: string; recreated?: boolean }>(sid, {
        type: "set_tools",
        ...(toolNames !== undefined ? { toolNames } : {}),
      });
      sessionToolsPinnedRef.current = toolNames !== undefined;
      const activeSessionId = result?.sessionId ?? sid;
      if (activeSessionId !== sid || result?.recreated) {
        cancelEventStreamGrace();
        closeEvents();
        // The old wrapper cancels its pending extension UI only after its stream has
        // closed, so those close events never arrive; drop the requests here instead
        // of leaving them queued in front of the new wrapper's.
        setExtensionDialogs([]);
        setExtensionCustomUis([]);
        sessionIdRef.current = activeSessionId;
        if (result?.recreated && sessionPropIdRef.current === activeSessionId) {
          maintainEventsConnected(activeSessionId);
        }
      }
      clearSlashCommands();
      setExtensionStatuses([]);
      setExtensionWidgets([]);
      const [state] = await Promise.all([
        sendAgentCommand<AgentStateResponse>(activeSessionId, { type: "get_state" }),
        loadTools(activeSessionId),
      ]);
      if (sessionHookMountedRef.current && sessionIdRef.current === activeSessionId) {
        setSystemPrompt(state.systemPrompt ?? "");
        syncLiveModel(state);
      }
    } catch (e) {
      console.error("Failed to set tools:", e);
    }
  }, [cancelEventStreamGrace, chatWorkspace, clearSlashCommands, closeEvents, loadTools, maintainEventsConnected, setToolPresetState, syncLiveModel]);

  // The server rebuilt this chat's session (the user let it use the computer, or took that back):
  // drop the old stream and what hung off it, then pick the new session up like a tool change does.
  const handleChatAccessRebuilt = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    cancelEventStreamGrace();
    closeEvents();
    setExtensionDialogs([]);
    setExtensionCustomUis([]);
    if (sessionPropIdRef.current === sid) maintainEventsConnected(sid);
    clearSlashCommands();
    setExtensionStatuses([]);
    setExtensionWidgets([]);
    try {
      const [state] = await Promise.all([
        sendAgentCommand<AgentStateResponse>(sid, { type: "get_state" }),
        loadTools(sid),
      ]);
      if (sessionHookMountedRef.current && sessionIdRef.current === sid) {
        setSystemPrompt(state.systemPrompt ?? "");
        syncLiveModel(state);
      }
    } catch (e) {
      console.error("Failed to refresh the chat after a change:", e);
    }
  }, [cancelEventStreamGrace, clearSlashCommands, closeEvents, loadTools, maintainEventsConnected, syncLiveModel]);

  const scrollToMessage = useCallback((element: HTMLElement, viewportOffset = 16) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (liveFollowFrameRef.current !== null) {
      cancelAnimationFrame(liveFollowFrameRef.current);
      liveFollowFrameRef.current = null;
    }
    initialScrollDoneRef.current = true;
    pendingScrollToUserRef.current = false;
    isNearBottomRef.current = false;
    setPromptAnchorActive(false);
    container.scrollTo({
      top: element.getBoundingClientRect().top
        - container.getBoundingClientRect().top
        + container.scrollTop
        - viewportOffset,
      behavior: "instant",
    });
    previousScrollTopRef.current = container.scrollTop;
  }, []);

  const scrollUserMsgToTop = useCallback(() => {
    const container = scrollContainerRef.current;
    const el = lastUserMsgRef.current;
    if (!container || !el) return;
    const elAbsTop = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetTop = Math.min(Math.max(0, elAbsTop - 16), maxScrollTop);

    if (liveFollowFrameRef.current !== null) {
      cancelAnimationFrame(liveFollowFrameRef.current);
      liveFollowFrameRef.current = null;
    }
    isNearBottomRef.current = true;
    previousScrollTopRef.current = targetTop;
    container.scrollTo({ top: targetTop, behavior: "auto" });
  }, []);

  const handleScrollPositionChange = useCallback(() => {
    const container = scrollContainerRef.current;
    if (container) {
      const { scrollTop, clientHeight, scrollHeight } = container;
      const isAgentRunning = agentRunningRef.current;
      const wasAttached = isNearBottomRef.current;
      const isAttached = getLiveFollowAttached(
        wasAttached,
        previousScrollTopRef.current,
        scrollTop,
        clientHeight,
        scrollHeight,
        isAgentRunning
          ? CHAT_SCROLL_REATTACH_TOLERANCE
          : CHAT_SCROLL_TAIL_TOLERANCE,
      );
      isNearBottomRef.current = isAttached;
      previousScrollTopRef.current = scrollTop;
      const shouldShow = shouldShowScrollToLatest(scrollTop, clientHeight, scrollHeight);
      setShowScrollToBottom((previous) => (previous === shouldShow ? previous : shouldShow));
      if (!wasAttached && isAttached && isAgentRunning) {
        scrollToBottom("auto");
      } else if (!isAttached && liveFollowFrameRef.current !== null) {
        cancelAnimationFrame(liveFollowFrameRef.current);
        liveFollowFrameRef.current = null;
      }
    }
  }, [scrollToBottom]);

  // What a session read with its state (`loadSession(…, includeState)`) says is
  // under way on the server: a run or command, a `!` command, a compaction. The
  // mount and a hidden page's return show it the same way.
  const applyLoadedAgentState = useCallback((sid: string, loadedAgentState: unknown) => {
    const agentState = loadedAgentState as { running: boolean; state?: AgentStateResponse } | null;
    if (agentState?.running) {
      loadTools(sid);
      const activity = readAgentRunActivity(agentState);
      if (agentState.state && activity.promptActive) {
        sdkAgentActiveRef.current = activity.runActive;
        rpcPromptPendingRef.current = activity.promptPending;
        agentRunningRef.current = true;
        setAgentRunning(true);
        setAgentPhase(activity.runActive ? { kind: "waiting_model" } : { kind: "running_command" });
        dispatch({ type: "resume" });
        // A prompt still being admitted, before pi's run starts: settle by polling as well as by
        // the stream, as before.
        if (!activity.streaming) {
          void waitForPromptSettlement(sid);
        }
      }
      if (agentState.state?.isBashRunning) {
        bashRunningRef.current = true;
        setBashRunning(true);
        void waitForBashSettlement(sid);
      }
    }
    if (agentState?.state) {
      if (agentState.state.isCompacting !== undefined) setIsCompacting(agentState.state.isCompacting);
      if (agentState.state.contextUsage !== undefined) setContextUsage(agentState.state.contextUsage ?? null);
      if (agentState.state.systemPrompt !== undefined) setSystemPrompt(agentState.state.systemPrompt ?? null);
      if (agentState.state.extensionStatuses !== undefined) setExtensionStatuses(agentState.state.extensionStatuses ?? []);
      if (agentState.state.extensionWidgets !== undefined) setExtensionWidgets(agentState.state.extensionWidgets ?? []);
      if (agentState.state.queuedMessages !== undefined) setQueuedMessages(previous => mergeQueuedMessages(previous, agentState.state?.queuedMessages));
    }
  }, [dispatch, loadTools, waitForBashSettlement, waitForPromptSettlement]);

  // Open a released stream again and read what it missed (a run another tab, a
  // device or an extension started or finished, statuses), shown as the mount
  // shows it. Nothing is resent.
  reattachEventStreamRef.current = (sid: string) => {
    if (!eventStreamReleasedRef.current || endedSessionRef.current === sid) return;
    eventStreamReleasedRef.current = false;
    setEventStreamReattachCount((count) => count + 1);
    if (!sessionHookMountedRef.current || sessionIdRef.current !== sid || sessionPropIdRef.current !== sid) return;
    maintainEventsConnected(sid);
    void loadSession(sid, false, true).then((loadedAgentState) => {
      if (!sessionHookMountedRef.current || sessionIdRef.current !== sid) return;
      applyLoadedAgentState(sid, loadedAgentState);
    });
  };

  // The page keeps its selected session alive with a lease renewed every
  // SESSION_LEASE_RENEW_INTERVAL_MS whether or not it holds the event stream: a
  // hidden page lets go of the stream (#1283), not of the session. A released
  // page reads each reply and opens the stream again as soon as something is
  // under way (sessionLeaseShowsActivity()); one that comes back opens it at
  // once. A dead stream is the connection's heartbeat watchdog's to notice.
  useEffect(() => {
    const sid = session?.id;
    if (!sid) return;
    let disposed = false;
    const renew = async () => {
      const reply = await requestLease(sid);
      if (disposed || document.visibilityState !== "hidden") return;
      if (sessionLeaseShowsActivity(reply)) reattachEventStreamRef.current(sid);
    };
    void renew();
    const interval = setInterval(() => void renew(), SESSION_LEASE_RENEW_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      reattachEventStreamRef.current(sid);
      // A frozen background page renewed nothing; coming back renews at once.
      void renew();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [requestLease, session?.id]);

  // Load session on mount and whenever the stable ChatWindow changes identity.
  // AppShell deliberately keeps the component mounted so the composer does not flash.
  useEffect(() => {
    sessionHookMountedRef.current = true;
    sessionOpenLoadRef.current = null;
    if (session) {
      sessionIdRef.current = session.id;
      // Snapshot fast path: show the cached history window immediately, then
      // run the normal forced read in the background as the freshness check.
      // Only the settled history fields are restored — no streaming, queue, or
      // run state — and the background read remains authoritative.
      const promoted = promotedLoadRef.current;
      promotedLoadRef.current = false;
      promotedIdentityRef.current = null;
      const cached = promoted ? null : getSessionViewSnapshot(session.id);
      if (cached) {
        setData({
          sessionId: session.id,
          filePath: "",
          totalActiveMs: cached.totalActiveMs ?? 0,
          tree: cached.summaryTree as SessionData["tree"],
          leafId: cached.leafId,
          context: {
            messages: cached.messages,
            entryIds: cached.entryIds,
            oldestEntryId: cached.oldestEntryId,
            hasMore: cached.hasMore,
            thinkingLevel: cached.thinkingLevel,
            model: cached.model,
          },
          stats: cached.stats as SessionData["stats"],
        });
        setActiveLeafId(cached.leafId);
        setMessages(cached.messages);
        setEntryIds(cached.entryIds);
        setHistoryCursor(cached.oldestEntryId);
        setHasEarlierMessages(cached.hasMore);
        setError(null);
        setLoading(false);
      }
      const openLoad = loadSession(session.id, !cached && !promoted, true, { force: true });
      sessionOpenLoadRef.current = openLoad;
      openLoad.then((loadedAgentState) => {
        applyLoadedAgentState(session.id, loadedAgentState);
      });
    }
    return () => {
      sessionHookMountedRef.current = false;
      const abandonedDraftKey = isNew ? newSessionDraftKey : null;
      if (abandonedDraftKey) {
        queueMicrotask(() => {
          if (!sessionHookMountedRef.current && !newSessionPromotedRef.current) {
            clearDraft(abandonedDraftKey);
          }
        });
      }
      // Persist the settled view of the outgoing session so switching back can
      // restore it instantly. Only when the cached window still covers every
      // entry the UI has loaded (paged-in history included).
      const sid = sessionIdRef.current;
      const currentData = dataRef.current;
      if (sid && currentData && currentData.sessionId === sid && currentData.snapshotRevision) {
        const existing = getSessionViewSnapshot(sid);
        const entryIds = entryIdsRef.current;
        const coverable = !existing || entryIds.every((id) => existing.entryIds.includes(id) || (existing.loadedEntryIds ?? []).includes(id));
        if (coverable) {
          setSessionViewSnapshot({
            sessionId: sid,
            revision: currentData.snapshotRevision,
            messages: messagesRef.current,
            entryIds: entryIdsRef.current,
            leafId: activeLeafIdRef.current,
            oldestEntryId: historyCursorRef.current,
            hasMore: hasEarlierMessagesRef.current,
            summaryTree: currentData.tree,
            thinkingLevel: currentData.context.thinkingLevel,
            model: currentData.context.model,
            stats: currentData.stats,
            totalActiveMs: currentData.totalActiveMs,
            loadedEntryIds: entryIdsRef.current,
          });
        } else {
          deleteSessionViewSnapshot(sid);
        }
      }
      if (liveFollowFrameRef.current !== null) {
        cancelAnimationFrame(liveFollowFrameRef.current);
        liveFollowFrameRef.current = null;
      }
      bashRecoveryIdRef.current += 1;
      cancelEventStreamGrace();
      closeEvents();
    };
    // The identity is the intentional trigger. The callbacks are stable for
    // the lifetime of this hook and including them would restart live sessions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionIdentity]);

  useEffect(() => {
    onSystemPromptChange?.(systemPrompt);
  }, [systemPrompt, onSystemPromptChange]);

  useEffect(() => {
    onSystemInfoLoaderChange?.(loadSystemInfoFor);
    return () => onSystemInfoLoaderChange?.(null);
  }, [loadSystemInfoFor, onSystemInfoLoaderChange]);

  const branchSwitchLocked = agentRunning || bashRunning || isCompacting || branchSummaryPending;
  useEffect(() => {
    if (!onBranchDataChange) return;
    onBranchDataChange(data?.tree ?? [], activeLeafId, handleLeafChange, branchSwitchLocked);
  }, [data?.tree, activeLeafId, handleLeafChange, branchSwitchLocked, onBranchDataChange]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    previousScrollTopRef.current = container.scrollTop;
    container.addEventListener("scroll", handleScrollPositionChange, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScrollPositionChange);
    };
  }, [messages.length, loading, handleScrollPositionChange]);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const content = messageContentRef.current;
    if (loading || !container || !content || typeof ResizeObserver === "undefined") return;
    // Markdown pacing, images and previews can grow after an SSE event's
    // animation frame has already scrolled. Follow the rendered geometry too,
    // using the same attachment flag that upward user scrolling clears.
    const observer = new ResizeObserver(() => {
      if (initialScrollDoneRef.current && !pendingScrollToUserRef.current && isNearBottomRef.current) {
        scrollToBottom("auto");
      }
    });
    observer.observe(content);
    observer.observe(container);
    return () => observer.disconnect();
  }, [loading, messages.length, scrollToBottom]);

  useEffect(() => {
    if (!agentRunning) setPromptAnchorActive(false);
  }, [agentRunning]);

  useLayoutEffect(() => {
    if (messages.length > 0) {
      if (pendingScrollToUserRef.current) {
        pendingScrollToUserRef.current = false;
        initialScrollDoneRef.current = true;
        scrollUserMsgToTop();
      } else if (!initialScrollDoneRef.current) {
        initialScrollDoneRef.current = true;
        // A remembered position wins; a viewport that was at the bottom is
        // deliberately not remembered, so tail-followers keep following.
        const savedScrollTop = pendingInitialScrollTopRef.current;
        pendingInitialScrollTopRef.current = null;
        if (savedScrollTop == null) {
          isNearBottomRef.current = true;
          scrollToBottom("instant");
        } else {
          const container = scrollContainerRef.current;
          isNearBottomRef.current = false;
          if (container) {
            container.scrollTop = savedScrollTop;
            previousScrollTopRef.current = container.scrollTop;
          }
        }
      } else if (!agentRunningRef.current && isNearBottomRef.current) {
        scrollToBottom("auto");
      }
    }
  }, [messages.length, agentRunning, scrollToBottom, scrollUserMsgToTop]);

  // Load the model list with bounded retries; loadModels exposes each failure.
  // It waits for the session's opening read (set by the load effect above, which runs
  // first in the same commit): a cold /api/models builds the SDK services and blocks
  // the server, so sent alongside it could hold the conversation back by up to a second.
  useEffect(() => {
    const controller = new AbortController();
    const openLoad = sessionOpenLoadRef.current;
    (async () => {
      if (openLoad) {
        await Promise.race([openLoad.catch(() => {}), delay(MODELS_AFTER_SESSION_MAX_WAIT_MS)]);
        if (controller.signal.aborted) return;
      }
      for (let attempt = 0; ; attempt++) {
        try {
          await loadModels(controller.signal);
          return;
        } catch (e) {
          if (controller.signal.aborted) return;
          if (e instanceof DOMException && e.name === "AbortError") return;
          if (attempt >= MODELS_RETRY_DELAYS_MS.length) return;
          await delay(MODELS_RETRY_DELAYS_MS[attempt]);
          if (controller.signal.aborted) return;
        }
      }
    })();
    return () => controller.abort();
  }, [loadModels, modelsRefreshKey]);

  useEffect(() => {
    if (!compactResult) return;
    const t = setTimeout(() => setCompactResult(null), 6000);
    return () => clearTimeout(t);
  }, [compactResult]);

  // Pause notice expiry while hovered or focused.
  // The remainingMs/startedAt/oldestId refs implement a true pause-and-resume instead of resetting the 5s timer.
  const [pausedNoticeId, setPausedNoticeId] = useState<string | null>(null);
  const noticeRemainingMsRef = useRef(NOTICE_VISIBLE_MS);
  const noticeTimerStartedAtRef = useRef<number | null>(null);
  const noticeOldestIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (noticeState.visible.length === 0) {
      noticeOldestIdRef.current = null;
      return;
    }
    const exiting = noticeState.visible.find((notice) => notice.exiting);
    if (exiting) {
      const t = setTimeout(() => {
        dispatchNotice({ type: "remove", id: exiting.id });
      }, NOTICE_EXIT_ANIMATION_MS);
      return () => clearTimeout(t);
    }
    const oldest = noticeState.visible[0];
    if (!oldest) return;
    // Oldest visible notice changed; restart the countdown
    if (noticeOldestIdRef.current !== oldest.id) {
      noticeOldestIdRef.current = oldest.id;
      noticeRemainingMsRef.current = oldest.durationMs ?? NOTICE_VISIBLE_MS;
    }
    if (noticeState.visible.some((notice) => notice.id === pausedNoticeId)) return;
    noticeTimerStartedAtRef.current = Date.now();
    const t = setTimeout(() => {
      dispatchNotice({ type: "mark_oldest_exiting" });
    }, noticeRemainingMsRef.current);
    return () => {
      clearTimeout(t);
      // Accrue the elapsed time so the countdown resumes from the remaining time
      if (noticeTimerStartedAtRef.current !== null) {
        noticeRemainingMsRef.current = Math.max(
          0,
          noticeRemainingMsRef.current - (Date.now() - noticeTimerStartedAtRef.current),
        );
        noticeTimerStartedAtRef.current = null;
      }
    };
  }, [noticeState.visible, pausedNoticeId]);

  useEffect(() => {
    setSessionStatsOverride(null);
  }, [messages.length, contextUsage?.tokens, contextUsage?.percent, contextUsage?.contextWindow]);

  const thinkingLevel: ThinkingLevelOption = displayThinkingLevel ?? "auto";
  // The head of each queue is on screen; the rest wait behind it.
  const extensionDialog = extensionDialogs[0] ?? null;
  const waitingExtensionDialogCount = Math.max(0, extensionDialogs.length - 1);
  const extensionCustomUi = extensionCustomUis[0] ?? null;
  const waitingExtensionCustomUiCount = Math.max(0, extensionCustomUis.length - 1);

  /** Re-run the initial session load after a failed fetch (error-state Retry). */
  // Async reads that write session-scoped UI state need their own monotonic
  // request ids. Checking only the session id is not enough when the user
  // switches A -> B -> A before the first request settles.
  const contextLoadIdRef = useRef(0);
  const toolsLoadIdRef = useRef(0);

  const retryLoad = useCallback(() => {
    const sid = sessionIdRef.current;
    if (sid) void loadSession(sid, true, true);
  }, [loadSession]);

  return {
    // State
    data, loading, error, activeLeafId, messages, activeToolResults, entryIds, historyCursor, hasEarlierMessages, streamState,
    agentRunning, modelNames, modelList, modelsLoaded, modelError, modelScopeWarnings: visibleModelScopeWarnings, modelThinkingLevels, modelThinkingLevelMaps, newSessionModel, toolPreset, thinkingLevel,
    retryInfo, contextUsage, systemPrompt, forkingEntryId, retryLoad, dismissModelScopeWarnings,
    isCompacting, compactError, compactNotice, compactResult, currentModel, displayModel, modelSwitching, sessionStats,
    slashCommands, slashCommandsLoading, queuedMessages,
    notices: noticeState.visible, addNotice, extensionDialog, waitingExtensionDialogCount, extensionCustomUi, waitingExtensionCustomUiCount, extensionStatuses, extensionWidgets, respondToExtensionUi, sendExtensionCustomInput,
    isAutoModelSelection: isNew && newSessionModel === null,
    isAutoThinkingSelection: isNew && newSessionThinkingLevel === null,
    defaultModel: newSessionDefaultModel,
    savedDefaultThinkingLevel,
    agentPhase,
    isNew,
    editEntryId,
    promptAnchorActive,
    showScrollToBottom,
    // Refs
    sessionIdRef, scrollContainerRef, messageContentRef,
    lastUserMsgRef, pendingScrollToUserRef, initialScrollDoneRef,
    // Actions
    ensureNewSession, branchSummaryPending, handleAbortBranchSummary, routedModel,
    handleSend, handleRetryFailedTurn, handleAbort, handleAbortRetry, startSideChat, handleFork, handleNavigate, handleModelChange,
    handleCompact, handleSteer, handleFollowUp, handlePromptWithStreamingBehavior, handleAbortCompaction, handleQueuedMessageAction,
    handleRecallQueue,
    handleBuiltinSlashCommand,
    handleEditContent,
    // Present only while a history edit is pending.
    cancelEdit: editEntryId ? cancelEdit : undefined,
    setNoticePaused: setPausedNoticeId,
    handleToolPresetChange, handleChatAccessRebuilt, handleThinkingLevelChange, handleSetDefaultModel, handleSetDefaultThinkingLevel, loadTools, loadSlashCommands, setActiveLeafId, setData, setMessages, loadContext,
    scrollToBottom, scrollUserMsgToTop, scrollToMessage, resumeLiveFollow,
    dispatch, setAgentRunning, setForkingEntryId,
    bashRunning, pendingBash, summarizationRetry,
    // Subscriptions
    handleAgentEventRef,
  };
}
