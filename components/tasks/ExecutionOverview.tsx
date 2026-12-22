"use client";

import { memo, useEffect, useMemo, useState } from "react";
import type { AgentPhase } from "@/hooks/useAgentSession";
import { useI18n } from "@/hooks/useI18n";
import { phaseLabel } from "@/lib/chat-phase-label";
import { formatStepSeconds } from "@/lib/tool-step-groups";
import type { AgentMessage, SessionInfo } from "@/lib/types";
import { executionDetails } from "./execution";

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
  phase: AgentPhase;
  busy: boolean;
  loading: boolean;
  waiting: boolean;
  compacting: boolean;
  retrying: boolean;
  observedStart?: number;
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

export const ExecutionOverview = memo(function ExecutionOverview({
  session, messages, anchors, hasEarlier, phase, busy, loading, waiting, compacting, retrying,
  observedStart, members, runningIds, onSelect, onReturn,
}: Props) {
  const { t } = useI18n();
  const livePhase = busy ? phase : null;
  const { operations, executed, plan, partial } = useMemo(
    () => executionDetails(messages, anchors, livePhase), [messages, anchors, livePhase],
  );
  const children = members.filter(member => member.relation?.kind === "subagent"
    && member.relation.parentSessionId === session.id);
  const activity = waiting ? t("tasks.waiting") : compacting ? t("tasks.activity.compacting")
    : retrying ? t("tasks.activity.retrying") : loading ? t("tasks.loading")
      : phaseLabel(livePhase, t) ?? t(busy ? "tasks.calendar.status.running" : "execution.idle");
  const active = busy || compacting || retrying;
  return (
    <section className="execution-overview" aria-label={t("execution.title")}>
      <header>
        <h3>{session.name || session.firstMessage || t("appshell.untitledTask")}</h3>
        <div className="execution-activity" data-state={waiting ? "waiting" : active ? "running" : "idle"} role="status">
          {activity}
        </div>
        {active && observedStart != null && <Elapsed start={observedStart} />}
        {waiting && <button type="button" className="native-button" onClick={onReturn}>{t("execution.return")}</button>}
      </header>
      {plan && (
        <section>
          <h4>{t("execution.plan")} <span>{plan.filter(step => step.status === "completed").length} / {plan.length}</span></h4>
          <ol>{plan.map(({ step, status }, i) => (
            <li key={i} data-state={status}><span dir="auto">{step}</span><small>{t(`execution.step.${status}`)}</small></li>
          ))}</ol>
        </section>
      )}
      <section>
        <h4>{t("execution.latest")} <span>{executed}</span></h4>
        {partial && hasEarlier && <small>{t("execution.partial")}</small>}
        {!operations.length && !loading && <small>{t("execution.noCalls")}</small>}
        <ol>{operations.map(op => (
          <li key={op.id} data-state={op.state}>
            <code>{op.name}</code>
            <small>{op.durationMs != null && op.durationMs >= 0 && `${op.durationMs} ms · `}
              {op.state === "unknown" ? t("execution.unknown") : t(`agentSwitcher.status.${op.state}`)}
            </small>
          </li>
        ))}</ol>
      </section>
      {children.length > 0 && (
        <section>
          <h4>{t("execution.children")} <span>{children.length}</span></h4>
          {children.map(child => {
            const relation = child.relation;
            if (relation?.kind !== "subagent") return null;
            const status = runningIds.has(child.id) ? "running" : relation.status;
            return (
              <button key={child.id} type="button" className="execution-child" data-state={status} onClick={() => onSelect(child)}>
                <span><strong>{relation.profile}</strong>{relation.description && <span dir="auto">{relation.description}</span>}</span>
                <small>{t(`agentSwitcher.status.${status}`)} ›</small>
              </button>
            );
          })}
        </section>
      )}
    </section>
  );
});
