"use client";

import React, { useRef, useState, useCallback, useEffect, useLayoutEffect, useMemo, useImperativeHandle, forwardRef, KeyboardEvent } from "react";
import type { BuiltinSlashCommandResult, CompactResultInfo, QueuedMessages, SlashCommandInfo } from "@/hooks/useAgentSession";
import type { SkillsResponse } from "@/lib/api-types";
import type { ModelScopeWarning } from "@/lib/model-scope-warnings";
import type { UnavailableWorkspaceNotice } from "@/lib/workspace-availability";
import type { UserMessage } from "@/lib/types";
import {
  clearDraft,
  getDraft,
  mergeRestoredSubmissionDraft,
  mergeRestoredSubmissionText,
  rekeyDraft as rekeyStoredDraft,
  setDraft,
  type ChatDraftImage,
} from "@/lib/draft-store";
import type { ComposerHistoryEntry } from "@/lib/composer-history";
import {
  MAX_ATTACHED_IMAGE_BYTES,
  MAX_ATTACHED_IMAGES,
  isBase64ImageWithinLimits,
} from "@/lib/image-attachments";
import {
  buildEntriesFromFiles, buildAtInsertText, extractFileQuery, extractHashQuery,
  filterFileEntries,
  type AtQueryMatch, type FileIndexEntry, type OpenDirectory,
} from "@/lib/file-fuzzy";
import { resolveSessionReferences } from "@/lib/session-reference";
import type { RoutedModelInfo } from "@/lib/types";
import { getMarkdownListContinuation } from "@/lib/markdown-list-continuation";
import { quoteSeparator } from "@/lib/quoted-selection";
import { isBareMcpCommand, isBuiltinMcpCommand } from "@/lib/mcp-command";
import { FolderIcon, getFileIcon } from "./FileIcons";
import { ImagePreview } from "./ImagePreview";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useMenuNavigation } from "@/hooks/useMenuNavigation";
import { useEnterSendMode } from "@/hooks/useEnterSendMode";
import { useI18n } from "@/hooks/useI18n";
import type { ReactNode } from "react";
import type { ContextUsage, SessionStatsInfo } from "@/lib/pi-types";
import { ContextUsageRing } from "./ContextUsageRing";
import { useChatAppearance } from "@/hooks/useChatAppearance";
import type { ToolPreset } from "@/lib/tool-presets";
import { SelectorRow } from "./SelectorRow";
import { getUserMessageDraftImages, getUserMessageText } from "@/lib/user-message-content";
import { ModelSelector } from "./ModelSelector";
import {
  composeMessageWithAttachedFiles,
  createPastedTextAttachment,
  LONG_PASTE_MIN_CHARACTERS,
  formatAttachmentSize,
  readChatTextAttachments,
  splitMessageForComposer,
  type ChatAttachmentRejection,
  type ChatTextAttachment,
} from "@/lib/chat-attachments";
import { SessionMentionMenu } from "./SessionMentionMenu";
import { SessionActionsMenu } from "./SessionActionsMenu";
import { chatDocumentInfo, chatDocumentKind, readChatDocument } from "@/lib/chat-documents";
import { AttachmentIcon, DocumentMeta } from "./DocumentAttachment";
import { ChatAccessRows } from "./ChatAccessRows";
import type { ChatAccessControls } from "@/hooks/useChatAccess";
import type { ChatFoldersControls } from "@/hooks/useChatFolders";
import { ComposerProjectChip, getProjectLabel } from "./ComposerProjectChip";
import { ComposerOutbox, type ComposerQueueAction } from "./ComposerOutbox";
import { useSessionMentionPalette } from "@/hooks/useSessionMentionPalette";
import { isTauriDesktop, readClipboardImageFileNative } from "@/lib/desktop-native";
import { choosePasteRoute } from "@/lib/paste-route";


export interface AttachedImage {
  data: string;   // base64, no prefix
  mimeType: string;
  previewUrl: string; // object URL for display
}

interface Props {
  /** Explicit user draft clearing also leaves history-edit mode; never called on send. */
  onClearDraft?: () => void;
  onSend: (message: string, images?: AttachedImage[]) => void;
  /** Files picked with "+": images and other files. Without it the picker takes images only. */
  onAttachFiles?: (files: File[]) => void;
  onAbort: () => void;
  onSteer?: (message: string, images?: AttachedImage[]) => void;
  /** C1: while a run streams, send the draft to a new side chat instead (no images, as `/side`). */
  onSideChat?: (message: string) => void;
  onFollowUp?: (message: string, images?: AttachedImage[]) => void;
  onPromptWithStreamingBehavior?: (message: string, behavior: "steer" | "followUp", images?: AttachedImage[]) => void;
  isStreaming: boolean;
  /** Text-only composer without the session controls or outer spacing. */
  compact?: boolean;
  model?: { provider: string; modelId: string } | null;
  isAutoModelSelection?: boolean;
  modelNames?: Record<string, string>;
  modelList?: { id: string; name: string; provider: string; providerName?: string; input?: string[] }[];
  modelError?: string | null;
  /** The cwd can no longer host a run (deleted, replaced by a file, unreadable): sending is blocked and the draft stays. */
  workspaceUnavailable?: UnavailableWorkspaceNotice | null;
  /** Probe the cwd again, e.g. after the folder was restored. */
  onRecheckWorkspace?: () => void;
  /** Diagnostics from resolving `enabledModels`, e.g. a pattern that matched nothing. */
  modelScopeWarnings?: ModelScopeWarning[];
  /** Dismiss the current scope warnings for this conversation only. */
  onDismissModelScopeWarnings?: () => void;
  /** Open the provider/auth configuration modal (offered for unauthenticated-provider warnings). */
  onOpenModelsConfig?: () => void;
  /** Set only while no model is available: opens the provider picker. */
  onConnectModel?: () => void;
  onModelChange?: (provider: string, modelId: string) => void;
  modelSwitching?: boolean;
  /** The model new sessions start with, starred in the model selector. */
  defaultModel?: { provider: string; modelId: string } | null;
  /** Saves a model as the default for new sessions and selects it here. */
  onSetDefaultModel?: (provider: string, modelId: string) => void;
  onCompact?: () => void;
  onAbortCompaction?: () => void;
  isCompacting?: boolean;
  compactError?: string | null;
  /** A compact the SDK declined with nothing to do — informational, not a failure. */
  compactNotice?: string | null;
  compactResult?: CompactResultInfo | null;
  /** Compaction/branch-summary generation is in retry backoff (attempt/max). */
  summarizationRetry?: { attempt: number; maxAttempts: number } | null;
  toolPreset?: ToolPreset;
  onToolPresetChange?: (preset: ToolPreset) => void;
  thinkingLevel?: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  /** New session has not committed a thinking level; the button still shows the resolved default. */
  isAutoThinkingSelection?: boolean;
  onThinkingLevelChange?: (level: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max") => void;
  availableThinkingLevels?: string[] | null;
  thinkingLevelMap?: Record<string, string | null> | null;
  /** `defaultThinkingLevel` saved in settings, starred in the reasoning menu. */
  savedDefaultThinkingLevel?: string | null;
  /** Saves a reasoning level as the default for new sessions and selects it here. */
  onSetDefaultThinkingLevel?: (level: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max") => void;
  retryInfo?: { attempt: number; maxAttempts: number; errorMessage?: string } | null;
  /** Cancel the auto-retry backoff (pi ≥ 0.86) shown in the retry banner. */
  onAbortRetry?: () => void;
  /** Under a virtual model, the physical model the latest response was routed to. */
  routedModel?: RoutedModelInfo | null;
  /** A summarized branch switch is generating its summary (blocking; abortable). */
  branchSummaryPending?: boolean;
  onAbortBranchSummary?: () => void;
  queuedMessages?: QueuedMessages | null;
  onQueuedMessageAction?: (id: string, action: ComposerQueueAction) => Promise<void>;
  /** Previous prompts (text only) — the composer restores their images too. */
  inputHistory?: ComposerHistoryEntry[];
  onRecallQueue?: () => void;
  slashCommands?: SlashCommandInfo[];
  slashCommandsLoading?: boolean;
  /**
   * An extension's dialog or panel is open over the chat. Its layer sits under the composer's
   * menus, so the history, `/` and `@` menus hide meanwhile and come back once it closes: typing
   * `/` in a fresh composer is what shows a dialog session_start asks (#1678).
   */
  extensionUiOpen?: boolean;
  /**
   * An extension's dialog, panel or claimed web card waits on the person. Esc does not stop the
   * run meanwhile: as in pi's TUI, where the extension's UI holds the keys, Esc is that UI's. A
   * waiting card sits in the transcript, so unlike `extensionUiOpen` it leaves the menus alone.
   */
  extensionUiWaiting?: boolean;
  onLoadSlashCommands?: () => Promise<SlashCommandInfo[]> | SlashCommandInfo[];
  onBuiltinCommand?: (message: string) => Promise<BuiltinSlashCommandResult>;
  onAudioUnlock?: () => void;
  draftKey?: string;
  /** Session working directory — enables the @ file autocomplete menu */
  cwd?: string | null;
  /** The hidden model-only chat workspace: images only, no file/shell mentions. */
  chatOnly?: boolean;
  /** A chat's folder and computer access (null while unknown or for a legacy chat). */
  chatAccess?: ChatAccessControls | null;
  /** The folders the chat may read (null while unknown). */
  chatFolders?: ChatFoldersControls | null;
  onAddChatFolder?: () => void;
  /** The user flipped "let this chat use my computer"; the parent confirms and applies it. */
  onToggleChatUnlocked?: (nextUnlocked: boolean) => void;
  /** Project root shown in the composer so the session context is always visible. */
  projectPath?: string | null;
  /** Open the project chooser and switch the active project. */
  onSelectProject?: () => void;
  /** Active project roots available to a new-session composer. */
  projectOptions?: string[];
  /** Switch the new-session composer to one of the active projects. */
  onProjectChange?: (projectRoot: string) => void;
  /** Focus the textarea on mount / when this becomes true (e.g. New task page). */
  autoFocus?: boolean;
  /** Live context-window usage (numerator) for the usage ring next to the model selector */
  contextUsage?: ContextUsage | null;
  /** Session token summary shown when hovering the usage ring */
  sessionStats?: SessionStatsInfo | null;
  /** Open the top-bar session-stats panel when the usage ring is clicked */
  onSessionStatsPanelOpen?: () => void;
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  /** An extension's `setEditorText()`: the draft becomes `text`, as pi's editor `setText()` does. */
  setText: (text: string) => void;
  /** An extension's `pasteToEditor()`: `text` at the caret as typed, like a paste. */
  pasteText: (text: string) => void;
  /** C3: a quote at the caret, starting a paragraph of its own. */
  insertQuote: (text: string) => void;
  insertIfEmpty: (text: string) => void;
  replaceMessage: (message: UserMessage) => boolean;
  prependText: (text: string) => void;
  addImages: (files: File[]) => void;
  /** Chats only: read text files into chips that travel inside the next message. */
  /** Attach text files and documents; what cannot be attached is named above the text box. */
  addTextFiles: (files: File[]) => Promise<void>;
  focus: () => void;
  rekeyDraft: (previousKey: string, nextKey: string) => void;
  restoreSubmission: (text: string, images?: ChatDraftImage[], targetDraftKey?: string) => void;
}

// "configured" sends no override, so the session follows settings.json defaultTools.
const TOOL_PRESETS = ["configured", "chat-only", "read-only", "default", "full"] as const;
type ToolPresetLabel = typeof TOOL_PRESETS[number];
const TOOL_PRESET_MAP: Record<ToolPresetLabel, ToolPreset> = {
  configured: "configured",
  "chat-only": "none",
  "read-only": "read-only",
  default: "default",
  full: "full",
};
const COMPOSITION_END_ENTER_GRACE_MS = 100;
const TEXT_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const ANCHORED_MENU_GAP = 8;

export function getUpwardMenuMaxHeight(menuBottom: number, visibleTop: number, gap = ANCHORED_MENU_GAP): number {
  return Math.max(0, Math.floor(menuBottom - visibleTop - gap));
}

export function cycleListIndex(index: number, length: number, delta: number): number {
  if (length <= 0) return 0;
  return ((index + delta) % length + length) % length;
}

export function replaceLinksWithMarkdown(
  text: string,
  links: Iterable<{ label: string; href: string; occurrence: number }>,
): string | null {
  let result = "";
  let searchFrom = 0;
  let replaced = false;

  for (const { label, href, occurrence } of links) {
    if (!label || !href) continue;
    let index = 0;
    for (let match = 0; match <= occurrence; match++) {
      index = text.indexOf(label, match ? index + label.length : 0);
      if (index < 0) break;
    }
    if (index < searchFrom) continue;
    const escapedLabel = label.replace(/([\\[\]])/g, "\\$1");
    const escapedHref = href.replace(/([\\()])/g, "\\$1");
    result += `${text.slice(searchFrom, index)}[${escapedLabel}](${escapedHref})`;
    searchFrom = index + label.length;
    replaced = true;
  }

  return replaced ? result + text.slice(searchFrom) : null;
}

function getVisibleTopBoundary(element: HTMLElement): number {
  let visibleTop = window.visualViewport?.offsetTop ?? 0;

  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflowY = window.getComputedStyle(parent).overflowY;
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "hidden" || overflowY === "clip") {
      visibleTop = Math.max(visibleTop, parent.getBoundingClientRect().top + parent.clientTop);
    }
  }

  // The app topbar is not an ancestor of the composer, so the clip walk above
  // cannot see it: on short viewports an upward menu clamped only to the
  // viewport top opens underneath the topbar and its leading items are
  // covered (#63). Treat a horizontally-overlapping topbar as the visible top.
  visibleTop = Math.max(visibleTop, getTopbarBoundary(element));

  return visibleTop;
}

export function getTopbarBoundary(element: HTMLElement): number {
  if (typeof document === "undefined") return 0;
  const rect = element.getBoundingClientRect();
  let boundary = 0;
  for (const topbar of document.querySelectorAll<HTMLElement>(".app-topbar")) {
    const topbarRect = topbar.getBoundingClientRect();
    const overlapsHorizontally = rect.left < topbarRect.right && rect.right > topbarRect.left;
    // Only a topbar drawn above the menu can clip it; one beside (mobile
    // split layouts) or below must not shrink the menu.
    const sitsAbove = topbarRect.bottom <= rect.bottom;
    if (overlapsHorizontally && sitsAbove) {
      boundary = Math.max(boundary, topbarRect.bottom + topbar.clientTop);
    }
  }
  return boundary;
}

type ComposerTier = "normal" | "compact" | "narrow";

interface ModelOption {
  provider: string;
  providerName?: string;
  modelId: string;
  name: string;
}

const MODEL_OPTION_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareModelOptions(a: ModelOption, b: ModelOption): number {
  return MODEL_OPTION_COLLATOR.compare(a.name || a.modelId, b.name || b.modelId)
    || MODEL_OPTION_COLLATOR.compare(a.provider, b.provider)
    || MODEL_OPTION_COLLATOR.compare(a.modelId, b.modelId);
}

export function filterModelOptions(options: ModelOption[], query: string): ModelOption[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return options;

  return options.filter((option) => (
    `${option.name} ${option.modelId}`
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  ));
}

function subscribeUpwardMenuMaxHeight(
  menu: HTMLElement,
  onChange: (height: number) => void,
): () => void {
  let frameId: number | null = null;
  const update = () => {
    frameId = null;
    onChange(getUpwardMenuMaxHeight(
      menu.getBoundingClientRect().bottom,
      getVisibleTopBoundary(menu),
    ));
  };
  const scheduleUpdate = () => {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(update);
  };

  update();
  const parent = menu.parentElement;
  const layoutContainer = parent?.parentElement;
  const anchorObserver = typeof ResizeObserver === "undefined" || !parent
    ? null
    : new ResizeObserver(scheduleUpdate);
  if (parent) anchorObserver?.observe(parent);
  if (layoutContainer) anchorObserver?.observe(layoutContainer);
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", scheduleUpdate);
  viewport?.addEventListener("scroll", scheduleUpdate);
  window.addEventListener("resize", scheduleUpdate);
  window.addEventListener("scroll", scheduleUpdate, true);

  return () => {
    anchorObserver?.disconnect();
    viewport?.removeEventListener("resize", scheduleUpdate);
    viewport?.removeEventListener("scroll", scheduleUpdate);
    window.removeEventListener("resize", scheduleUpdate);
    window.removeEventListener("scroll", scheduleUpdate, true);
    if (frameId !== null) cancelAnimationFrame(frameId);
  };
}

