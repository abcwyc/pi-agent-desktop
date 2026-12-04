"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import { phaseLabel, type Translate } from "@/lib/chat-phase-label";
import type { AgentPhase, QueuedMessages } from "@/hooks/useAgentSession";
import type { ContextUsage, SessionStatsInfo } from "@/lib/pi-types";
import type { RoutedModelInfo } from "@/lib/types";

export interface SessionStatusModel {
  provider: string;
  modelId: string;
}

export interface SessionStatusInput {
  agentPhase: AgentPhase;
  isCompacting?: boolean;
  sessionBusy?: boolean;
  elapsedMs?: number;
  model?: SessionStatusModel | null;
  thinkingLevel?: string | null;
  routedModel?: RoutedModelInfo | null;
  contextUsage?: ContextUsage | null;
  sessionStats?: SessionStatsInfo | null;
  branch?: string | null;
  isWorktree?: boolean;
  queuedMessages?: QueuedMessages | null;
}

export type SessionStatusTone = "muted" | "accent" | "success" | "warning" | "danger";

export interface SessionStatusCell {
  key: "phase" | "model" | "context" | "tokens" | "cost" | "branch" | "queue";
  text: string;
  title: string;
  tone: SessionStatusTone;
  dot: boolean;
  busy: boolean;
}

const EXTRA_CELL_KEYS = new Set<SessionStatusCell["key"]>(["model", "tokens", "cost", "branch", "queue"]);

/** Token counts stay compact: 999, 12.4k, 1.5M. */
export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`.replace(/\.0M$/, "M");
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`.replace(/\.0k$/, "k");
  return String(Math.round(value));
}

/** A cost cell exists only for money actually spent. */
export function formatCost(cost: number): string | null {
  if (!Number.isFinite(cost) || cost <= 0) return null;
  if (cost < 0.01) return "<$0.01";
  return `$${cost.toFixed(cost < 1 ? 3 : 2)}`;
}

/** A run's elapsed time: 12s, 1m 05s, 1h 00m. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function queuedCount(queued: QueuedMessages | null | undefined): number {
  return (queued?.steering.length ?? 0) + (queued?.followUp.length ?? 0) + (queued?.pending?.length ?? 0);
}

function phaseCell(input: SessionStatusInput, t: Translate): SessionStatusCell {
  const queued = queuedCount(input.queuedMessages);
  if (input.isCompacting) {
    return {
      key: "phase",
      text: phaseLabel(input.agentPhase, t, true, queued) ?? t("status.working"),
      title: t("chat.compacting"),
      tone: "warning",
      dot: true,
      busy: true,
    };
  }
  if (input.sessionBusy) {
    const label = phaseLabel(input.agentPhase, t, false, queued) ?? t("status.working");
    const elapsed = input.elapsedMs ?? 0;
    return {
      key: "phase",
      text: elapsed >= 1000 ? `${label} · ${formatElapsed(elapsed)}` : label,
      title: label,
      tone: "warning",
      dot: true,
      busy: true,
    };
  }
  return {
    key: "phase",
    text: t("status.ready"),
    title: t("status.ready"),
    tone: "success",
    dot: true,
    busy: false,
  };
}

function modelCell(input: SessionStatusInput): SessionStatusCell | null {
  const model = input.model;
  if (!model) return null;
  const thinking = input.thinkingLevel && input.thinkingLevel !== "off" ? input.thinkingLevel : null;
  const base = `${model.provider}/${model.modelId}${thinking ? ` · ${thinking}` : ""}`;
  const routed = input.routedModel;
  const routedText = routed && (routed.provider !== model.provider || routed.id !== model.modelId)
    ? `${routed.provider}/${routed.id}${routed.thinkingLevel ? ` · ${routed.thinkingLevel}` : ""}`
    : null;
  const text = routedText ? `${base} → ${routedText}` : base;
  return { key: "model", text, title: text, tone: "accent", dot: false, busy: false };
}

function contextCell(input: SessionStatusInput): SessionStatusCell | null {
  const usage = input.contextUsage;
  if (!usage || (usage.percent === null && usage.tokens === null)) return null;
  const percent = usage.percent;
  const window = usage.contextWindow;
  const used = usage.tokens === null ? "—" : formatCompactNumber(usage.tokens);
  const windowText = window > 0 ? formatCompactNumber(window) : "";
  const text = percent !== null
    ? `${percent.toFixed(1)}% ctx${windowText ? ` · ${used}/${windowText}` : ""}`
    : `${used}${windowText ? `/${windowText}` : ""} ctx`;
  const title = `Context ${used}${windowText ? ` / ${windowText}` : ""}${percent !== null ? ` · ${percent.toFixed(1)}%` : ""}`;
  return {
    key: "context",
    text,
    title,
    tone: percent !== null && percent >= 90 ? "danger" : percent !== null && percent >= 75 ? "warning" : "muted",
    dot: false,
    busy: false,
  };
}

function tokensCell(input: SessionStatusInput, t: Translate): SessionStatusCell | null {
  const tokens = input.sessionStats?.tokens;
  if (!tokens) return null;
  const total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite || tokens.total;
  if (total <= 0) return null;
  return {
    key: "tokens",
    text: `↑${formatCompactNumber(tokens.input)} ↓${formatCompactNumber(tokens.output)}`,
    title: t("status.tokensTitle", {
      input: tokens.input.toLocaleString(),
      output: tokens.output.toLocaleString(),
      cacheRead: tokens.cacheRead.toLocaleString(),
      cacheWrite: tokens.cacheWrite.toLocaleString(),
      total: tokens.total.toLocaleString(),
    }),
    tone: "muted",
    dot: false,
    busy: false,
  };
}

function costCell(input: SessionStatusInput, t: Translate): SessionStatusCell | null {
  const cost = input.sessionStats?.cost ?? 0;
  const text = formatCost(cost);
  if (!text) return null;
  return {
    key: "cost",
    text,
    title: t("status.costTitle", { cost: cost.toFixed(4) }),
    tone: "muted",
    dot: false,
    busy: false,
  };
}

function branchCell(input: SessionStatusInput, t: Translate): SessionStatusCell | null {
  const branch = input.branch?.trim();
  if (!branch) return null;
  return {
    key: "branch",
    text: `⎇ ${branch}${input.isWorktree ? ` (${t("status.worktree")})` : ""}`,
    title: input.isWorktree
      ? t("status.worktreeTitle", { branch })
      : t("status.branchTitle", { branch }),
    tone: input.isWorktree ? "accent" : "muted",
    dot: false,
    busy: false,
  };
}

function queueCell(input: SessionStatusInput, t: Translate): SessionStatusCell | null {
  const steering = input.queuedMessages?.steering.length ?? 0;
  const followUp = input.queuedMessages?.followUp.length ?? 0;
  const pending = input.queuedMessages?.pending?.length ?? 0;
  const count = steering + followUp + pending;
  if (count === 0) return null;
  return {
    key: "queue",
    text: t("status.queued", { count }),
    title: t("status.queueTitle", { steering, followUp, pending }),
    tone: "accent",
    dot: false,
    busy: false,
  };
}

/**
 * The cells of the status bar under the composer, in reading order. A segment
 * disappears when its data has no value, so a new run never shows a row of
 * dashes; the caller renders nothing when the list is empty.
 */
