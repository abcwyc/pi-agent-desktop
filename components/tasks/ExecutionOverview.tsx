"use client";

import { memo, useEffect, useMemo, useState } from "react";
import type { AgentPhase } from "@/hooks/useAgentSession";
import { useI18n } from "@/hooks/useI18n";
import { phaseLabel } from "@/lib/chat-phase-label";
import { formatStepSeconds } from "@/lib/tool-step-groups";
import type { AgentMessage, SessionInfo } from "@/lib/types";
import { executionDetails, type Operation } from "./execution";
import type { summarizeTurn } from "./turn-summary";
import { extractTurnWrittenFiles } from "@/lib/turn-written-files";
import { getFileName, getRelativeFilePath } from "@/lib/file-paths";
import { ChangeTotals } from "../TurnWrittenFiles";
import { getFileIcon } from "../FileIcons";

export interface ExecutionTarget {
  slot: HTMLElement;
  members: readonly SessionInfo[];
  runningIds: ReadonlySet<string>;
  onSelect: (session: SessionInfo) => void;
  onReturn: () => void;
}

interface Props extends Omit<ExecutionTarget, "slot"> {
  session: SessionInfo;
  messages: readonly AgentMessage[];
  anchors: readonly boolean[];
  hasEarlier: boolean;
  summary: ReturnType<typeof summarizeTurn>;
  answer: string | null;
  onShowAnswer: () => void;
  phase: AgentPhase;
  busy: boolean;
  loading: boolean;
  waiting: boolean;
  compacting: boolean;
  retrying: boolean;
  observedStart?: number;
  onOpenDiff?: (path: string) => void;
}

// Only this leaf ticks. A run joined on reconnect has no local start time.
function Elapsed({ start }: { start: number }) {
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <small>{t("execution.observed", { duration: formatStepSeconds(Math.max(0, Math.floor((now - start) / 1000))) })}</small>;
}

function ToolHistory({ operations, executed }: { operations: Operation[]; executed: number }) {
  const { t } = useI18n();
  const counts = new Map<string, number>();
  for (const op of operations) {
    if (op.state !== "unknown") counts.set(op.name, (counts.get(op.name) ?? 0) + 1);
  }
  return (
    <details className="execution-history">
      <summary>
        {t("execution.latest", { count: executed })}
        {counts.size > 0 && <small>{Array.from(counts, ([name, count]) => `${name} × ${count}`).join(" · ")}</small>}
      </summary>
      <ol>{operations.map(op => (
        <li key={op.id} data-state={op.state}>
          <code>{op.name}</code>
          <small>{op.durationMs != null && op.durationMs >= 0 && `${op.durationMs} ms · `}
            {op.state === "unknown" ? t("execution.unknown") : t(`agentSwitcher.status.${op.state}`)}
          </small>
        </li>
      ))}</ol>
    </details>
  );
}