const THINKING_LEVELS = ["auto", "off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const THINKING_LEVEL_DESC_KEYS: Record<typeof THINKING_LEVELS[number], string> = {
  auto: "chat.thinkingUseDefault", off: "chat.thinkingOff", minimal: "chat.thinkingMinimal", low: "chat.thinkingLow",
  medium: "chat.thinkingMedium", high: "chat.thinkingHigh", xhigh: "chat.thinkingXhigh", max: "chat.thinkingMax",
};

function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return tokens.toLocaleString();
}

type BuiltinSlashCommand = {
  name: string;
  description: string;
  source: "builtin";
  availableWhileStreaming?: boolean;
};

type SlashCommandPaletteItem = SlashCommandInfo | BuiltinSlashCommand;

type SlashCommandSource = SlashCommandPaletteItem["source"];

const BUILTIN_SLASH_COMMANDS: BuiltinSlashCommand[] = [
  { name: "compact", description: "chat.commandCompact", source: "builtin" },
  { name: "auto-compact", description: "chat.commandAutoCompact", source: "builtin" },
  { name: "reload", description: "chat.commandReload", source: "builtin" },
  { name: "name", description: "chat.commandName", source: "builtin" },
  { name: "session", description: "chat.commandSession", source: "builtin", availableWhileStreaming: true },
  { name: "copy", description: "chat.commandCopy", source: "builtin", availableWhileStreaming: true },
  { name: "clone", description: "chat.commandClone", source: "builtin" },
  // C1: a side chat forks the session while it runs (ADR 0007): a side question
  // during a long parent run is the main use, so it is offered mid-stream. The
  // fork is file-level and never touches the running agent.
  { name: "side", description: "chat.commandSide", source: "builtin", availableWhileStreaming: true },
];

function getBuiltinSlashCommand(message: string): BuiltinSlashCommand | undefined {
  const match = message.trim().match(/^\/([^\s]+)(?:\s|$)/);
  if (!match) return undefined;
  return BUILTIN_SLASH_COMMANDS.find((command) => command.name === match[1]);
}

export function canRunBuiltinSlashCommandWhileStreaming(message: string): boolean {
  return getBuiltinSlashCommand(message)?.availableWhileStreaming === true;
}

/**
 * Whether a message sent while a run streams goes to the built-in handler
 * first: a built-in that may run then, or a bare `/mcp`, which opens
 * Settings › MCP when pi's built-in MCP extension owns it (useAgentSession)
 * and is otherwise sent as before.
 */
export function offersBuiltinSlashCommandWhileStreaming(message: string): boolean {
  return canRunBuiltinSlashCommandWhileStreaming(message) || isBareMcpCommand(message);
}

export function isExactSlashCommand(message: string, command: SlashCommandPaletteItem): boolean {
  return command.source === "builtin" && message.trim() === `/${command.name}`;
}

/**
 * Whether Enter on the highlighted palette entry submits the message rather
 * than completing it to "/name ": a built-in typed in full (while a run
 * streams, only one that may run then), or a bare `/mcp` on pi's built-in
 * `/mcp`, which opens Settings › MCP at once, as it does before the command
 * list has loaded. Every other extension command still takes a second Enter.
 */
export function submitsSlashCommandOnEnter(message: string, command: SlashCommandPaletteItem, isStreaming: boolean): boolean {
  if (command.source === "builtin") {
    return isExactSlashCommand(message, command) && (!isStreaming || command.availableWhileStreaming === true);
  }
  return isBuiltinMcpCommand(command) && isBareMcpCommand(message);
}

export function canClearBuiltinCommandInput(message: string, imageCount: number, submittedMessage: string): boolean {
  return imageCount === 0 && message.trim() === submittedMessage;
}

const SLASH_SOURCES: SlashCommandSource[] = ["builtin", "extension", "prompt", "skill"];

const SLASH_SOURCE_GROUP_LABEL_KEYS: Record<SlashCommandSource, string> = {
  builtin: "chat.builtIn",
  extension: "chat.extensions",
  prompt: "chat.prompts",
  skill: "chat.skills",
};

const SLASH_SOURCE_ORDER: Record<SlashCommandSource, number> = {
  builtin: 0,
  extension: 1,
  prompt: 2,
  skill: 3,
};

function slashMatchRank(command: SlashCommandPaletteItem, query: string, t: (key: string) => string): number {
  const name = command.name.toLowerCase();
  const description = getSlashDescription(command, t).toLowerCase();
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  if (description.includes(query)) return 3;
  return 4;
}

function getSlashDescription(command: SlashCommandPaletteItem, t: (key: string) => string): string {
  if (command.source === "builtin") return t(command.description);
  // pi's built-in MCP extension ships this one English line; another `/mcp` keeps its own words.
  if (command.name === "mcp" && command.description?.startsWith("Manage MCP servers: sign in")) return t("chat.slashMcp");
  return command.description ?? "";
}

// Skill slash commands are named "skill:<skillName>"; look the skill up in the
// dormancy map fetched from /api/skills. Unknown skills are treated as active.
function isDormantSkillCommand(command: SlashCommandPaletteItem, dormancy: Record<string, boolean>): boolean {
  if (command.source !== "skill" || !command.name.startsWith("skill:")) return false;
  return dormancy[command.name.slice("skill:".length)] === true;
}

export function buildSlashCommandLayout(
  commands: SlashCommandPaletteItem[],
  dormancy: Record<string, boolean>,
) {
  let index = 0;
  const groups = SLASH_SOURCES
    .map((source) => {
      const sourceCommands = commands.filter((command) => command.source === source);
      const orderedCommands = source === "skill"
        ? [
            ...sourceCommands.filter((command) => !isDormantSkillCommand(command, dormancy)),
            ...sourceCommands.filter((command) => isDormantSkillCommand(command, dormancy)),
          ]
        : sourceCommands;
      return {
        source,
        items: orderedCommands.map((command) => ({ command, index: index++ })),
      };
    })
    .filter((group) => group.items.length > 0);

  return {
    commands: groups.flatMap((group) => group.items.map(({ command }) => command)),
    groups,
  };
}

const CLIENT_IMAGE_COMPRESSION_THRESHOLD_BYTES = 1024 * 1024;
const CLIENT_MAX_IMAGE_SIDE = 1024;
const CLIENT_JPEG_QUALITY = 0.85;

export function shouldCompressImageFile(file: Pick<File, "size" | "type">): boolean {
  return file.size > CLIENT_IMAGE_COMPRESSION_THRESHOLD_BYTES && file.type !== "image/gif";
}

function readImageFile(file: Blob, mimeType: string): Promise<{ data: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = typeof reader.result === "string" ? reader.result.split(",")[1] : undefined;
      if (!data) {
        reject(new Error("Failed to read image"));
        return;
      }
      resolve({ data, mimeType });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function compressImageFile(file: File): Promise<{ data: string; mimeType: string }> {
  const original = () => readImageFile(file, file.type);
  if (!shouldCompressImageFile(file) || typeof createImageBitmap !== "function") return original();

  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return original();

  try {
    const scale = Math.min(1, CLIENT_MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return original();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", CLIENT_JPEG_QUALITY).split(",")[1];
    return data && data.length < Math.ceil(file.size / 3) * 4
      ? { data, mimeType: "image/jpeg" }
      : original();
  } catch {
    return original();
  } finally {
    bitmap.close();
  }
}

/**
 * One file the browser cannot read (empty, moved, a cloud file not downloaded)
 * is named in `unreadable` and leaves the others attached.
 */
export async function readAttachedImages(files: File[]): Promise<{ images: AttachedImage[]; unreadable: string[] }> {
  const results = await Promise.allSettled(files.map(compressImageFile));
  const images: AttachedImage[] = [];
  const unreadable: string[] = [];
  results.forEach((result, index) => {
    const file = files[index];
    if (result.status === "fulfilled") images.push({ ...result.value, previewUrl: URL.createObjectURL(file) });
    else unreadable.push(file.name);
  });
  return { images, unreadable };
}

function imageToDraftImage(image: AttachedImage): ChatDraftImage {
  return { data: image.data, mimeType: image.mimeType };
}

function draftImageToAttachedImage(image: ChatDraftImage): AttachedImage {
  return {
    ...image,
    previewUrl: `data:${image.mimeType};base64,${image.data}`,
  };
}

function draftImagesToAttachedImages(images: ChatDraftImage[] | undefined): AttachedImage[] {
  return (images ?? [])
    .filter(isBase64ImageWithinLimits)
    .slice(0, MAX_ATTACHED_IMAGES)
    .map(draftImageToAttachedImage);
}

export { getUserMessageDraftImages, getUserMessageText };

export function canRestoreUserMessage(
  value: string,
  attachedImageCount: number,
  pendingImageCount: number,
): boolean {
  return !value.trim() && attachedImageCount === 0 && pendingImageCount === 0;
}

function revokeImagePreview(image: AttachedImage): void {
  if (image.previewUrl.startsWith("blob:")) {
    URL.revokeObjectURL(image.previewUrl);
  }
}

function QueuedMessageRow({ kind, label, text }: { kind: "steer" | "follow-up"; label: string; text: string }) {
  return (
    <div
      title={text}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "3px 10px",
        fontSize: "var(--fs-caption)",
        color: "var(--text-muted)",
        minWidth: 0,
      }}
    >
      <span
        style={{
          flexShrink: 0,
          fontSize: "var(--fs-micro)",
          fontFamily: "var(--font-mono)",
          padding: "1px 7px",
          borderRadius: 999,
          border: `1px solid ${kind === "steer" ? "color-mix(in srgb, var(--accent) 45%, transparent)" : "var(--border)"}`,
          color: kind === "steer" ? "var(--accent)" : "var(--text-dim)",
        }}
      >
        {label}
      </span>
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>
    </div>
  );
}

function ModelNoticeBanner({ tone, title, body, action, onClose, dismissLabel }: { tone: "error" | "warning"; title: string; body: string; action?: ReactNode; onClose?: () => void; dismissLabel?: string }) {
  const color = tone === "error" ? "239,68,68" : "234,179,8";
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        maxHeight: 120,
        marginBottom: 8,
        padding: "7px 10px",
        overflowY: "auto",
        border: `1px solid rgba(${color},0.3)`,
        borderRadius: "var(--radius-sm)",
        background: `rgba(${color},0.07)`,
        color: `rgb(${color})`,
        fontSize: "var(--fs-micro)",
        lineHeight: 1.45,
      }}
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
        style={{ flexShrink: 0, marginTop: 1 }}
        aria-hidden="true"
      >
        <path d="M10.3 2.9 1.8 17a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 2.9a2 2 0 0 0-3.4 0Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: "var(--fw-semibold)" }}>{title}</div>
        <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{body}</div>
        {action}
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={dismissLabel ?? "Dismiss"}
          title={dismissLabel}
          style={{
            flexShrink: 0,
            background: "none",
            border: "none",
            padding: "0 2px",
            cursor: "pointer",
            color: "inherit",
            opacity: 0.7,
            fontSize: "var(--fs-body)",
            lineHeight: 1,
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}

/** Shown instead of the model error that a missing cwd would otherwise cause (#1061). */
export function WorkspaceUnavailableBanner({ workspace, onRecheck }: { workspace?: UnavailableWorkspaceNotice | null; onRecheck?: () => void }) {
  const { t } = useI18n();
  if (!workspace) return null;
  const checking = workspace.recheck === "checking";
  const body = workspace.availability === "missing"
    ? t("chat.workspaceMissing", { cwd: workspace.cwd })
    : workspace.availability === "not-directory"
      ? t("chat.workspaceNotDirectory", { cwd: workspace.cwd })
      : t("chat.workspaceUnreadable", { cwd: workspace.cwd });
  return (
    <div data-workspace-unavailable={workspace.availability}>
      <ModelNoticeBanner
        tone="error"
        title={t("chat.workspaceUnavailable")}
        body={body}
        action={onRecheck ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={onRecheck}
            disabled={checking}
            aria-busy={checking}
            style={{
              flexShrink: 0,
              padding: "2px 8px",
              border: "var(--hairline) solid color-mix(in srgb, var(--danger) 45%, transparent)",
              borderRadius: "var(--radius-sm)",
              background: "transparent",
              color: "inherit",
              cursor: checking ? "default" : "pointer",
              opacity: checking ? 0.6 : 1,
              fontSize: "var(--fs-micro)",
              lineHeight: 1.4,
              whiteSpace: "nowrap",
            }}
          >
            {checking ? t("chat.workspaceRechecking") : t("chat.workspaceRecheck")}
          </button>
          {workspace.recheck === "unchanged" && (
            <span role="status">{t("chat.workspaceRecheckUnchanged")}</span>
          )}
          </div>
        ) : undefined}
      />
    </div>
  );
}

/** No provider is connected yet: the one step a first message needs, said before it is sent. */
export function ConnectModelBanner({ onConnect }: { onConnect: () => void }) {
  const { t } = useI18n();
  return (
    <div className="connect-model-banner" role="note">
      <div className="connect-model-text">
        <strong>{t("chat.connectModelTitle")}</strong>
        <span>{t("chat.connectModelBody")}</span>
      </div>
      <button type="button" className="connect-model-action" onClick={onConnect}>{t("chat.connectModelAction")}</button>
    </div>
  );
}

export function ModelErrorBanner({ error }: { error?: string | null }) {
  const { t } = useI18n();
  if (!error) return null;
  return <ModelNoticeBanner tone="error" title={t("chat.modelError")} body={error} />;
}

/** True when the selected model is known to accept image input (#584). Unknown modality info never blocks the user. */
export function modelSupportsImageInput(
  model: { provider: string; modelId: string } | null | undefined,
  modelList: { id: string; name: string; provider: string; providerName?: string; input?: string[] }[] | undefined
): boolean {
  if (!model) return true;
  const entry = modelList?.find((m) => m.provider === model.provider && m.id === model.modelId);
  if (!entry || !entry.input) return true;
  return entry.input.includes("image");
}

/** Surfaces `enabledModels` patterns that matched nothing, so a typo is visible (#307). */
export function ModelScopeWarningBanner({
  warnings,
  onDismiss,
  dismissLabel,
  onOpenModelsConfig,
}: {
  warnings?: ModelScopeWarning[];
  onDismiss?: () => void;
  dismissLabel?: string;
  onOpenModelsConfig?: () => void;
}) {
  const { t } = useI18n();
  if (!warnings || warnings.length === 0) return null;
  const mentionsUnauthenticated = warnings.some(
    (warning) => warning.code === "unauthenticated-provider" && (warning.unauthenticatedProviders?.length ?? 0) > 0,
  );
  const body = warnings.map((warning) => {
    if (warning.code === "unauthenticated-provider" && (warning.unauthenticatedProviders?.length ?? 0) > 0) {
      return t("chat.modelScopeUnauthenticated", {
        pattern: warning.pattern,
        providers: (warning.unauthenticatedProviders ?? []).join(", "),
      });
    }
    return warning.message;
  }).join("\n");
  return (
    <ModelNoticeBanner
      tone="warning"
      title={warnings.length > 1 ? t("chat.modelScopeWarnings") : t("chat.modelScopeWarning")}
      body={body}
      action={mentionsUnauthenticated && onOpenModelsConfig ? (
        <button
          type="button"
          onClick={onOpenModelsConfig}
          style={{
            flexShrink: 0,
            padding: "2px 8px",
            border: `1px solid rgba(234,179,8,0.45)`,
            borderRadius: "var(--radius-sm)",
            background: "transparent",
            color: "inherit",
            cursor: "pointer",
            fontSize: "var(--fs-micro)",
            lineHeight: 1.4,
            whiteSpace: "nowrap",
          }}
        >
          {t("chat.modelScopeConfigure")}
        </button>
      ) : undefined}
      onClose={onDismiss}
      dismissLabel={dismissLabel}
    />
  );
}

interface ReadingDocument {
  id: string;
  name: string;
  draftKey: string | undefined;
  controller: AbortController;
}

