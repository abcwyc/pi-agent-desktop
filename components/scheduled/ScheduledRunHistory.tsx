"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { AppSelect } from "../AppSelect";
import { scheduledApi } from "@/lib/scheduled-tasks/client";
import type { ScheduledRun, ScheduledTaskView } from "@/lib/scheduled-tasks/types";
import { describeRunError } from "@/lib/scheduled-tasks/run-error";
import { formatDateTime, formatDuration, isUnread, runDuration, runTime } from "./scheduled-helpers";

interface Props {
  task: ScheduledTaskView;
  onOpenSession: (sessionId: string, run: ScheduledRun) => void;
}

const PAGE = 20;

/** Past runs of one task, newest first. Reloads whenever the task's latest run changes. */
export function ScheduledRunHistory({ task, onOpenSession }: Props) {
  const { t, locale } = useI18n();
  const [runs, setRuns] = useState<ScheduledRun[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<{ message: string; before?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const requestId = useRef(0);

  const latest = task.lastRun;
  const refreshKey = `${task.id}|${latest?.runId ?? ""}|${latest?.status ?? ""}|${latest?.seenAt ?? ""}|${task.unreadRuns}`;

  // Refresh supersedes any outstanding pagination, including its error and busy state.
  const load = useCallback(async (before?: string) => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const page = await scheduledApi.runs(task.id, { before, limit: PAGE });
      if (id !== requestId.current) return;
      setRuns(current => before ? [...(current ?? []), ...page.runs] : page.runs);
      setHasMore(page.hasMore);
    } catch (caught) {
      if (id === requestId.current) setError({ message: caught instanceof Error ? caught.message : String(caught), before });
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [task.id]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const visible = runs?.filter(run => !filter || (filter === "unread" ? isUnread(run) : run.status === filter));
  const options = [
    { value: "", label: t("scheduled.history.loaded", { count: runs?.length ?? 0 }) },
    { value: "unread", label: t("scheduled.run.unread") },
    ...["running", "succeeded", "failed", "aborted", "skipped"].map(value => ({ value, label: t(`scheduled.run.status.${value}`) })),
  ];

  return (
    <section className="scheduled-section" aria-labelledby={`history-${task.id}`}>
      <div className="work-list-tools">
        <h3 id={`history-${task.id}`} className="scheduled-section-title">{t("scheduled.history.title")}</h3>
        {runs && runs.length > 0 && <AppSelect value={filter} options={options} onValueChange={setFilter} aria-label={t("scheduled.history.filter")} />}
      </div>
      {loading && <p className="scheduled-hint" role="status">{t("scheduled.loading")}</p>}
      {error && <div className="scheduled-error" role="alert">
        {error.message}
        <button type="button" className="scheduled-button scheduled-button--small" onClick={() => void load(error.before)}>{t("common.retry")}</button>
      </div>}
      {runs && !loading && !error && !visible?.length && <p className="scheduled-hint" role="status">
        {t(runs.length ? "scheduled.history.noMatch" : "scheduled.history.empty")}
      </p>}
      <ul className="scheduled-runs">
        {visible?.map((run) => {
          const time = runTime(run);
          const duration = runDuration(run);
          const unread = isUnread(run);
          return (
            <li key={run.runId} className={`scheduled-run scheduled-run--${run.status}`}>
              <span className="scheduled-run-dot" aria-hidden="true" />
              <div className="scheduled-run-main">
                <div className="scheduled-run-line">
                  <strong>{t(`scheduled.run.status.${run.status}`)}</strong>
                  <span className="scheduled-tag">{t(`scheduled.run.trigger.${run.trigger}`)}</span>
                  {time && <span className="scheduled-hint">{formatDateTime(time, locale)}</span>}
                  {duration !== null && <span className="scheduled-hint">{formatDuration(duration)}</span>}
                  {unread && <span className="scheduled-unread">{t("scheduled.run.unread")}</span>}
                </div>
                {run.skipReason && <p className="scheduled-hint">{t(`scheduled.run.skip.${run.skipReason}`)}</p>}
                {run.skippedSlots ? <p className="scheduled-hint">{t("scheduled.run.skippedSlots", { count: run.skippedSlots })}</p> : null}
                {(run.error || run.errorCode) && <p className="scheduled-run-error">{describeRunError(run, t)}</p>}
              </div>
              {run.sessionId && (
                <button type="button" className="scheduled-button scheduled-button--small" onClick={() => onOpenSession(run.sessionId as string, run)}>
                  {t("scheduled.history.open")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {hasMore && !error && <button type="button" className="scheduled-button" disabled={loading} onClick={() => void load(runs?.at(-1)?.runId)}>{t("scheduled.history.more")}</button>}
    </section>
  );
}