export const ExecutionOverview = memo(function ExecutionOverview({
  session, messages, anchors, hasEarlier, phase, busy, loading, waiting, compacting, retrying,
  observedStart, members, runningIds, onSelect, onReturn, onOpenDiff, summary, answer, onShowAnswer,
}: Props) {
  const { t } = useI18n();
  const livePhase = busy ? phase : null;
  const { operations, executed, plan, partial, files } = useMemo(() => {
    const turn = executionDetails(messages, anchors, livePhase);
    const files = turn.partial || !session.cwd ? [] : extractTurnWrittenFiles(turn.blocks, turn.results, session.cwd);
    return { ...turn, files };
  }, [messages, anchors, livePhase, session.cwd]);
  const children = members.filter(member => member.relation?.kind === "subagent"
    && member.relation.parentSessionId === session.id);
  const failures = operations.filter(op => op.state === "failed");
  const missing = operations.length - executed;
  const report = summary?.reports.at(-1);
  const settled = summary && !loading && !waiting && !busy && !compacting && !retrying;
  const needsReview = failures.length > 0 || missing > 0 || summary?.reports.some(r => r.error || r.failed || r.cancelled);
  const status = !settled ? "execution.idle" : summary.reason !== "stop" ? `review.${summary.reason}`
    : needsReview ? "review.check" : "review.finished";
  const activity = waiting ? t("tasks.waiting") : compacting ? t("tasks.activity.compacting")
    : retrying ? t("tasks.activity.retrying") : loading ? t("tasks.loading")
      : phaseLabel(livePhase, t) ?? t(busy ? "tasks.calendar.status.running" : status);
  const active = busy || compacting || retrying;
  return (
    <section className="execution-overview" aria-label={t("execution.title")}>
      <header>
        {(!plan || waiting) && <h3>{session.name || session.firstMessage || t("appshell.untitledTask")}</h3>}
        <div className="execution-activity" data-state={waiting ? "waiting" : active ? "running" : "idle"} role="status">
          {activity}
        </div>
        {active && observedStart != null && <Elapsed start={observedStart} />}
        {waiting && <button type="button" className="native-button" onClick={onReturn}>{t("execution.return")}</button>}
      </header>
      {plan && (
        <section className="execution-plan-section">
          <h4>{t("execution.plan")} <span>{plan.filter(step => step.status === "completed").length} / {plan.length}</span></h4>
          <div className="execution-plan-meter" aria-hidden="true">
            {plan.map(({ status }, i) => <span key={i} data-state={status} />)}
          </div>
          <ol>{plan.map(({ step, status }, i) => (
            <li key={i} data-state={status}><span dir="auto">{step}</span><small>{t(`execution.step.${status}`)}</small></li>
          ))}</ol>
        </section>
      )}
      {(failures.length > 0 || missing > 0) && (
        <section className="execution-issues">
          {failures.length > 0 && <h4>{t("review.failures")} · {failures.length} <span>{[...new Set(failures.map(op => op.name))].join(", ")}</span></h4>}
          {missing > 0 && <small>{t("review.missing", { count: missing })}</small>}
        </section>
      )}
      {children.length > 0 && (
        <section>
          <h4>{t("execution.children")} <span>{children.length}</span></h4>
          {children.map(child => {
            const relation = child.relation;
            if (relation?.kind !== "subagent") return null;
            const status = runningIds.has(child.id) ? "running" : relation.status;
            return (
              <button key={child.id} type="button" className="execution-child" data-state={status} onClick={() => onSelect(child)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                  <circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 5 0 0 1 16 0v2" />
                </svg>
                <span><strong>{relation.profile}</strong>{relation.description && <span dir="auto">{relation.description}</span>}</span>
                <small>{t(`agentSwitcher.status.${status}`)} ›</small>
              </button>
            );
          })}
        </section>
      )}
      {files.length > 0 && (
        <section className="execution-files-section">
          <h4>{t("execution.files")} · {files.length} <ChangeTotals files={files} /></h4>
          {settled && onOpenDiff && <button className="native-button" type="button" onClick={() => onOpenDiff(files[0].filePath)}>{t("review.start")} · {files.length} →</button>}
          {files.map(({ filePath, added, removed }) => {
            const label = getRelativeFilePath(filePath, session.cwd);
            return (
              <button key={filePath} type="button" disabled={!onOpenDiff} onClick={() => onOpenDiff?.(filePath)}>
                {getFileIcon(getFileName(filePath), 15)}
                <span className="execution-file-path" dir="auto" title={label}>{label}</span>
                {added != null && <b>+{added}</b>}
                {removed != null && <b className="removed">−{removed}</b>}
              </button>
            );
          })}
          <small>{t("execution.lineHint")}</small>
        </section>
      )}
      {settled && (answer || report || summary.elapsed != null) && (
        <section className="execution-result">
          <h4>{t("execution.result")}
            {summary.elapsed != null && <span>{summary.elapsed < 1000 ? `${summary.elapsed} ms` : formatStepSeconds(Math.round(summary.elapsed / 1000))}</span>}
          </h4>
          {report && <small>{t("review.reportCounts", {
            passed: report.passed, failed: report.failed, skipped: report.skipped, cancelled: report.cancelled,
          })}{report.error && ` · ${t("review.commandError")}`}</small>}
          {answer && <button type="button" className="native-button" onClick={onShowAnswer}>{t("execution.showAnswer")}</button>}
        </section>
      )}
      <section>
        {partial && hasEarlier && <small>{t("execution.partial")}</small>}
        {!operations.length && !loading && <small>{t("execution.noCalls")}</small>}
        {operations.length > 0 && <ToolHistory key={anchors.lastIndexOf(true)} operations={operations} executed={executed} />}
      </section>
    </section>
  );
});