export const ChatInput = forwardRef<ChatInputHandle, Props>(function ChatInput({
  onClearDraft, onSend, onAttachFiles, onAbort, onSteer, onSideChat, onFollowUp, isStreaming, model, isAutoModelSelection, modelNames, modelList, modelError, workspaceUnavailable, onRecheckWorkspace, modelScopeWarnings, onDismissModelScopeWarnings, onOpenModelsConfig, onConnectModel, onModelChange, modelSwitching,
  defaultModel, onSetDefaultModel,
  onCompact, onAbortCompaction, isCompacting, compactError, compactNotice, compactResult, summarizationRetry, toolPreset, onToolPresetChange,
  thinkingLevel, isAutoThinkingSelection = false, onThinkingLevelChange, availableThinkingLevels, thinkingLevelMap,
  savedDefaultThinkingLevel, onSetDefaultThinkingLevel,
  retryInfo, onAbortRetry, routedModel, branchSummaryPending = false, onAbortBranchSummary, queuedMessages, onQueuedMessageAction, inputHistory = [], onRecallQueue,
  slashCommands, slashCommandsLoading, onLoadSlashCommands,
  extensionUiOpen = false, extensionUiWaiting = false,
  onBuiltinCommand,
  onAudioUnlock,
  onPromptWithStreamingBehavior,
  draftKey,
  cwd,
  chatOnly = false,
  chatAccess = null,
  chatFolders = null,
  onAddChatFolder,
  onToggleChatUnlocked,
  projectPath,
  onSelectProject,
  projectOptions = [],
  onProjectChange,
  autoFocus = false,
  contextUsage,
  sessionStats,
  onSessionStatsPanelOpen,
  compact = false,
}: Props, ref) {
  const { t } = useI18n();
  const { fontSize } = useChatAppearance();
  const isMobile = useIsMobile();
  const composerRef = useRef<HTMLDivElement | null>(null);
  const [composerTier, setComposerTier] = useState<ComposerTier>(() => (isMobile ? "narrow" : "normal"));

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;

    const updateTier = (width: number) => {
      let nextTier: ComposerTier = "normal";
      if (isMobile || width < 400) {
        nextTier = "narrow";
      } else if (width < 560) {
        nextTier = "compact";
      }
      setComposerTier((prev) => (prev === nextTier ? prev : nextTier));
    };

    updateTier(el.offsetWidth);

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = entry.contentRect?.width ?? el.offsetWidth;
        updateTier(width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isMobile]);

  const isNarrow = composerTier === "narrow";
  const isCompact = composerTier === "compact" || isNarrow;

  const enterSendMode = useEnterSendMode();
  const [value, setValue] = useState(() => (draftKey ? getDraft(draftKey)?.value ?? "" : ""));
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [automationDropdownOpen, setAutomationDropdownOpen] = useState(false);
  const [toolDropdownOpen, setToolDropdownOpen] = useState(false);
  const [thinkingDropdownOpen, setThinkingDropdownOpen] = useState(false);
  const [controlsMenuOpen, setControlsMenuOpen] = useState(false);
  const [projectDropdownOpen, setProjectDropdownOpen] = useState(false);
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>(() => (
    draftKey ? draftImagesToAttachedImages(getDraft(draftKey)?.images) : []
  ));
  const [attachedFiles, setAttachedFiles] = useState<ChatTextAttachment[]>(() => (
    draftKey ? getDraft(draftKey)?.files ?? [] : []
  ));
  const [pasteNotice, setPasteNotice] = useState<{ draftKey: string | undefined; message: string } | null>(null);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const attachedFilesRef = useRef(attachedFiles);
  /** Documents the server is still reading, each for the draft it was attached to. */
  const [readingDocuments, setReadingDocuments] = useState<ReadingDocument[]>([]);
  const readingDocumentsRef = useRef<ReadingDocument[]>([]);
  const attachQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);
  attachedFilesRef.current = attachedFiles;
  const projectLabel = getProjectLabel(projectPath, projectOptions);
  const trimmedValue = value.trimStart();
  const bashMode = !chatOnly && attachedImages.length === 0 && attachedFiles.length === 0 && trimmedValue.startsWith("!");
  const bashExcluded = bashMode && trimmedValue.startsWith("!!");
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashMenuMaxHeight, setSlashMenuMaxHeight] = useState<number | null>(null);
  const [atQuery, setAtQuery] = useState<AtQueryMatch | null>(null);
  // The directory just completed: its "@" is no longer in the text (see extractFileQuery).
  const openDirectoryRef = useRef<OpenDirectory | null>(null);
  const [atMenuOpen, setAtMenuOpen] = useState(false);
  const [atMenuMaxHeight, setAtMenuMaxHeight] = useState<number | null>(null);
  const [atActiveIndex, setAtActiveIndex] = useState(0);
  const [imageWarningDismissed, setImageWarningDismissed] = useState(false);
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const [historyActiveIndex, setHistoryActiveIndex] = useState(0);
  const [builtinCommandPending, setBuiltinCommandPending] = useState(false);
  const builtinCommandPendingRef = useRef(false);
  const [fileIndex, setFileIndex] = useState<{ cwd: string; entries: FileIndexEntry[]; truncated: boolean } | null>(null);
  const [fileIndexLoading, setFileIndexLoading] = useState(false);
  const [atServerResult, setAtServerResult] = useState<{ cwd: string; query: string; matches: FileIndexEntry[] } | null>(null);
  const [skillDormancyState, setSkillDormancyState] = useState<{
    cwd: string;
    values: Record<string, boolean>;
  } | null>(null);
  const skillDormancy = cwd && skillDormancyState?.cwd === cwd
    ? skillDormancyState.values
    : {};

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const projectDropdownRef = useRef<HTMLDivElement>(null);
  const toolDropdownRef = useRef<HTMLDivElement>(null);
  const thinkingDropdownRef = useRef<HTMLDivElement>(null);
  const automationDropdownRef = useRef<HTMLDivElement>(null);
  const controlsMenuRef = useRef<HTMLDivElement>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);
  const slashCommandsRequestedRef = useRef(false);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const atMenuRef = useRef<HTMLDivElement>(null);
  const atItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const historyItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const fileIndexMetaRef = useRef<{ cwd: string; fetchedAt: number } | null>(null);
  const fileIndexFetchingRef = useRef<string | null>(null);
  const draftKeyRef = useRef(draftKey);
  const valueRef = useRef(value);
  const attachedImagesRef = useRef(attachedImages);
  const pendingImageCountRef = useRef(0);
  // Explicit clearing invalidates attachment reads already in flight, so a late
  // image conversion/Word import cannot repopulate the cleared draft.
  const attachmentClearVersionRef = useRef(0);
  const {
    hashQuery, setHashQuery, hashMenuOpen, setHashMenuOpen, hashActiveIndex, setHashActiveIndex,
    hashMatches, hashItemRefs, sessionIndex, sessionMentionTargetsRef, updateHashQuery, applyHashCompletion,
  } = useSessionMentionPalette({ cwd: chatOnly ? null : cwd, value, setValue, setAtQuery, textareaRef });
  useEffect(() => {
    if (!chatOnly) return;
    setAtQuery(null);
    setAtMenuOpen(false);
    setHashQuery(null);
    setHashMenuOpen(false);
  }, [chatOnly, setHashMenuOpen, setHashQuery]);
  valueRef.current = value;
  attachedImagesRef.current = attachedImages;

  useImperativeHandle(ref, () => ({
    setText(text: string) {
      // An extension's setEditorText(): pi's editor setText() replaces the draft (empty clears it).
      // The DOM moves at once, not at the next render: a paste right after reads it.
      const ta = textareaRef.current;
      valueRef.current = text;
      if (ta) {
        ta.value = text;
        ta.setSelectionRange(text.length, text.length);
      }
      setValue(text);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    pasteText(text: string) {
      // An extension's pasteToEditor(): text at the caret, as pi's TUI pastes it. An empty
      // paste inserts nothing; over a selection it would delete it.
      if (!text) return;
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const next = ta.value.slice(0, start) + text + ta.value.slice(end);
      const pos = start + text.length;
      // Into the DOM at once: two pastes in a row arrive before React renders the first.
      valueRef.current = next;
      ta.value = next;
      ta.setSelectionRange(pos, pos);
      setValue(next);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    insertIfEmpty(text: string) {
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (current.trim()) return;
      valueRef.current = text;
      setValue(text);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    replaceMessage(message: UserMessage) {
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (!canRestoreUserMessage(current, attachedImagesRef.current.length + attachedFilesRef.current.length, pendingImageCountRef.current)) return false;

      // The message's attached files come back as attachments, not as markup in the text.
      const split = splitMessageForComposer(getUserMessageText(message));
      const restoredText = split.text;
      const restoredImages = draftImagesToAttachedImages(getUserMessageDraftImages(message));
      valueRef.current = restoredText;
      attachedImagesRef.current = restoredImages;
      attachedFilesRef.current = split.files;
      setAttachedFiles(split.files);
      setValue(restoredText);
      setAtQuery(null);
      setHashQuery(null);
      setHistoryMenuOpen(false);
      setAttachedImages((prev) => {
        prev.forEach(revokeImagePreview);
        return restoredImages;
      });
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
      return true;
    },
    prependText(text: string) {
      if (!text.trim()) return;
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      // Mirrors the TUI's queue restore: queued text first, then whatever
      // the user already typed, separated by a blank line.
      const combined = [text, current].filter((t) => t.trim()).join("\n\n");
      valueRef.current = combined;
      setValue(combined);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(combined.length, combined.length);
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    rekeyDraft(previousKey: string, nextKey: string) {
      // A document still being read moves with its draft.
      for (const item of readingDocumentsRef.current) if (item.draftKey === previousKey) item.draftKey = nextKey;
      updateReadingDocuments([...readingDocumentsRef.current]);
      if (previousKey === nextKey) return;
      if (draftKeyRef.current !== previousKey) {
        rekeyStoredDraft(previousKey, nextKey);
        return;
      }

      const currentDraft = {
        value: valueRef.current,
        images: attachedImagesRef.current.map(imageToDraftImage),
        files: attachedFilesRef.current,
      };
      const moved = rekeyStoredDraft(previousKey, nextKey, currentDraft) ?? { value: "", images: [] };
      const unchanged = moved.value === currentDraft.value
        && (moved.files?.length ?? 0) === currentDraft.files.length
        && moved.images.length === currentDraft.images.length
        && moved.images.every((image, index) => (
          image.data === currentDraft.images[index]?.data
          && image.mimeType === currentDraft.images[index]?.mimeType
        ));
      draftKeyRef.current = nextKey;
      if (unchanged) return;

      const movedImages = draftImagesToAttachedImages(moved.images);
      valueRef.current = moved.value;
      attachedImagesRef.current = movedImages;
      attachedFilesRef.current = moved.files ?? [];
      setAttachedFiles(attachedFilesRef.current);
      setValue(moved.value);
      setAttachedImages((current) => {
        current.forEach(revokeImagePreview);
        return movedImages;
      });
      setAtQuery(null);
      setHistoryMenuOpen(false);
    },
    restoreSubmission(text: string, images?: ChatDraftImage[], targetDraftKey?: string) {
      // A queued or rejected message carries its files as markup; they return as attachments.
      const { text: typedText, files: submittedFiles } = splitMessageForComposer(text);
      if (!typedText.trim() && !images?.length && !submittedFiles.length) return;

      // clearInput is queued before the submission handler runs. Compose with
      // that queued state so a fast rejection cannot observe stale DOM text and
      // then get overwritten by the clear.
      const currentDraftKey = draftKeyRef.current;
      const destinationDraftKey = targetDraftKey ?? currentDraftKey;
      const targetsCurrentComposer = destinationDraftKey === currentDraftKey;
      const storedDraft = !targetsCurrentComposer && destinationDraftKey
        ? getDraft(destinationDraftKey)
        : null;
      const restoredDraft = mergeRestoredSubmissionDraft(
        typedText,
        images,
        targetsCurrentComposer ? valueRef.current : (storedDraft?.value ?? ""),
        targetsCurrentComposer
          ? attachedImagesRef.current.map(imageToDraftImage)
          : (storedDraft?.images ?? []),
        submittedFiles,
        targetsCurrentComposer ? attachedFilesRef.current : storedDraft?.files,
      );
      // The first optimistic message switches ChatWindow out of its empty-state
      // layout and remounts this component. Persist synchronously so recovery is
      // not lost if this instance is the one being unmounted.
      if (destinationDraftKey) setDraft(destinationDraftKey, restoredDraft);
      if (!targetsCurrentComposer) return;
      const restoredImages = images?.length
        ? [
            ...draftImagesToAttachedImages(images).slice(
              0,
              Math.max(0, MAX_ATTACHED_IMAGES - attachedImagesRef.current.length),
            ),
            ...attachedImagesRef.current,
          ].slice(0, MAX_ATTACHED_IMAGES)
        : attachedImagesRef.current;
      // Session promotion can rekey this composer before React flushes the
      // functional updates below, so update the imperative snapshot first.
      valueRef.current = restoredDraft.value;
      attachedImagesRef.current = restoredImages;
      attachedFilesRef.current = restoredDraft.files ?? [];
      setAttachedFiles(attachedFilesRef.current);
      setValue((current) => {
        const restored = mergeRestoredSubmissionText(typedText, current);
        valueRef.current = restored;
        return restored;
      });
      setAtQuery(null);
      setHistoryMenuOpen(false);
      if (images?.length) {
        setAttachedImages((current) => {
          const available = Math.max(0, MAX_ATTACHED_IMAGES - current.length);
          const restored = draftImagesToAttachedImages(images)
            .slice(0, available);
          const next = restored.length > 0 ? [...restored, ...current] : current;
          attachedImagesRef.current = next;
          return next;
        });
      }
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    insertText(text: string) {
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + (v ? " " : "") + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start);
      const after = ta.value.slice(end);
      const sep = before.length > 0 && !before.endsWith(" ") ? " " : "";
      const newVal = before + sep + text + after;
      valueRef.current = newVal;
      setValue(newVal);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        const pos = start + sep.length + text.length;
        ta.setSelectionRange(pos, pos);
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    insertQuote(text: string) {
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + quoteSeparator(v) + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start);
      const inserted = quoteSeparator(before) + text;
      const newVal = before + inserted + ta.value.slice(end);
      valueRef.current = newVal;
      setValue(newVal);
      setAtQuery(null);
      setHashQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        const pos = start + inserted.length;
        ta.setSelectionRange(pos, pos);
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    addImages(files: File[]) {
      processImageFiles(files);
    },
    addTextFiles(files: File[]) {
      // Reading a document asks the server, so the user may have moved to another chat by
      // the time it answers: the files belong to the chat they were attached in.
      const startedIn = draftKeyRef.current;
      const clearVersion = attachmentClearVersionRef.current;
      // No answer yet means a chat about to start, which gets a folder; only a legacy one has none.
      const hasFolder = !chatAccess || chatAccess.state.folder !== null;
      // What an earlier batch could not attach is old news.
      setPasteNotice(null);
      const reading = files.map((file): ReadingDocument | null => chatDocumentKind(file) === null ? null : {
        id: crypto.randomUUID(), name: file.name, draftKey: startedIn, controller: new AbortController(),
      });
      updateReadingDocuments([...readingDocumentsRef.current, ...reading.filter((item) => item !== null)]);

      const attach = async () => {
        const rejected: ChatAttachmentRejection[] = [];
        let noticeKey = startedIn;
        for (const [index, file] of files.entries()) {
          const item = reading[index];
          const key = () => item ? item.draftKey : startedIn;
          const isHere = () => mountedRef.current && draftKeyRef.current === key();
          const cancelled = () => item ? item.controller.signal.aborted : clearVersion !== attachmentClearVersionRef.current;
          if (cancelled()) continue;
          const held = isHere() ? attachedFilesRef.current : getDraft(key() ?? "")?.files ?? [];
          const result = await readChatTextAttachments([file], held, (document) => readChatDocument(document, hasFolder, item?.controller.signal));
          if (cancelled()) continue;
          rejected.push(...result.rejected);
          if (result.accepted.length > 0) {
            if (isHere()) {
              const next = [...attachedFilesRef.current, ...result.accepted];
              attachedFilesRef.current = next;
              setAttachedFiles(next);
            } else {
              const target = key();
              const stored = target ? getDraft(target) ?? { value: "", images: [] } : null;
              if (target && stored) setDraft(target, { ...stored, files: [...(stored.files ?? []), ...result.accepted] });
            }
          }
          // In the same update as the finished chip, so the two never show together.
          noticeKey = key();
          if (item) updateReadingDocuments(readingDocumentsRef.current.filter((other) => other !== item));
        }
        if (rejected.length === 0) return;
        const detail = rejected.slice(0, 3).map((item) => {
          const limit = item.reason === "too-many" ? String(item.limit) : "limit" in item ? formatAttachmentSize(item.limit) : "";
          return `${item.name}: ${t(`chat.attachReason.${item.reason}`, { limit })}`;
        }).join("; ");
        setPasteNotice({ draftKey: noticeKey, message: t("chat.attachRejected", { detail }) });
      };
      // One batch at a time, so each file is checked against everything attached before it.
      const done = attachQueueRef.current.then(attach);
      attachQueueRef.current = done.catch(() => {});
      return done;
    },
    focus() {
      textareaRef.current?.focus();
    },
  }));

  // Activate the composer so New task / remounted chats are immediately typable
  // without an extra click. Defer past the click that opened the page (⌘N /
  // sidebar button) which would otherwise steal focus back.
  useEffect(() => {
    if (!autoFocus || isMobile) return;
    const id = window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(id);
  }, [autoFocus, isMobile, draftKey]);

  const appendAttachedImages = useCallback((newImages: AttachedImage[]) => {
    setAttachedImages((prev) => {
      const accepted = newImages.slice(0, Math.max(0, MAX_ATTACHED_IMAGES - prev.length));
      newImages.slice(accepted.length).forEach(revokeImagePreview);
      return [...prev, ...accepted];
    });
  }, []);

  const processImageFiles = useCallback(async (files: File[]) => {
    if (compact) return;
    const remaining = Math.max(
      0,
      MAX_ATTACHED_IMAGES - attachedImagesRef.current.length - pendingImageCountRef.current,
    );
    const imageFiles = files
      .filter((f) => f.type.startsWith("image/") && f.size <= MAX_ATTACHED_IMAGE_BYTES)
      .slice(0, remaining);
    if (!imageFiles.length) return;
    const clearVersion = attachmentClearVersionRef.current;
    pendingImageCountRef.current += imageFiles.length;
    try {
      const { images: newImages, unreadable } = await readAttachedImages(imageFiles);
      if (unreadable.length > 0) {
        setPasteNotice({ draftKey, message: t("chat.attachRejected", {
          detail: `${unreadable.join(", ")}: ${t("chat.attachReason.unreadable-image")}`,
        }) });
      }
      if (clearVersion !== attachmentClearVersionRef.current) newImages.forEach(revokeImagePreview);
      else appendAttachedImages(newImages);
    } finally {
      pendingImageCountRef.current -= imageFiles.length;
    }
  }, [appendAttachedImages, compact, draftKey, t]);

  const removeImage = useCallback((index: number) => {
    setAttachedImages((prev) => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      if (removed) revokeImagePreview(removed);
      attachedImagesRef.current = next;
      return next;
    });
  }, []);

  const clearImages = useCallback(() => {
    attachedImagesRef.current = [];
    setAttachedImages((prev) => {
      prev.forEach(revokeImagePreview);
      return [];
    });
  }, []);

  const clearAttachedFiles = useCallback(() => {
    attachedFilesRef.current = [];
    setAttachedFiles([]);
    setPasteNotice(null);
    setPreviewFileId(null);
  }, []);

  const removeAttachedFile = useCallback((id: string) => {
    const next = attachedFilesRef.current.filter((file) => file.id !== id);
    attachedFilesRef.current = next;
    setAttachedFiles(next);
  }, []);

  const updateReadingDocuments = useCallback((next: ReadingDocument[]) => {
    readingDocumentsRef.current = next;
    setReadingDocuments(next);
  }, []);

  const cancelReading = useCallback((matches: (item: ReadingDocument) => boolean) => {
    if (!readingDocumentsRef.current.some(matches)) return;
    for (const item of readingDocumentsRef.current) if (matches(item)) item.controller.abort();
    updateReadingDocuments(readingDocumentsRef.current.filter((item) => !matches(item)));
  }, [updateReadingDocuments]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const clearInput = useCallback(() => {
    valueRef.current = "";
    setValue("");
    setAtQuery(null);
    setHashQuery(null);
    setHistoryMenuOpen(false);
    if (draftKey) clearDraft(draftKey);
    if (draftKeyRef.current && draftKeyRef.current !== draftKey) clearDraft(draftKeyRef.current);
    clearImages();
    clearAttachedFiles();
    cancelReading((item) => item.draftKey === draftKeyRef.current);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }, [cancelReading, clearAttachedFiles, clearImages, draftKey, setHashQuery]);

  useEffect(() => {
    if (!draftKey || draftKeyRef.current !== draftKey) return;
    setDraft(draftKey, {
      value,
      images: attachedImages.map(imageToDraftImage),
      files: attachedFiles,
    });
  }, [attachedFiles, attachedImages, draftKey, value]);

  useEffect(() => {
    const previousDraftKey = draftKeyRef.current;
    if (previousDraftKey === draftKey) return;

    if (previousDraftKey) {
      setDraft(previousDraftKey, {
        value: valueRef.current,
        images: attachedImagesRef.current.map(imageToDraftImage),
        files: attachedFilesRef.current,
      });
    }

    const draft = draftKey ? getDraft(draftKey) : null;
    draftKeyRef.current = draftKey;
    const nextValue = draft?.value ?? "";
    const nextImages = draftImagesToAttachedImages(draft?.images);
    const nextFiles = draft?.files ?? [];
    valueRef.current = nextValue;
    attachedImagesRef.current = nextImages;
    attachedFilesRef.current = nextFiles;
    setAttachedFiles(nextFiles);
    setValue(nextValue);
    setAtQuery(null);
    setHashQuery(null);
    setHistoryMenuOpen(false);
    setAttachedImages((prev) => {
      prev.forEach(revokeImagePreview);
      return nextImages;
    });
  }, [draftKey, setHashQuery]);

  const resizeTextarea = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    if (ta.value) ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, []);

  useLayoutEffect(resizeTextarea, [value, fontSize, resizeTextarea]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    let previousWidth = -1;
    const observer = new ResizeObserver(([entry]) => {
      // Height updates also notify the observer; only remeasure on width changes.
      if (entry.contentRect.width === previousWidth) return;
      previousWidth = entry.contentRect.width;
      resizeTextarea();
    });
    observer.observe(ta);
    return () => observer.disconnect();
  }, [resizeTextarea]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    // Shift+Enter on desktop, Enter on mobile keyboards: every newline the
    // textarea inserts arrives here, while IME confirmations and sends do not.
    const continueList = (event: InputEvent) => {
      if (event.inputType !== "insertLineBreak" || event.isComposing) return;
      const edit = getMarkdownListContinuation(ta.value, ta.selectionStart, ta.selectionEnd);
      if (!edit) return;
      event.preventDefault();
      ta.setSelectionRange(edit.start, edit.end);
      // insertText keeps the edit on the native undo stack and fires the input
      // event that updates the controlled value.
      document.execCommand(edit.text ? "insertText" : "delete", false, edit.text);
    };
    ta.addEventListener("beforeinput", continueList);
    return () => ta.removeEventListener("beforeinput", continueList);
  }, []);

  useEffect(() => {
    return () => {
      attachedImagesRef.current.forEach(revokeImagePreview);
    };
  }, []);

  const runBuiltinCommand = useCallback(async (msg: string): Promise<boolean> => {
    if (attachedImages.length || attachedFilesRef.current.length || !msg.startsWith("/") || !onBuiltinCommand) return false;
    if (builtinCommandPendingRef.current) return true;
    builtinCommandPendingRef.current = true;
    setBuiltinCommandPending(true);
    try {
      const result = await onBuiltinCommand(msg);
      if (!result.handled) return false;
      if (!result.error && canClearBuiltinCommandInput(valueRef.current, attachedImagesRef.current.length, msg)) clearInput();
      return true;
    } finally {
      builtinCommandPendingRef.current = false;
      setBuiltinCommandPending(false);
    }
  }, [attachedImages.length, clearInput, onBuiltinCommand]);

  const submissionPendingRef = useRef(false);
  const submissionGenerationRef = useRef(0);
  useEffect(() => () => {
    submissionGenerationRef.current += 1;
    submissionPendingRef.current = false;
  }, [draftKey]);

  // Reference expansion can await network IO. One shared gate covers Send and
  // both queue actions, and an old request must never clear a newer draft.
  const submitResolvedMessage = useCallback(async (
    msg: string,
    images: AttachedImage[],
    submit: (message: string, images?: AttachedImage[]) => void,
    clearBeforeSubmit = false,
  ) => {
    if (submissionPendingRef.current || draftKeyRef.current !== draftKey) return;
    submissionPendingRef.current = true;
    const generation = submissionGenerationRef.current;
    const clearVersion = attachmentClearVersionRef.current;
    const text = valueRef.current;
    const files = attachedFilesRef.current;
    const targets = new Map(sessionMentionTargetsRef.current);
    try {
      const resolved = await resolveSessionReferences(msg, targets);
      if (generation !== submissionGenerationRef.current
        || draftKeyRef.current !== draftKey
        || clearVersion !== attachmentClearVersionRef.current) return;
      const unchanged = () => valueRef.current === text && attachedImagesRef.current === images
        && attachedFilesRef.current === files;
      // Queue handlers can synchronously restore a rejected submission.
      if (clearBeforeSubmit && unchanged()) clearInput();
      submit(composeMessageWithAttachedFiles(resolved, files), images.length ? images : undefined);
      if (!clearBeforeSubmit && unchanged()) clearInput();
    } finally {
      if (generation === submissionGenerationRef.current) submissionPendingRef.current = false;
    }
  }, [draftKey, clearInput, sessionMentionTargetsRef]);

  // A message sent now would go without the document the user just attached.
  const isReadingDocuments = useCallback(() => (
    readingDocumentsRef.current.some((item) => item.draftKey === draftKeyRef.current)
  ), []);

  const handleSend = useCallback(async () => {
    const msg = value.trim();
    if (!msg && !attachedImages.length && !attachedFilesRef.current.length) return;
    if (isReadingDocuments()) return;
    onAudioUnlock?.();
    const builtinAllowed = !isStreaming || offersBuiltinSlashCommandWhileStreaming(msg);
    if (builtinAllowed && await runBuiltinCommand(msg)) return;
    if (isStreaming) return;
    // A run cannot start in a cwd that is gone; keep the draft until it is back or another project is picked.
    if (workspaceUnavailable) return;
    await submitResolvedMessage(msg, attachedImages, onSend);
  }, [value, attachedImages, workspaceUnavailable, isStreaming, isReadingDocuments, runBuiltinCommand, onSend, onAudioUnlock, submitResolvedMessage]);

  const slashQuery = !compact && value.startsWith("/") && !/\s/.test(value.slice(1))
    ? value.slice(1).toLowerCase()
    : null;

  const filteredSlashCommands = (() => {
    if (slashQuery === null) return [];
    const builtinCommands = isStreaming
      ? BUILTIN_SLASH_COMMANDS.filter((command) => command.availableWhileStreaming)
      : BUILTIN_SLASH_COMMANDS;
    const commands = [...builtinCommands, ...(slashCommands ?? [])];
    return [...commands]
      .filter((command) => {
        const name = command.name.toLowerCase();
        const description = getSlashDescription(command, t).toLowerCase();
        return name.includes(slashQuery) || description.includes(slashQuery);
      })
      .sort((a, b) => {
        const rankDelta = slashMatchRank(a, slashQuery, t) - slashMatchRank(b, slashQuery, t);
        if (rankDelta !== 0) return rankDelta;
        return SLASH_SOURCE_ORDER[a.source] - SLASH_SOURCE_ORDER[b.source]
          || TEXT_COLLATOR.compare(a.name, b.name);
      });
  })();

  const {
    commands: displayedSlashCommands,
    groups: groupedSlashCommands,
  } = buildSlashCommandLayout(filteredSlashCommands, skillDormancy);

  const slashCommandCountLabel = filteredSlashCommands.length === 1
    ? t(slashQuery ? "chat.match" : "chat.command")
    : t(slashQuery ? "chat.matches" : "chat.commands", { count: filteredSlashCommands.length });
  const hasInputText = Boolean(value.trim());
  const canQueueStreamingMessage = hasInputText || attachedImages.length > 0 || attachedFiles.length > 0;
  const readingHere = readingDocuments.filter((item) => item.draftKey === draftKey);
  const canSend = canQueueStreamingMessage && !workspaceUnavailable && readingHere.length === 0;
  const showStop = isStreaming && !canQueueStreamingMessage;
  // Warn when images are attached but the selected model is known not to accept
  // image input (#584), including a resolved default. Unknown models stay silent.
  const showImageUnsupportedWarning = (
    attachedImages.length > 0
    && !modelSupportsImageInput(model, modelList)
    && !imageWarningDismissed
  );
  useEffect(() => {
    if (attachedImages.length === 0) setImageWarningDismissed(false);
  }, [attachedImages.length]);

  // ── @ file autocomplete ──────────────────────────────────────────────────
  // Recomputed from the text before the caret on every change/caret move.
  // Disabled entirely when there is no cwd (new session without a directory).
  const updateAtQuery = useCallback((text: string, cursor: number | null) => {
    if (chatOnly || !cwd) {
      setAtQuery(null);
      return;
    }
    const pos = cursor ?? text.length;
    setAtQuery(extractFileQuery(text.slice(0, pos), openDirectoryRef.current));
  }, [chatOnly, cwd]);

  const atQueryText = atQuery?.query ?? null;
  const atLocalFileMatches: FileIndexEntry[] = React.useMemo(() => (
    atQueryText !== null && fileIndex && fileIndex.cwd === cwd
      ? filterFileEntries(fileIndex.entries, atQueryText, 12)
      : []
  ), [atQueryText, fileIndex, cwd]);

  // When the client index is truncated (repo larger than the index cap),
  // local filtering cannot see deep files, so queries are also ranked
  // server-side against the full listing. Local matches render immediately
  // and are replaced when the (debounced) server result for the current
  // query arrives; stale responses are ignored via the query/cwd tag.
  const needsServerSearch = Boolean(atQueryText && fileIndex?.truncated && fileIndex.cwd === cwd);
  useEffect(() => {
    if (!needsServerSearch || !cwd || !atQueryText) return;
    const fetchCwd = cwd;
    const query = atQueryText;
    const timer = setTimeout(() => {
      fetch(`/api/file-index?cwd=${encodeURIComponent(fetchCwd)}&q=${encodeURIComponent(query)}`)
        .then((res) => {
          if (!res.ok) throw new Error(`file search failed: ${res.status}`);
          return res.json() as Promise<{ matches?: FileIndexEntry[] }>;
        })
        .then((data) => setAtServerResult({ cwd: fetchCwd, query, matches: data.matches ?? [] }))
        .catch(() => {
          // Keep showing local matches; the next keystroke retries.
        });
    }, 150);
    return () => clearTimeout(timer);
  }, [needsServerSearch, atQueryText, cwd]);

  const serverResultInUse = needsServerSearch
    && atServerResult !== null
    && atServerResult.cwd === cwd
    && atServerResult.query === atQueryText;
  const atMatches: FileIndexEntry[] = serverResultInUse ? atServerResult.matches : atLocalFileMatches;

  // Open/reset the menu whenever the @token appears or changes (mirrors the
  // slash menu: Escape closes it, the next keystroke re-opens it).
  const atTokenKey = atQuery === null ? null : `${atQuery.start}:${atQuery.quoted ? 1 : 0}:${atQuery.query}`;
  useEffect(() => {
    if (atTokenKey === null) {
      setAtMenuOpen(false);
      setAtActiveIndex(0);
      return;
    }
    setAtMenuOpen(true);
    setAtActiveIndex(0);
  }, [atTokenKey]);

  // Fetch the file index when the menu opens. The server caches per cwd for
  // ~10s, so re-opening refreshes cheaply; while typing nothing refetches.
  const atTokenActive = atQuery !== null;
  useEffect(() => {
    if (!atTokenActive || !cwd) return;
    const meta = fileIndexMetaRef.current;
    if (meta && meta.cwd === cwd && Date.now() - meta.fetchedAt < 10_000) return;
    if (fileIndexFetchingRef.current === cwd) return;
    fileIndexFetchingRef.current = cwd;
    const fetchCwd = cwd;
    setFileIndexLoading(true);
    fetch(`/api/file-index?cwd=${encodeURIComponent(fetchCwd)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`file index failed: ${res.status}`);
        return res.json() as Promise<{ files?: string[]; truncated?: boolean }>;
      })
      .then((data) => {
        setFileIndex({ cwd: fetchCwd, entries: buildEntriesFromFiles(data.files ?? []), truncated: !!data.truncated });
        fileIndexMetaRef.current = { cwd: fetchCwd, fetchedAt: Date.now() };
      })
      .catch(() => {
        // Leave any previous index in place; next open retries.
        fileIndexMetaRef.current = null;
      })
      .finally(() => {
        fileIndexFetchingRef.current = null;
        setFileIndexLoading(false);
      });
  }, [atTokenActive, cwd]);

  const applyAtCompletion = useCallback((entry: FileIndexEntry) => {
    if (!atQuery) return;
    const ta = textareaRef.current;
    const cursor = ta?.selectionStart ?? value.length;
    const before = value.slice(0, atQuery.start);
    let after = value.slice(cursor);
    // Completing inside a quoted token (@"my dir/… with the caret before the
    // closing quote): the replacement carries its own closing quote, so drop
    // the old one right after the caret (mirrors the TUI's applyCompletion).
    if (atQuery.quoted && after.startsWith('"')) {
      after = after.slice(1);
    }
    const insert = buildAtInsertText(entry.path, entry.isDir, atQuery.quoted);
    const newValue = before + insert.text + after;
    const newPos = before.length + insert.cursorOffset;
    setValue(newValue);
    // setValue alone does not fire onChange — re-derive the token here. Files
    // end with a space (token closes, menu hides); directories end with "/"
    // before the caret (token stays open for drill-down into the directory).
    openDirectoryRef.current = entry.isDir
      ? { before, inserted: insert.text.slice(0, insert.cursorOffset) }
      : null;
    setAtQuery(extractFileQuery(newValue.slice(0, newPos), openDirectoryRef.current));
    setHashQuery(extractHashQuery(newValue.slice(0, newPos)));
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(newPos, newPos);
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    });
  }, [atQuery, value, setHashQuery]);

  useEffect(() => {
    if (atActiveIndex >= atMatches.length) {
      setAtActiveIndex(Math.max(0, atMatches.length - 1));
    }
  }, [atMatches.length, atActiveIndex]);

  useEffect(() => {
    atItemRefs.current.length = atMatches.length;
  }, [atMatches.length]);

  useEffect(() => {
    if (!atMenuOpen) return;
    atItemRefs.current[atActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [atActiveIndex, atMenuOpen]);

  useEffect(() => {
    if (historyActiveIndex >= inputHistory.length) {
      setHistoryActiveIndex(Math.max(0, inputHistory.length - 1));
    }
  }, [inputHistory.length, historyActiveIndex]);

  useEffect(() => {
    historyItemRefs.current.length = inputHistory.length;
  }, [inputHistory.length]);

  useEffect(() => {
    if (!historyMenuOpen || extensionUiOpen) return;
    historyItemRefs.current[historyActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [historyActiveIndex, historyMenuOpen, extensionUiOpen]);

  const applyHistoryInput = useCallback((entry: ComposerHistoryEntry) => {
    // Same admission as editing history: a restored prompt must not append to
    // a draft the user is still writing. Their text stays untouched if refused.
    const ta = textareaRef.current;
    const current = ta ? ta.value : value;
    if (!canRestoreUserMessage(current, attachedImagesRef.current.length + attachedFilesRef.current.length, pendingImageCountRef.current)) return;
    const { text: restoredText, files: restoredFiles } = splitMessageForComposer(entry.text);
    const restoredImages = draftImagesToAttachedImages(entry.images);
    attachmentClearVersionRef.current += 1;
    cancelReading((item) => item.draftKey === draftKeyRef.current);
    valueRef.current = restoredText;
    attachedImagesRef.current = restoredImages;
    attachedFilesRef.current = restoredFiles;
    setAttachedFiles(restoredFiles);
    setValue(restoredText);
    setAttachedImages((previous) => {
      previous.forEach(revokeImagePreview);
      return restoredImages;
    });
    setHistoryMenuOpen(false);
    setHistoryActiveIndex(0);
    setAtQuery(null);
    setHashQuery(null);
    requestAnimationFrame(() => {
      const area = textareaRef.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(restoredText.length, restoredText.length);
      area.style.height = "auto";
      area.style.height = `${Math.min(area.scrollHeight, 200)}px`;
    });
  }, [cancelReading, setHashQuery, value]);

  const applySlashCommand = useCallback((command: SlashCommandPaletteItem) => {
    const nextValue = `/${command.name} `;
    setValue(nextValue);
    setSlashMenuOpen(false);
    setSlashActiveIndex(0);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(nextValue.length, nextValue.length);
      ta.style.height = "auto";
      ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
    });
  }, []);

  const sendToSideChat = useCallback(() => {
    const msg = value.trim();
    if (!msg || attachedImages.length || !onSideChat) return;
    clearInput();
    onSideChat(msg);
  }, [value, attachedImages, onSideChat, clearInput]);

  const sendQueued = useCallback(async (mode: "steer" | "followup") => {
    const msg = value.trim();
    if (!msg && !attachedImages.length && !attachedFilesRef.current.length) return;
    if (isReadingDocuments()) return;
    onAudioUnlock?.();
    const hasFiles = attachedFilesRef.current.length > 0;
    const queue = () => submitResolvedMessage(msg, attachedImages, (resolvedMessage, images) => {
      const streamingBehavior = mode === "steer" ? "steer" : "followUp";
      if (mode === "steer" && msg.startsWith("/") && !hasFiles && onPromptWithStreamingBehavior) {
        onPromptWithStreamingBehavior(resolvedMessage, streamingBehavior, images);
      } else if (mode === "steer" && onSteer) {
        onSteer(resolvedMessage, images);
      } else if (mode === "followup" && onFollowUp) {
        onFollowUp(resolvedMessage, images);
      }
    }, true);
    if (!attachedImages.length && !attachedFilesRef.current.length && onBuiltinCommand && canRunBuiltinSlashCommandWhileStreaming(msg)) {
      void runBuiltinCommand(msg);
      return;
    }
    if (!attachedImages.length && !attachedFilesRef.current.length && onBuiltinCommand && isBareMcpCommand(msg)) {
      // Settings > MCP opens when pi's built-in MCP extension owns /mcp; another
      // extension's /mcp is queued as before. The composer is disabled meanwhile.
      void runBuiltinCommand(msg).then((handled) => {
        if (!handled) void queue();
      }, () => void queue());
      return;
    }
    void queue();
  }, [value, attachedImages, onBuiltinCommand, onPromptWithStreamingBehavior, onSteer, onFollowUp, onAudioUnlock, isReadingDocuments, runBuiltinCommand, submitResolvedMessage]);

  const getNextSlashIndex = useCallback((direction: "up" | "down" | "left" | "right") => {
    const lastIndex = displayedSlashCommands.length - 1;
    if (lastIndex < 0) return 0;

    if (direction === "left") return Math.max(0, slashActiveIndex - 1);
    if (direction === "right") return Math.min(lastIndex, slashActiveIndex + 1);

    const currentNode = slashItemRefs.current[slashActiveIndex];
    if (!currentNode) {
      return direction === "down"
        ? Math.min(lastIndex, slashActiveIndex + 1)
        : Math.max(0, slashActiveIndex - 1);
    }

    const currentRect = currentNode.getBoundingClientRect();
    const currentX = currentRect.left + currentRect.width / 2;
    const currentY = currentRect.top + currentRect.height / 2;
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let index = 0; index <= lastIndex; index += 1) {
      if (index === slashActiveIndex) continue;
      const node = slashItemRefs.current[index];
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const candidateY = rect.top + rect.height / 2;
      const verticalDelta = candidateY - currentY;
      if (direction === "down" ? verticalDelta <= 4 : verticalDelta >= -4) continue;

      const candidateX = rect.left + rect.width / 2;
      const score = Math.abs(verticalDelta) * 1000 + Math.abs(candidateX - currentX);
      if (score < bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    }

    if (bestIndex >= 0) return bestIndex;
    return direction === "down"
      ? Math.min(lastIndex, slashActiveIndex + 1)
      : Math.max(0, slashActiveIndex - 1);
  }, [displayedSlashCommands.length, slashActiveIndex]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      const nativeEvent = e.nativeEvent;
      const enterKey = e.key === "Enter" && !e.shiftKey;
      const sendShortcut = isMobile || enterSendMode === "ctrlEnter"
        ? enterKey && (e.ctrlKey || e.metaKey)
        : enterKey;
      // Popup menus and the IME guard take plain Enter in either send mode on a
      // desktop keyboard. Mobile keyboards insert a line break on Enter, so they
      // keep using the send shortcut there.
      const acceptShortcut = isMobile ? sendShortcut : enterKey;
      const recentlyComposed = Date.now() - lastCompositionEndAtRef.current < COMPOSITION_END_ENTER_GRACE_MS;
      const isComposing =
        isComposingRef.current ||
        nativeEvent.isComposing ||
        nativeEvent.keyCode === 229;

      if (acceptShortcut && (isComposing || recentlyComposed)) {
        if (recentlyComposed) e.preventDefault();
        return;
      }

      if (historyMenuOpen && !extensionUiOpen && !isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHistoryActiveIndex((i) => Math.min(Math.max(0, inputHistory.length - 1), i + 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setHistoryActiveIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setHistoryMenuOpen(false);
          return;
        }
        if ((e.key === "Tab" || acceptShortcut) && inputHistory[historyActiveIndex]) {
          e.preventDefault();
          applyHistoryInput(inputHistory[historyActiveIndex]);
          return;
        }
      }

      if (slashMenuOpen && slashQuery !== null && !extensionUiOpen && !isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("down"));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("up"));
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("right"));
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("left"));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSlashMenuOpen(false);
          return;
        }
        const selectedCommand = displayedSlashCommands[slashActiveIndex];
        if (e.key === "Tab" && selectedCommand) {
          e.preventDefault();
          applySlashCommand(selectedCommand);
          return;
        }
        if (acceptShortcut && selectedCommand) {
          e.preventDefault();
          if (sendShortcut && submitsSlashCommandOnEnter(value, selectedCommand, isStreaming)) {
            setSlashMenuOpen(false);
            void handleSend();
          } else {
            applySlashCommand(selectedCommand);
          }
          return;
        }
      }

      // @ file menu — skip while composing so IME candidate navigation
      // (arrows/Enter/Tab) is never intercepted.
      if (hashMenuOpen && hashQuery !== null && !extensionUiOpen && !isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHashActiveIndex((i) => Math.min(Math.max(0, hashMatches.length - 1), i + 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setHashActiveIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setHashMenuOpen(false);
          return;
        }
        if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) && hashMatches[hashActiveIndex]) {
          e.preventDefault();
          applyHashCompletion(hashMatches[hashActiveIndex]);
          return;
        }
      }

      if (atMenuOpen && atQuery !== null && !extensionUiOpen && !isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setAtActiveIndex((i) => cycleListIndex(i, atMatches.length, 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setAtActiveIndex((i) => cycleListIndex(i, atMatches.length, -1));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setAtMenuOpen(false);
          return;
        }
        if ((e.key === "Tab" || acceptShortcut) && atMatches[atActiveIndex]) {
          e.preventDefault();
          applyAtCompletion(atMatches[atActiveIndex]);
          return;
        }
      }

      if (e.key === "ArrowUp" && !isComposing && !isStreaming && inputHistory.length > 0 && value.trim().length === 0) {
        e.preventDefault();
        setSlashMenuOpen(false);
        setAtMenuOpen(false);
        setHashMenuOpen(false);
        setHistoryActiveIndex(inputHistory.length - 1);
        setHistoryMenuOpen(true);
        return;
      }

      // Esc stops the agent when no slash/@/history menu or IME composition is active and no
      // extension UI waits on the person.
      if (e.key === "Escape" && !isComposing && isStreaming && onAbort && !extensionUiWaiting) {
        e.preventDefault();
        onAbort();
        return;
      }

      if (sendShortcut) {
        e.preventDefault();
        if (isStreaming && (onSteer || onFollowUp)) {
          sendQueued(onFollowUp ? "followup" : "steer");
        } else {
          handleSend();
        }
      }
    },
    [isMobile, enterSendMode, isStreaming, onSteer, onFollowUp, onAbort, extensionUiOpen, extensionUiWaiting, slashMenuOpen, slashQuery, displayedSlashCommands, slashActiveIndex, applySlashCommand, sendQueued, handleSend, getNextSlashIndex, hashMenuOpen, hashQuery, hashMatches, hashActiveIndex, applyHashCompletion, atMenuOpen, atQuery, atMatches, atActiveIndex, applyAtCompletion, historyMenuOpen, inputHistory, historyActiveIndex, applyHistoryInput, value, setHashActiveIndex, setHashMenuOpen]
  );

  const handleInput = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, []);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const html = e.clipboardData?.getData("text/html") ?? "";
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const route = choosePasteRoute({
      compact,
      itemTypes: items.map((item) => item.type),
      text,
      desktop: isTauriDesktop(),
    });
    if (route === "image-items") {
      e.preventDefault();
      const files = items
        .filter((item) => item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((f): f is File => f !== null);
      processImageFiles(files);
      return;
    }
    // WebKitGTK (Linux) delivers an empty clipboardData.items list on paste
    // even when the clipboard holds an image (WebKit bug 320303). Fall back to
    // the Tauri clipboard-manager readImage() only in the desktop shell, and
    // only when the browser gave us no plain text: WebKitGTK also reports empty
    // items for text another process wrote (#294).
    if (route === "native-image") {
      e.preventDefault();
      void readClipboardImageFileNative()
        .then((file) => {
          if (file) processImageFiles([file]);
        })
        .catch(() => {
          /* nothing to paste */
        });
      return;
    }

    if (!compact && text.length >= LONG_PASTE_MIN_CHARACTERS) {
      e.preventDefault();
      const result = createPastedTextAttachment(text, attachedFilesRef.current, t("chat.pastedTextName"));
      if (result.rejection) {
        const rejection = result.rejection;
        const limit = rejection.reason === "too-many" ? String(rejection.limit)
          : "limit" in rejection ? formatAttachmentSize(rejection.limit) : "";
        setPasteNotice({ draftKey, message: t("chat.attachRejected", {
          detail: `${rejection.name}: ${t(`chat.attachReason.${rejection.reason}`, { limit })}`,
        }) });
      } else {
        const next = [...attachedFilesRef.current, result.file];
        attachedFilesRef.current = next;
        setAttachedFiles(next);
        setPasteNotice({ draftKey, message: t("chat.longPasteAttached") });
        setHistoryMenuOpen(false);
        setSlashMenuOpen(false);
        setAtMenuOpen(false);
        setHashMenuOpen(false);
      }
      return;
    }
    if (!html || !text) return;
    const document = new DOMParser().parseFromString(html, "text/html");
    const links = Array.from(document.querySelectorAll("a[href]"), (link) => {
      const label = link.textContent ?? "";
      const range = document.createRange();
      range.setStart(document.body, 0);
      range.setEndBefore(link);
      return {
        label,
        href: link.getAttribute("href")?.trim() ?? "",
        occurrence: label ? range.toString().split(label).length - 1 : 0,
      };
    });
    const markdown = replaceLinksWithMarkdown(text, links);
    if (markdown === null) return;

    const ta = e.currentTarget;
    const start = ta.selectionStart;
    const nextValue = ta.value.slice(0, start) + markdown + ta.value.slice(ta.selectionEnd);
    e.preventDefault();
    valueRef.current = nextValue;
    setValue(nextValue);
    setHistoryMenuOpen(false);
    updateAtQuery(nextValue, start + markdown.length);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(start + markdown.length, start + markdown.length);
    });
  }, [compact, processImageFiles, updateAtQuery, draftKey, t, setHashMenuOpen]);

  const restoreAttachmentAsText = useCallback((file: ChatTextAttachment) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const nextValue = ta.value.slice(0, start) + file.text + ta.value.slice(ta.selectionEnd);
    valueRef.current = nextValue;
    setValue(nextValue);
    removeAttachedFile(file.id);
    setPreviewFileId(null);
    setPasteNotice(null);
    setHistoryMenuOpen(false);
    updateAtQuery(nextValue, start + file.text.length);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(start + file.text.length, start + file.text.length);
      handleInput();
    });
  }, [removeAttachedFile, updateAtQuery, handleInput]);

  useEffect(() => {
    if (slashQuery === null) {
      setSlashMenuOpen(false);
      setSlashActiveIndex(0);
      slashCommandsRequestedRef.current = false;
      return;
    }
    setSlashMenuOpen(true);
    setSlashActiveIndex(0);
    if (!slashCommandsRequestedRef.current && onLoadSlashCommands) {
      slashCommandsRequestedRef.current = true;
      Promise.resolve(onLoadSlashCommands()).catch(() => {
        slashCommandsRequestedRef.current = false;
      });
    }
  }, [slashQuery, onLoadSlashCommands]);

  // Lazy-load skill dormancy (disable-model-invocation) each time the slash
  // palette opens, so toggles made in the skills panel are reflected on the
  // next open. Failures degrade silently to the unannotated palette.
  useEffect(() => {
    if (!slashMenuOpen || !cwd) return;
    const requestCwd = cwd;
    let cancelled = false;
    setSkillDormancyState({ cwd: requestCwd, values: {} });
    fetch(`/api/skills?cwd=${encodeURIComponent(requestCwd)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`skills fetch failed: ${res.status}`);
        return res.json() as Promise<Partial<SkillsResponse>>;
      })
      .then((data) => {
        if (cancelled) return;
        const dormancy: Record<string, boolean> = {};
        for (const skill of data.skills ?? []) dormancy[skill.name] = skill.disableModelInvocation;
        setSkillDormancyState({ cwd: requestCwd, values: dormancy });
      })
      .catch(() => {
        if (!cancelled) setSkillDormancyState({ cwd: requestCwd, values: {} });
      });
    return () => {
      cancelled = true;
    };
  }, [slashMenuOpen, cwd]);

  useEffect(() => {
    if (slashActiveIndex >= displayedSlashCommands.length) {
      setSlashActiveIndex(Math.max(0, displayedSlashCommands.length - 1));
    }
  }, [displayedSlashCommands.length, slashActiveIndex]);

  useEffect(() => {
    slashItemRefs.current.length = displayedSlashCommands.length;
  }, [displayedSlashCommands.length]);

  useEffect(() => {
    if (!slashMenuOpen || extensionUiOpen) return;
    slashItemRefs.current[slashActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [slashActiveIndex, slashMenuOpen, extensionUiOpen]);

  // Build model options: prefer modelList (has provider info), fallback to modelNames.
  // Memoized: the composer re-renders on every streaming delta.
  const fallbackProvider = model?.provider;
  const modelOptions: ModelOption[] = useMemo(() => {
    if (modelList && modelList.length > 0) {
      return modelList.map((m) => ({ provider: m.provider, providerName: m.providerName, modelId: m.id, name: m.name })).sort(compareModelOptions);
    }
    return Object.entries(modelNames ?? {}).map(([modelId, name]) => ({
      provider: fallbackProvider ?? "unknown",
      modelId,
      name,
    })).sort(compareModelOptions);
  }, [modelList, modelNames, fallbackProvider]);
  const routedModelName = routedModel
    ? modelOptions.find((option) => option.provider === routedModel.provider && option.modelId === routedModel.id)?.name
      ?? modelNames?.[routedModel.id]
      ?? routedModel.id
    : null;

  // extensionUiOpen too: the menu mounts again once an extension's dialog closes.
  useLayoutEffect(() => {
    if (!slashMenuOpen || slashQuery === null || extensionUiOpen) {
      setSlashMenuMaxHeight(null);
      return;
    }
    const menu = slashMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
      setSlashMenuMaxHeight((current) => current === nextHeight ? current : nextHeight);
    });
  }, [slashMenuOpen, slashQuery, extensionUiOpen]);

  useLayoutEffect(() => {
    if (!atMenuOpen || atQuery === null || extensionUiOpen) {
      setAtMenuMaxHeight(null);
      return;
    }
    const menu = atMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
      setAtMenuMaxHeight((current) => current === nextHeight ? current : nextHeight);
    });
  }, [atMenuOpen, atQuery, extensionUiOpen]);


  const compactSavedTokens = compactResult
    ? Math.max(0, compactResult.tokensBefore - compactResult.estimatedTokensAfter)
    : 0;
  const compactResultText = compactResult
    ? `${compactResult.reason && compactResult.reason !== "manual" ? `${compactResult.reason[0].toUpperCase()}${compactResult.reason.slice(1)} ` : t("chat.compacted")} ${formatTokenCount(compactResult.tokensBefore)} -> ${formatTokenCount(compactResult.estimatedTokensAfter)} tokens (${t("chat.tokensSaved", { saved: formatTokenCount(compactSavedTokens) })})`
    : null;
  const resolvedThinkingLevel = thinkingLevel && thinkingLevel !== "auto" ? thinkingLevel : null;
  const thinkingDisplayLabel = (() => {
    const lvl = resolvedThinkingLevel ?? "auto";
    const mapped = lvl === "auto" ? undefined : thinkingLevelMap?.[lvl];
    return mapped != null && mapped !== lvl ? mapped : t(`chat.thinkingName.${lvl}`);
  })();
  const rawToolPresetLabel = Object.entries(TOOL_PRESET_MAP).find(([, v]) => v === (toolPreset ?? "configured"))?.[0] ?? "configured";
  // A chat (no folder) and the "Chat only" tool preset of a project are different things.
  const chatUnlocked = chatOnly && Boolean(chatAccess?.state.unlocked);
  const chatFolderCount = chatOnly && !chatUnlocked ? chatFolders?.folders.length ?? 0 : 0;
  const toolPresetLabel = chatOnly
    ? t(chatUnlocked ? "chat.chatUnlocked" : "chat.chatWorkspace")
    : t(`chat.toolPresetName.${rawToolPresetLabel}`);
  // One chip for reasoning + tools: the level always, the preset only when it
  // departs from settings.json ("configured" is the unremarkable default).
  const runSettingsLabel = [
    onThinkingLevelChange ? t("chat.reasoningChip", { level: thinkingDisplayLabel }) : null,
    chatOnly ? t(chatUnlocked ? "chat.chatUnlocked" : "chat.chatWorkspace") : null,
    !onThinkingLevelChange && chatOnly ? toolPresetLabel : null,
    chatFolderCount > 0 ? t(chatFolderCount === 1 ? "chat.chatFolderCountOne" : "chat.chatFolderCount", { count: chatFolderCount }) : null,
  ].filter(Boolean).join(" · ");
  const runSettingsTitle = [
    onThinkingLevelChange
      ? (isStreaming
        ? t("chat.currentReasoning", { level: thinkingDisplayLabel })
        : t("chat.changeReasoning", { level: thinkingDisplayLabel }))
      : null,
    chatOnly
      ? chatUnlocked
        ? `${t("chat.chatUnlocked")}: ${t("chat.chatUnlockedDescription")}`
        : `${t("chat.chatWorkspace")}: ${t(chatAccess && !chatAccess.state.folder ? "chat.chatOnlyDescription" : "chat.chatFolderDescription")}`
      : null,
    onToolPresetChange ? t("chat.changeToolPreset") + `: ${toolPresetLabel}` : null,
  ].filter(Boolean).join(" · ");

  // Close dropdowns on outside click
  useMenuNavigation(toolDropdownOpen, toolDropdownRef, () => setToolDropdownOpen(false));
  useMenuNavigation(thinkingDropdownOpen, thinkingDropdownRef, () => setThinkingDropdownOpen(false));
  useMenuNavigation(projectDropdownOpen, projectDropdownRef, () => setProjectDropdownOpen(false));
  useMenuNavigation(automationDropdownOpen, automationDropdownRef, () => setAutomationDropdownOpen(false));
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (toolDropdownRef.current && !toolDropdownRef.current.contains(e.target as Node)) setToolDropdownOpen(false);
      if (thinkingDropdownRef.current && !thinkingDropdownRef.current.contains(e.target as Node)) {
        setThinkingDropdownOpen(false);
      }
      if (automationDropdownRef.current && !automationDropdownRef.current.contains(e.target as Node)) {
        setAutomationDropdownOpen(false);
      }
      if (controlsMenuRef.current && !controlsMenuRef.current.contains(e.target as Node)) {
        setControlsMenuOpen(false);
      }
      if (projectDropdownRef.current && !projectDropdownRef.current.contains(e.target as Node)) {
        setProjectDropdownOpen(false);
      }
      if (historyMenuRef.current && !historyMenuRef.current.contains(e.target as Node) && !textareaRef.current?.contains(e.target as Node)) {
        setHistoryMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (!isMobile) setControlsMenuOpen(false);
  }, [isMobile]);



  return (
    <fieldset
      disabled={builtinCommandPending}
      aria-busy={builtinCommandPending}
      className={compact ? undefined : "chat-input-shell"}
      style={{
        flexShrink: 0,
        minWidth: 0,
        margin: 0,
        border: 0,
        background: "transparent",
        padding: compact ? 0 : "0 var(--chat-column-padding, 16px) 8px",
        opacity: builtinCommandPending ? 0.5 : 1,
        transition: "opacity var(--dur-base) var(--ease-native)",
      }}
    >
      {/* Hidden file input */}
      {!compact && <input
        ref={fileInputRef}
        type="file"
        accept={!onAttachFiles ? "image/*" : undefined}
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (onAttachFiles) onAttachFiles(files);
          else processImageFiles(files);
          e.target.value = "";
        }}
      />}
      <div style={{ maxWidth: "var(--chat-content-max-width, 820px)", margin: "0 auto" }}>
        {workspaceUnavailable
          ? <WorkspaceUnavailableBanner workspace={workspaceUnavailable} onRecheck={onRecheckWorkspace} />
          : modelError
            ? <ModelErrorBanner error={modelError} />
            : onConnectModel && <ConnectModelBanner onConnect={onConnectModel} />}
        <ModelScopeWarningBanner
          warnings={modelScopeWarnings}
          onDismiss={onDismissModelScopeWarnings}
          dismissLabel={t("chat.modelScopeDismiss")}
          onOpenModelsConfig={onOpenModelsConfig}
        />
        {showImageUnsupportedWarning && (() => {
          const entry = modelList?.find((m) => m.provider === model?.provider && m.id === model?.modelId);
          return (
            <ModelNoticeBanner
              tone="warning"
              title={t("chat.imageNotSupportedTitle")}
              body={t("chat.imageNotSupportedBody", { model: entry?.name || model?.modelId || "" })}
              onClose={() => setImageWarningDismissed(true)}
            />
          );
        })()}
        {/* Queued steering / follow-up messages (delivered by pi on upcoming turns) */}
        {((queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0)) > 0 && (
          <div style={{
            marginBottom: 8,
            border: "var(--hairline) solid var(--border)",
            borderRadius: "var(--radius-sm)",
            background: "var(--bg-panel)",
            padding: "5px 0",
          }}>
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "2px 8px 4px 10px",
            }}>
              <span style={{
                fontSize: "var(--fs-micro)",
                fontFamily: "var(--font-mono)",
                color: "var(--text-dim)",
                textTransform: "uppercase",
                letterSpacing: 0.4,
              }}>
                {t("chat.queued", { count: (queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0) })}
              </span>
              {onRecallQueue && (
                <button
                  onClick={onRecallQueue}
                  className="composer-queue-recall"
                   title={t("chat.recallTitle")}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "4px 12px",
                    fontSize: "var(--fs-caption)",
                    color: "var(--text)",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="9 14 4 9 9 4" />
                    <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                  </svg>
                   {t("chat.recall")}
                </button>
              )}
            </div>
            {queuedMessages?.steering.map((text, i) => (
              <QueuedMessageRow key={`steer-${i}`} kind="steer" label={t("chat.steer")} text={text} />
            ))}
            {queuedMessages?.followUp.map((text, i) => (
              <QueuedMessageRow key={`followup-${i}`} kind="follow-up" label={t("chat.followUp")} text={text} />
            ))}
          </div>
        )}
        {/* Retry banner */}
        {retryInfo && (
          <div style={{
            marginBottom: 8, padding: "5px 10px",
            background: "rgba(234,179,8,0.08)", border: "var(--hairline) solid rgba(234,179,8,0.25)",
            borderRadius: "var(--radius-sm)", fontSize: "var(--fs-caption)", color: "rgba(180,130,0,0.9)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
             {t("chat.retrying", { attempt: retryInfo.attempt, max: retryInfo.maxAttempts })}{retryInfo.errorMessage && <span style={{ opacity: 0.7, marginLeft: 4 }}>— {retryInfo.errorMessage}</span>}
             {onAbortRetry && (
               <button
                 type="button"
                 onClick={onAbortRetry}
                 style={{ marginLeft: "auto", flexShrink: 0, background: "none", border: "none", color: "inherit", cursor: "pointer", fontSize: "var(--fs-micro)", padding: 0, textDecoration: "underline", textUnderlineOffset: 2 }}
               >
                 {t("chat.cancelRetry")}
               </button>
             )}
          </div>
        )}
        {branchSummaryPending && (
          <div role="status" style={{
            marginBottom: 8, padding: "5px 10px",
            background: "var(--bg-hover)", border: "var(--hairline) solid var(--border)",
            borderRadius: "var(--radius-sm)", fontSize: "var(--fs-caption)", color: "var(--text-muted)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <line x1="6" y1="3" x2="6" y2="15" />
              <circle cx="18" cy="6" r="3" />
              <circle cx="6" cy="18" r="3" />
              <path d="M18 9a9 9 0 0 1-9 9" />
            </svg>
            {t("chat.branchSummarizing")}
            {onAbortBranchSummary && (
              <button
                type="button"
                onClick={onAbortBranchSummary}
                style={{ marginLeft: "auto", flexShrink: 0, background: "none", border: "none", color: "inherit", cursor: "pointer", fontSize: "var(--fs-micro)", padding: 0, textDecoration: "underline", textUnderlineOffset: 2 }}
              >
                {t("chat.branchSummaryStop")}
              </button>
            )}
          </div>
        )}
        {compactResultText && (
          <div style={{
            marginBottom: 8, padding: "5px 10px",
            background: "rgba(16,185,129,0.08)", border: "var(--hairline) solid rgba(16,185,129,0.24)",
            borderRadius: "var(--radius-sm)", fontSize: "var(--fs-caption)", color: "rgba(5,150,105,0.95)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <polyline points="20 6 9 17 4 12" />
            </svg>
            {compactResultText}
          </div>
        )}
        {compactNotice && (
          <div role="status" style={{
            marginBottom: 8, padding: "5px 10px",
            background: "var(--bg-panel)", border: "var(--hairline) solid var(--border)",
            borderRadius: "var(--radius-sm)", fontSize: "var(--fs-caption)", color: "var(--text-muted)",
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
            {compactNotice}
          </div>
        )}
        {compactError && (
          <div
            role="alert"
            style={{
              marginBottom: 8,
              padding: "7px 10px",
              background: "color-mix(in srgb, var(--danger) 7%, transparent)",
              border: "var(--hairline) solid color-mix(in srgb, var(--danger) 30%, transparent)",
              borderRadius: "var(--radius-sm)",
              color: "var(--danger)",
              fontFamily: "var(--font-mono)",
              fontSize: "var(--fs-caption)",
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {compactError}
          </div>
        )}
        {/* Image previews */}
        {attachedImages.length > 0 && (
          <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
            {attachedImages.map((img, i) => (
              <div key={i} style={{ position: "relative", flexShrink: 0 }}>
                <ImagePreview key={img.previewUrl} src={img.previewUrl}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.previewUrl}
                    alt=""
                    style={{ width: 56, height: 56, objectFit: "cover", borderRadius: "var(--radius-sm)", border: "var(--hairline) solid var(--border)", display: "block" }}
                  />
                </ImagePreview>
                <button
                  type="button"
                  onClick={() => removeImage(i)}
                  style={{
                    position: "absolute", top: -4, right: -4,
                    width: 16, height: 16, borderRadius: "50%",
                    background: "var(--bg-panel)", border: "var(--hairline) solid var(--border)",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    cursor: "pointer", padding: 0, color: "var(--text-muted)",
                  }}
                >
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <line x1="1" y1="1" x2="7" y2="7" /><line x1="7" y1="1" x2="1" y2="7" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        )}

        {(attachedFiles.length > 0 || readingHere.length > 0) && (
          <div className="composer-file-chips" style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
            {attachedFiles.map((file) => {
              const document = chatDocumentInfo(file.name, file.text);
              return (
              <span key={file.id} className="composer-file-chip" title={document ? file.name : `${file.name} · ${formatAttachmentSize(file.size)}`}>
                {document && <AttachmentIcon table={document.kind === "xlsx"} />}
                <button type="button" className="composer-file-chip-name composer-file-action"
                  onClick={() => setPreviewFileId(previewFileId === file.id ? null : file.id)}
                  aria-expanded={previewFileId === file.id}>
                  {file.name}
                </button>
                {document
                  ? <DocumentMeta info={document} className="composer-file-chip-size" />
                  : <span className="composer-file-chip-size">{formatAttachmentSize(file.size)}</span>}
                {/* The text of a document may be only its beginning. */}
                {!document && (
                  <button type="button" className="composer-file-action" onClick={() => restoreAttachmentAsText(file)}>
                    {t("chat.attachmentAsText")}
                  </button>
                )}
                <button
                  type="button"
                  className="composer-file-chip-remove"
                  onClick={() => removeAttachedFile(file.id)}
                  aria-label={t("chat.removeAttachment", { name: file.name })}
                >
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                    <line x1="1" y1="1" x2="7" y2="7" /><line x1="7" y1="1" x2="1" y2="7" />
                  </svg>
                </button>
              </span>
              );
            })}
            {readingHere.map((item) => (
              <span key={item.id} className="composer-file-chip" title={item.name}>
                <span className="composer-file-chip-spinner" aria-hidden="true" />
                <span className="composer-file-chip-name">{item.name}</span>
                <span className="composer-file-chip-size" role="status">{t("chat.readingDocument")}</span>
                <button
                  type="button"
                  className="composer-file-chip-remove"
                  onClick={() => cancelReading((other) => other === item)}
                  aria-label={t("chat.cancelReading", { name: item.name })}
                >
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                    <line x1="1" y1="1" x2="7" y2="7" /><line x1="7" y1="1" x2="1" y2="7" />
                  </svg>
                </button>
              </span>
            ))}
          </div>
        )}

        {attachedFiles.filter((file) => file.id === previewFileId).map((file) => (
          <pre key={file.id} className="message-attached-file-body composer-file-preview" aria-label={file.name}>{file.text}</pre>
        ))}
        {pasteNotice?.draftKey === draftKey && pasteNotice && (
          <div className="composer-paste-notice" role="status">
            {pasteNotice.message}
            <button type="button" className="composer-file-action" onClick={() => setPasteNotice(null)} aria-label={t("i18n.close")}>
              ×
            </button>
          </div>
        )}

        {/* Main input */}
        <div style={{ position: "relative", minWidth: 0 }}>
          {historyMenuOpen && !extensionUiOpen && inputHistory.length > 0 && (
            <div
              ref={historyMenuRef}
              className="native-popover app-menu app-suggestion-menu"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: "calc(100% + 8px)",
                zIndex: "var(--z-dropdown)",
                background: "var(--bg)",
                border: "var(--hairline) solid var(--border)",
                borderRadius: "var(--radius-md)",
                boxShadow: "var(--shadow-popover)",
                overflow: "hidden",
                maxHeight: "min(44vh, 360px)",
              }}
            >
              <div
                title={t("chat.inputHistory")}
                style={{
                  height: 30,
                  padding: "0 10px",
                  borderBottom: "var(--hairline) solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  color: "var(--text-dim)",
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 12a9 9 0 1 0 3-6.7" />
                  <path d="M3 4v5h5" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </div>
              <div style={{ maxHeight: "calc(min(44vh, 360px) - 31px)", overflowY: "auto", padding: 4 }}>
                {inputHistory.map((item, index) => {
                  const active = index === historyActiveIndex;
                  return (
                    <button
                      key={`${index}:${item.text}:${item.images.length}`}
                      ref={(node) => {
                        historyItemRefs.current[index] = node;
                      }}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyHistoryInput(item);
                      }}
                      onMouseEnter={() => setHistoryActiveIndex(index)}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 8,
                        padding: "7px 8px",
                        border: "none",
                        borderRadius: "var(--radius-sm)",
                        background: active ? "var(--bg-selected)" : "none",
                        color: "var(--text)",
                        cursor: "pointer",
                        textAlign: "left",
                        fontSize: "var(--fs-body)",
                        lineHeight: 1.45,
                      }}
                    >
                      <span style={{ flexShrink: 0, fontFamily: "var(--font-mono)", fontSize: "var(--fs-micro)", color: "var(--text-dim)", paddingTop: 1 }}>
                        {index + 1}
                      </span>
                      <span style={{ minWidth: 0, display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden", overflowWrap: "anywhere" }}>
                        {item.text || t("chat.historyImageOnly", { count: item.images.length })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {slashMenuOpen && slashQuery !== null && !extensionUiOpen && (
            <div
              className="native-popover app-menu app-suggestion-menu"
              ref={slashMenuRef}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: "calc(100% + 8px)",
                zIndex: "var(--z-dropdown)",
                background: "var(--bg)",
                border: "var(--hairline) solid var(--border)",
                borderRadius: "var(--radius-md)",
                boxShadow: "var(--shadow-popover)",
                overflow: "hidden",
                boxSizing: "border-box",
                display: "flex",
                flexDirection: "column",
                maxHeight: slashMenuMaxHeight === null
                  ? "min(72.8vh, 598px)"
                  : `min(72.8vh, 598px, ${slashMenuMaxHeight}px)`,
              }}
            >
              <div
                style={{
                  padding: "8px 10px",
                  borderBottom: "var(--hairline) solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: "var(--fs-micro)",
                  color: "var(--text-dim)",
                  flexShrink: 0,
                }}
              >
                 <span>{slashCommandsLoading ? t("chat.loadingCommands") : t("chat.slashCommands", { label: slashCommandCountLabel })}</span>
                 <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
              </div>
              <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 10 }}>
                {!slashCommandsLoading && filteredSlashCommands.length === 0 ? (
                  <div style={{ padding: "2px 2px 4px", fontSize: "var(--fs-caption)", color: "var(--text-dim)" }}>
                     {t("chat.noCommands")}
                  </div>
                ) : (
                  groupedSlashCommands.map((group) => (
                    <section key={group.source} style={{ marginBottom: 12 }}>
                      <div
                        style={{
                          position: "sticky",
                          top: -10,
                          zIndex: 1,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "4px 0 6px",
                          background: "var(--bg)",
                          color: "var(--text-dim)",
                          fontSize: "var(--fs-micro)",
                          fontWeight: "var(--fw-semibold)",
                          textTransform: "uppercase",
                        }}
                      >
                           <span>{t(SLASH_SOURCE_GROUP_LABEL_KEYS[group.source])}</span>
                        <span style={{ fontFamily: "var(--font-mono)", fontWeight: "var(--fw-medium)" }}>{group.items.length}</span>
                      </div>
                      <div
                        className="app-menu-items"
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                          gap: 8,
                        }}
                      >
                        {group.items.map(({ command, index }) => {
                          const active = index === slashActiveIndex;
                          const dormant = isDormantSkillCommand(command, skillDormancy);
                          return (
                            <button
                              key={`${command.source}:${command.name}`}
                              ref={(node) => {
                                slashItemRefs.current[index] = node;
                              }}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySlashCommand(command);
                              }}
                              onMouseEnter={() => setSlashActiveIndex(index)}
                              style={{
                                width: "100%",
                                minWidth: 0,
                                minHeight: 58,
                                display: "flex",
                                flexDirection: "column",
                                gap: 4,
                                justifyContent: "center",
                                padding: "9px 10px",
                                border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
                                borderRadius: "var(--radius-md)",
                                background: active ? "var(--bg-selected)" : "var(--bg-panel)",
                                color: "var(--text)",
                                cursor: "pointer",
                                textAlign: "left",
                                boxShadow: active ? "0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent)" : "none",
                              }}
                            >
                              <span style={{
                                fontSize: "var(--fs-body)",
                                fontFamily: "var(--font-mono)",
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                color: dormant ? "var(--text-dim)" : undefined,
                              }}>
                                /{command.name}
                                {dormant && (
                                  <span style={{
                                    marginLeft: 6,
                                    padding: "0 4px",
                                    border: "var(--hairline) solid var(--border)",
                                    borderRadius: "var(--radius-xs)",
                                    fontSize: "var(--fs-micro)",
                                    color: "var(--text-dim)",
                                    whiteSpace: "nowrap",
                                  }}>
                                    {t("chat.dormant")}
                                  </span>
                                )}
                              </span>
                               {command.description && (
                                <span style={{
                                  display: "-webkit-box",
                                  WebkitBoxOrient: "vertical",
                                  WebkitLineClamp: 2,
                                  overflow: "hidden",
                                  fontSize: "var(--fs-micro)",
                                  lineHeight: 1.35,
                                  color: "var(--text-dim)",
                                }}>
                                   {getSlashDescription(command, t)}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            </div>
          )}
          {hashMenuOpen && hashQuery !== null && !extensionUiOpen && (
            <SessionMentionMenu
              loaded={sessionIndex !== null}
              matches={hashMatches}
              activeIndex={hashActiveIndex}
              itemRefs={hashItemRefs}
              onPick={applyHashCompletion}
              onHover={setHashActiveIndex}
            />
          )}
          {atMenuOpen && atQuery !== null && !extensionUiOpen && (() => {
            const indexLoading = fileIndexLoading && (!fileIndex || fileIndex.cwd !== cwd);
             const matchCountLabel = atMatches.length === 1 ? t("chat.match") : t("chat.matches", { count: atMatches.length });
            // With a truncated index, local results are provisional — the
            // debounced server search over the full listing replaces them.
            const truncatedHint = fileIndex?.truncated && !serverResultInUse
               ? (atQuery.query ? t("chat.searchingAll") : t("chat.indexTruncated"))
              : "";
            return (
              <div
                ref={atMenuRef}
                className="native-popover app-menu app-suggestion-menu"
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: "calc(100% + 8px)",
                  zIndex: "var(--z-dropdown)",
                  background: "var(--bg)",
                  border: "var(--hairline) solid var(--border)",
                  borderRadius: "var(--radius-md)",
                  boxShadow: "var(--shadow-popover)",
                  overflow: "hidden",
                  boxSizing: "border-box",
                  display: "flex",
                  flexDirection: "column",
                  maxHeight: atMenuMaxHeight === null
                    ? "min(48vh, 400px)"
                    : `min(48vh, 400px, ${atMenuMaxHeight}px)`,
                }}
              >
                <div
                  style={{
                    padding: "8px 10px",
                    borderBottom: "var(--hairline) solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: "var(--fs-micro)",
                    color: "var(--text-dim)",
                    flexShrink: 0,
                  }}
                >
                  <span>
                    {indexLoading ? t("chat.loadingFiles") : t("chat.files", { label: matchCountLabel, hint: truncatedHint })}
                  </span>
                   <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
                </div>
                <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 4 }}>
                  {!indexLoading && atMatches.length === 0 ? (
                    <div style={{ padding: "6px 8px", fontSize: "var(--fs-caption)", color: "var(--text-dim)" }}>
                       {needsServerSearch && !serverResultInUse ? t("chat.searching") : t("chat.noMatchingFiles")}
                    </div>
                  ) : (
                    atMatches.map((entry, index) => {
                      const active = index === atActiveIndex;
                      const name = entry.path.split("/").pop() ?? entry.path;
                      const dirPrefix = entry.path.slice(0, entry.path.length - name.length);
                      return (
                        <button
                          key={`${entry.isDir ? "d" : "f"}:${entry.path}`}
                          ref={(node) => {
                            atItemRefs.current[index] = node;
                          }}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applyAtCompletion(entry);
                          }}
                          onMouseEnter={() => setAtActiveIndex(index)}
                          style={{
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            padding: "6px 8px",
                            border: "none",
                            borderRadius: "var(--radius-sm)",
                            background: active ? "var(--bg-selected)" : "none",
                            color: "var(--text)",
                            cursor: "pointer",
                            textAlign: "left",
                            fontSize: "var(--fs-body)",
                            fontFamily: "var(--font-mono)",
                          }}
                        >
                          <span style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>
                            {entry.isDir ? <FolderIcon size={14} /> : getFileIcon(name, 14)}
                          </span>
                          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {dirPrefix && <span style={{ color: "var(--text-dim)" }}>{dirPrefix}</span>}
                            {name}
                            {entry.isDir && <span style={{ color: "var(--text-dim)" }}>/</span>}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })()}
          <ComposerOutbox items={queuedMessages?.pending ?? []} onAction={onQueuedMessageAction} />
          <div
            ref={composerRef}
            className="chat-composer"
            // Tints the card's hairline (native-theme.css): a shell command, or a
            // run that will take this message as a steer / follow-up.
            data-state={compact ? undefined : bashMode ? "bash" : undefined}
          >
          <div
            className="chat-composer-editor"
            style={{
              minWidth: 0,
              display: "flex",
              flexDirection: compact ? "column" : "row",
              gap: 8,
              alignItems: compact ? "stretch" : "center",
              background: "var(--bg)",
              borderRadius: compact ? 0 : 14,
              padding: compact ? 0 : isMobile ? "6px 6px 6px 12px" : "10px 10px 10px 14px",
              boxShadow: compact ? "none" : "var(--shadow-composer)",
              transition: "border-color var(--dur-base) var(--ease-native), background var(--dur-base) var(--ease-native), box-shadow var(--dur-base) var(--ease-native)",
            } as React.CSSProperties}
          >
          {/* Attaching is a content action, so it lives in the card with the
              text it goes with; the row below holds only session context. */}
          {!compact && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title={t(!onAttachFiles ? "chat.attachImage" : "chat.attachFiles")}
              aria-label={t(!onAttachFiles ? "chat.attachImage" : "chat.attachFiles")}
              className="native-toolbar-button composer-attach-button"
              data-active={attachedImages.length > 0 || attachedFiles.length > 0 || undefined}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
          )}
          <textarea
            ref={textareaRef}
            className="chat-input-textarea"
            dir="auto"
            aria-label={compact ? t("chat.quoteQuestion") : undefined}
            value={value}
            onChange={(e) => {
              valueRef.current = e.target.value;
              setValue(e.target.value);
              setHistoryMenuOpen(false);
              updateAtQuery(e.target.value, e.target.selectionStart);
              updateHashQuery(e.target.value, e.target.selectionStart);
            }}
            onSelect={(e) => {
              const el = e.currentTarget;
              updateAtQuery(el.value, el.selectionStart);
              updateHashQuery(el.value, el.selectionStart);
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              isComposingRef.current = false;
              lastCompositionEndAtRef.current = Date.now();
              const el = e.currentTarget;
              updateAtQuery(el.value, el.selectionStart);
              updateHashQuery(el.value, el.selectionStart);
            }}
            onInput={handleInput}
            onPaste={handlePaste}
            placeholder={
              isStreaming && (onSteer || onFollowUp)
                ? t("chat.queuePlaceholder")
                : isStreaming ? t("chat.agentPlaceholder")
                : isNarrow
                ? (t("chat.messagePlaceholderShort") || "Message…")
                : t("chat.messagePlaceholder")
            }
            rows={1}
            style={{
              flex: compact ? "none" : 1,
              minWidth: 0,
              width: "100%",
              background: "none",
              border: "none",
              outline: "none",
              resize: "none",
              color: "var(--text)",
              fontSize: "var(--chat-content-font-size, 14px)",
              lineHeight: 1.6,
              fontFamily: "inherit",
              minHeight: compact ? 96 : 24,
              maxHeight: 200,
              overflow: "auto",
            }}
          />

          {/* The / @ # triggers, kept out of the placeholder: shown faintly
              beside Send only while the card is focused and empty. */}
          {!compact && !isNarrow && !isStreaming && value.length === 0 && (
            <span className="composer-trigger-hint" aria-hidden="true">
              {t(chatOnly ? "chat.composerHintChatOnly" : "chat.composerHint")}
            </span>
          )}

          {(value.length > 0 || attachedImages.length > 0 || attachedFiles.length > 0 || readingHere.length > 0) && (
            <button type="button" className="composer-clear-button"
              title={t("chat.clearDraft")} aria-label={t("chat.clearDraft")}
              onClick={() => {
                attachmentClearVersionRef.current += 1;
                clearInput();
                onClearDraft?.();
                textareaRef.current?.focus();
              }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
              </svg>
            </button>
          )}
          {isStreaming && onSideChat && (
            <button
              type="button"
              className="composer-clear-button composer-side-chat-button"
              onClick={sendToSideChat}
              disabled={!value.trim() || attachedImages.length > 0 || readingHere.length > 0}
              title={t("chat.sideChatHint")}
              aria-label={t("chat.sideChat")}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a8 8 0 0 1-8 8H5.5a2 2 0 0 1-1.4-3.4A8 8 0 1 1 21 12z" /><path d="M13 8.5v7M9.5 12h7" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className={compact ? "native-primary-button" : "native-primary-button composer-send-button"}
            data-action={showStop ? "stop" : isStreaming ? "queue" : "send"}
            onClick={showStop ? onAbort : isStreaming ? () => void sendQueued(onFollowUp ? "followup" : "steer") : handleSend}
            disabled={!showStop && (!canSend || (isStreaming && !onFollowUp && !onSteer))}
            title={t(showStop ? "chat.stopAgent" : readingHere.length > 0 ? "chat.waitForDocuments" : isStreaming ? "chat.queueMessage" : "chat.send")}
            aria-label={t(showStop ? "chat.stopAgent" : isStreaming ? "chat.queueMessage" : "chat.send")}
            style={{ flexShrink: 0, alignSelf: "flex-end", ...(compact ? { display: "flex", alignItems: "center", gap: 6 } : null) }}
          >
            {showStop ? (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="8" y1="13" x2="8" y2="3.5" /><polyline points="3.5 7.5 8 3 12.5 7.5" />
              </svg>
            )}
            {compact && t(showStop ? "chat.stop" : "chat.send")}
          </button>
          </div>
          {/* Session controls sit below the input card, not inside it. */}
          </div>

        {/* Bash mode status label */}
        {bashMode && (
          <div className="text-xs px-2 py-1" style={{ color: bashExcluded ? "var(--text-muted)" : "var(--success)", marginTop: 4 }}>
             {t("chat.shell")} · {bashExcluded ? t("chat.outputLocal") : t("chat.outputModel")}
          </div>
        )}

        {/* Bottom bar: left | center (context) | right */}
        {!compact && <div className="chat-composer-controls" style={{
          marginTop: 6,
          display: isNarrow ? "grid" : "flex",
          gridTemplateColumns: isNarrow ? "auto minmax(0, 1fr) auto" : undefined,
          alignItems: "center",
          gap: 6,
        }}>

          {/* LEFT: project context + model selector (idle) or steer/followup toggle (streaming) */}

          <div style={{ flex: isNarrow ? "1 1 auto" : "0 0 auto", minWidth: 0, display: "flex", alignItems: "center", gap: 2 }}>
            {projectLabel && (
              <ComposerProjectChip
                menuRef={projectDropdownRef}
                open={projectDropdownOpen}
                onOpenChange={setProjectDropdownOpen}
                // On a phone the owner prefix ate the whole chip ("you…"); the folder name is what identifies it.
                label={isNarrow ? projectLabel.split("/").pop() || projectLabel : projectLabel}
                projectPath={projectPath}
                maxWidth={isNarrow ? 112 : isCompact ? 120 : 170}
                projectOptions={projectOptions}
                onProjectChange={onProjectChange}
                onSelectProject={onSelectProject}
              />
            )}
            {/* Model selector — visible always, busy while a switch is pending; a switch during a run applies from its next request (C2) */}
            {(modelOptions.length > 0 || (model && !onConnectModel) || modelError) && onModelChange && (
              <ModelSelector
                options={modelOptions}
                value={model}
                onChange={onModelChange}
                busy={modelSwitching}
                isAutoSelection={isAutoModelSelection}
                defaultValue={defaultModel}
                onSetDefault={onSetDefaultModel}
              />
            )}
            {/* A virtual model routes each request; show where the latest response went, like pi's footer. */}
            {routedModel && routedModelName && (
              <span
                className="routed-model-hint"
                title={t("chat.routedModelHint", { model: `${routedModel.provider}/${routedModel.id}${routedModel.thinkingLevel ? ` • ${routedModel.thinkingLevel}` : ""}` })}
              >
                → {routedModelName}{routedModel.thinkingLevel && !isNarrow ? ` • ${routedModel.thinkingLevel}` : ""}
              </span>
            )}
            <ContextUsageRing contextUsage={contextUsage} sessionStats={sessionStats} onOpenStats={onSessionStatsPanelOpen} />
          </div>

          {/* spacer */}
          {!isNarrow && <div style={{ flex: 1 }} />}

          {/* RIGHT: thinking + tools preset + compact + sound (idle) | Stop + sound (streaming) */}
          <div ref={controlsMenuRef} style={{
            flex: "0 0 auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            position: "relative",
            marginLeft: isNarrow ? 0 : "auto",
          }}>
            {isNarrow && (
              <button
                type="button"
                 title={controlsMenuOpen ? undefined : t("chat.moreControls")}
                 aria-label={t("chat.moreControls")}
                aria-expanded={controlsMenuOpen}
                aria-hidden={controlsMenuOpen || undefined}
                tabIndex={controlsMenuOpen ? -1 : undefined}
                className="native-toolbar-button"
                onClick={() => {
                  setControlsMenuOpen(true);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "var(--control-h-lg)",
                  height: "var(--control-h-lg)",
                  padding: 0,
                  borderRadius: "var(--radius-md)",
                  cursor: controlsMenuOpen ? "default" : "pointer",
                  visibility: controlsMenuOpen ? "hidden" : "visible",
                  pointerEvents: controlsMenuOpen ? "none" : "auto",
                }}
              >
                {/* An icon like its neighbours; the label stays in title/aria-label. */}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
                  <circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" />
                </svg>
              </button>
            )}
            <div style={{
              display: isNarrow ? (controlsMenuOpen ? "flex" : "none") : "flex",
              alignItems: "center",
              gap: isNarrow ? 1 : 2,
              ...(isNarrow ? {
                position: "absolute",
                right: 0,
                bottom: 0,
                zIndex: 60,
                padding: 1,
                width: "max-content",
                maxWidth: "calc(100vw - 32px)",
                flexWrap: "nowrap",
                justifyContent: "flex-end",
                border: "var(--hairline) solid color-mix(in srgb, var(--border) 72%, transparent)",
                borderRadius: "var(--radius-lg)",
                background: "color-mix(in srgb, var(--bg-panel) 92%, var(--bg))",
                boxShadow: "var(--shadow-popover)",
                backdropFilter: "blur(10px)",
              } : null),
            }}>
            {/* Keep reasoning and Config as separate, consistent option menus. */}
            {(onThinkingLevelChange || chatOnly) && (
              <div ref={thinkingDropdownRef} style={{ position: chatOnly && isNarrow ? "static" : "relative" }}>
                <button
                  className="native-toolbar-button"
                  onClick={() => setThinkingDropdownOpen((v) => !v)}
                  title={runSettingsTitle}
                  aria-label={t("chat.changeReasoningLabel")}
                  aria-haspopup="listbox"
                  aria-expanded={thinkingDropdownOpen}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                    padding: (isCompact && !controlsMenuOpen) ? "0 6px" : "8px 12px",
                    width: (isCompact && !controlsMenuOpen) ? 32 : undefined,
                    height: "var(--control-h-lg)",
                    background: thinkingDropdownOpen ? "var(--bg-hover)" : "none",
                    border: "none",
                    borderRadius: "var(--radius-md)",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    fontSize: "var(--fs-caption)",
                    transition: "background var(--dur-fast) var(--ease-native), color var(--dur-fast) var(--ease-native)",
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="4" y1="7" x2="14" y2="7" /><line x1="18" y1="7" x2="20" y2="7" /><circle cx="16" cy="7" r="2" />
                    <line x1="4" y1="17" x2="6" y2="17" /><line x1="10" y1="17" x2="20" y2="17" /><circle cx="8" cy="17" r="2" />
                  </svg>
                  {(!isCompact || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{runSettingsLabel}</span>}
                </button>
                {thinkingDropdownOpen && (() => {
                  const vh = typeof window !== "undefined" ? window.visualViewport?.height ?? window.innerHeight : 800;
                  const maxH = Math.max(120, vh * 0.6);
                  return (
                  <div className="native-popover app-menu composer-run-menu" role="listbox" style={{
                    position: "absolute",
                    bottom: "calc(100% + 6px)",
                    // A chat's menu is wide: on a phone it lines up with the whole strip of controls.
                    ...(chatOnly && isNarrow ? { right: 0 } : isMobile ? { left: 0 } : { right: 0 }),
                    zIndex: 100,
                    overflow: "hidden", minWidth: 240,
                    maxHeight: maxH, display: "flex", flexDirection: "column",
                  }}>
                    <div className="app-menu-list">
                    {onThinkingLevelChange && (
                      <>
                      <div className="composer-menu-heading">{t("chat.reasoningHeading")}</div>
                      {THINKING_LEVELS.filter((lvl) => {
                        if (!availableThinkingLevels) return true;
                        if (lvl === "auto") return true;
                        return availableThinkingLevels.includes(lvl);
                      }).map((lvl) => {
                        const isActive = lvl === "auto"
                          ? isAutoThinkingSelection
                          : !isAutoThinkingSelection && resolvedThinkingLevel === lvl;
                        const desc = t(THINKING_LEVEL_DESC_KEYS[lvl]);
                        const mappedVal = (lvl !== "auto" && thinkingLevelMap) ? thinkingLevelMap[lvl] : undefined;
                        const displayLabel = (mappedVal != null && mappedVal !== lvl) ? mappedVal : t(`chat.thinkingName.${lvl}`);
                        const showOriginal = mappedVal != null && mappedVal !== lvl;
                        return (
                          <SelectorRow
                            key={lvl}
                            active={isActive}
                            onSelect={() => {
                              setThinkingDropdownOpen(false);
                              if (lvl === "auto") {
                                if (!isAutoThinkingSelection) onThinkingLevelChange("auto");
                                return;
                              }
                              if (!isActive || isAutoThinkingSelection) onThinkingLevelChange(lvl);
                            }}
                            gutter={Boolean(onSetDefaultThinkingLevel)}
                            star={onSetDefaultThinkingLevel && lvl !== "auto"
                              ? {
                                  isDefault: savedDefaultThinkingLevel === lvl,
                                  saveLabel: t("chat.saveDefaultThinking"),
                                  defaultLabel: t("chat.defaultThinking"),
                                  onSave: () => {
                                    onSetDefaultThinkingLevel(lvl);
                                  },
                                }
                              : undefined}
                          >
                            <span style={{ flex: 1 }}>
                              {displayLabel}
                              {showOriginal && <span style={{ fontSize: "var(--fs-micro)", color: "var(--text-dim)", fontFamily: "var(--font-mono)", marginLeft: 5 }}>({t(`chat.thinkingName.${lvl}`)})</span>}
                            </span>
                            <span style={{ fontSize: "var(--fs-micro)", color: "var(--text-dim)", marginLeft: 8 }}>{desc}</span>
                          </SelectorRow>
                        );
                      })}
                      </>
                    )}

                    {chatOnly && (
                      <>
                        <div className="composer-menu-heading" data-separated={onThinkingLevelChange ? true : undefined}>
                          {t("chat.toolsHeading")}
                        </div>
                        <ChatAccessRows
                          access={chatAccess}
                          folders={chatFolders}
                          onAddFolder={onAddChatFolder && (() => {
                            setThinkingDropdownOpen(false);
                            onAddChatFolder();
                          })}
                          onToggleUnlocked={(next) => {
                            setThinkingDropdownOpen(false);
                            onToggleChatUnlocked?.(next);
                          }}
                        />
                      </>
                    )}
                    </div>
                  </div>
                  );
                })()}
              </div>
            )}

            {/* Manual compaction lives in the session menu below; an active one
                (manual or auto, mid-run included) stays in the row so it is
                visible and can be stopped. */}
            {onCompact && isCompacting && (
              <div style={{ position: "relative" }}>
                <button
                  className="native-toolbar-button"
                  onClick={onAbortCompaction}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                    padding: (isCompact && !controlsMenuOpen) ? "0 6px" : "8px 12px",
                    width: (isCompact && !controlsMenuOpen) ? 32 : undefined,
                    height: "var(--control-h-lg)",
                    background: "color-mix(in srgb, var(--danger) 8%, transparent)",
                    border: "none",
                    borderRadius: "var(--radius-md)",
                    color: "var(--danger)",
                    cursor: "pointer",
                    fontSize: "var(--fs-caption)", opacity: 1,
                    transition: "background var(--dur-fast) var(--ease-native), color var(--dur-fast) var(--ease-native)",
                  }}
                   title={t("chat.stopCompaction")}
                   aria-label={t("chat.stopCompaction")}
                >
                  <svg width="12" height="12" viewBox="0 0 10 10" fill="none"><rect x="2" y="2" width="6" height="6" rx="1" fill="currentColor" /></svg>{(!isCompact || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{summarizationRetry ? t("chat.compactingRetry", { attempt: summarizationRetry.attempt, max: summarizationRetry.maxAttempts }) : t("chat.compacting")}</span>}
                </button>
              </div>
            )}

            {onToolPresetChange && (
              <div ref={toolDropdownRef} style={{ position: "relative" }}>
                <button
                  className="native-toolbar-button"
                  onClick={() => !isStreaming && setToolDropdownOpen((v) => !v)}
                  disabled={isStreaming}
                  title={t("chat.changeToolPreset") + `: ${toolPresetLabel}`}
                  aria-label={t("chat.changeToolPreset")}
                  aria-haspopup="listbox"
                  aria-expanded={toolDropdownOpen}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
                    padding: (isCompact && !controlsMenuOpen) ? "0 6px" : "8px 12px",
                    width: (isCompact && !controlsMenuOpen) ? 32 : undefined,
                    height: "var(--control-h-lg)",
                    background: toolDropdownOpen ? "var(--bg-hover)" : "none",
                    border: "none",
                    borderRadius: "var(--radius-md)",
                    color: "var(--text-muted)",
                    cursor: isStreaming ? "not-allowed" : "pointer",
                    fontSize: "var(--fs-caption)",
                    opacity: isStreaming ? 0.5 : 1,
                    transition: "background var(--dur-fast) var(--ease-native), color var(--dur-fast) var(--ease-native)",
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                  </svg>
                  {(!isCompact || controlsMenuOpen) && <span style={{ whiteSpace: "nowrap" }}>{toolPresetLabel}</span>}
                </button>
                {toolDropdownOpen && (() => {
                  const vh = typeof window !== "undefined" ? window.visualViewport?.height ?? window.innerHeight : 800;
                  const maxH = Math.max(120, vh * 0.6);
                  const vw = window.innerWidth;
                  const width = Math.min(304, vw - 32);
                  const anchorRight = toolDropdownRef.current?.getBoundingClientRect().right ?? vw - 16;
                  const left = Math.max(16, Math.min(anchorRight - width, vw - width - 16));
                  return (
                  <div className="native-popover app-menu composer-tool-menu" role="listbox" aria-label={t("chat.changeToolPreset")} style={{
                    position: "absolute", bottom: "calc(100% + 6px)", right: anchorRight - left - width,
                    zIndex: 100, background: "var(--bg)", border: "var(--hairline) solid var(--border)",
                    borderRadius: "var(--radius-md)", boxShadow: "var(--shadow-popover)",
                    overflow: "hidden", minWidth: 120,
                    maxHeight: maxH, display: "flex", flexDirection: "column",
                  }}>
                    <div className="app-menu-list">
                    {TOOL_PRESETS.map((lvl) => {
                      const preset = TOOL_PRESET_MAP[lvl];
                      const isActive = (toolPreset ?? "configured") === preset;
                      let desc: string;
                      if (lvl === "configured") desc = t("chat.configuredTools");
                      else if (lvl === "chat-only") desc = t("chat.chatOnly");
                      else if (lvl === "read-only") desc = t("chat.readOnlyTools", { count: 4 });
                      else if (lvl === "default") desc = t("chat.builtInTools", { count: 4 });
                      else desc = t("chat.allBuiltInTools");
                      return (
                        <SelectorRow
                          key={lvl}
                          active={isActive}
                          onSelect={() => { setToolDropdownOpen(false); if (!isActive) onToolPresetChange(preset); }}
                        >
                          <span className="app-menu-copy">
                            <span>{t(`chat.toolPresetName.${lvl}`)}</span>
                            <small>{desc}</small>
                          </span>
                        </SelectorRow>
                      );
                    })}
                    </div>
                  </div>
                  );
                })()}
              </div>
            )}

            {onCompact && !isStreaming && !isCompacting && (
              <SessionActionsMenu
                menuRef={automationDropdownRef}
                open={automationDropdownOpen}
                onOpenChange={setAutomationDropdownOpen}
                onCompact={onCompact}
              />
            )}

            {isNarrow && controlsMenuOpen && (
              <button
                type="button"
                 title={t("chat.collapseControls")}
                 aria-label={t("chat.collapseControls")}
                aria-expanded={true}
                onClick={() => {
                  setThinkingDropdownOpen(false);
                  setControlsMenuOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 36,
                  height: "var(--control-h-lg)",
                  padding: 0,
                  marginLeft: 0,
                  borderRadius: "0 var(--radius-md) var(--radius-md) 0",
                  cursor: "pointer",
                }}
                className="composer-controls-close"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
            </div>
          </div>

        </div>}
        </div>
      </div>
    </fieldset>
  );
});