export function buildSessionStatusCells(input: SessionStatusInput, t: Translate): SessionStatusCell[] {
  return [
    phaseCell(input, t),
    modelCell(input),
    contextCell(input),
    tokensCell(input, t),
    costCell(input, t),
    branchCell(input, t),
    queueCell(input, t),
  ].filter((cell): cell is SessionStatusCell => cell !== null);
}

function isExtraCell(key: SessionStatusCell["key"]): boolean {
  return EXTRA_CELL_KEYS.has(key);
}

function CellBody({ cell }: { cell: SessionStatusCell }) {
  return (
    <>
      {cell.dot && (
        <span className={`session-status-dot${cell.busy ? " is-busy" : ""}`} aria-hidden="true" />
      )}
      <span className={`session-status-text session-status-tone-${cell.tone}`}>{cell.text}</span>
    </>
  );
}

/**
 * One row under the composer: phase, model, context, tokens, cost, branch,
 * queued work, then whatever extensions set through `ctx.ui.setStatus`.
 *
 * Every segment opens the session-stats panel. A narrow screen keeps the phase
 * and the context share and folds the rest into the "more" button, which opens
 * the same panel. The run timer lives here so a tick never re-renders the chat.
 */
export function SessionStatusBar({
  hasSession,
  onOpenStats,
  extensionStatus,
  ...input
}: SessionStatusInput & {
  /** A live session is open; a fresh composer has nothing to report yet. */
  hasSession: boolean;
  onOpenStats?: () => void;
  extensionStatus?: ReactNode;
}) {
  const { t } = useI18n();
  const startedAtRef = useRef<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const busy = Boolean(input.sessionBusy);

  useEffect(() => {
    if (!busy || !hasSession) {
      startedAtRef.current = null;
      setElapsedMs(0);
      return;
    }
    if (startedAtRef.current === null) startedAtRef.current = Date.now();
    const startedAt = startedAtRef.current;
    const tick = () => setElapsedMs(Date.now() - startedAt);
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [busy, hasSession]);

  if (!hasSession && !extensionStatus) return null;

  const cells = hasSession ? buildSessionStatusCells({ ...input, elapsedMs }, t) : [];
  // An idle session with nothing but its phase has no information to show;
  // the composer's own model and project controls already say the rest.
  const onlyIdlePhase = cells.length === 1 && cells[0]?.key === "phase" && !busy;
  if ((cells.length === 0 || onlyIdlePhase) && !extensionStatus) return null;

  return (
    <div
      className="session-status-bar"
      role="group"
      aria-label={t("status.label")}
      data-busy={busy ? "true" : undefined}
    >
      {cells.map((cell) => {
        const className = `session-status-item${isExtraCell(cell.key) ? " session-status-extra" : ""}`;
        const body = <CellBody cell={cell} />;
        return onOpenStats ? (
          <button
            key={cell.key}
            type="button"
            className={className}
            title={cell.title}
            aria-label={`${cell.title} — ${t("status.openStats")}`}
            onClick={() => onOpenStats()}
          >
            {body}
          </button>
        ) : (
          <div key={cell.key} className={className} title={cell.title}>
            {body}
          </div>
        );
      })}
      {extensionStatus && (
        <div className="session-status-item session-status-extensions session-status-extra">
          {extensionStatus}
        </div>
      )}
      {onOpenStats && (
        <button
          type="button"
          className="session-status-item session-status-more"
          title={t("status.openStats")}
          aria-label={t("status.more")}
          onClick={() => onOpenStats()}
        >
          ⋯
        </button>
      )}
    </div>
  );
}
