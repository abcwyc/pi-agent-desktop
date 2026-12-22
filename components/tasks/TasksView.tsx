"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { APP_PREF_KEYS, getPref, setPref } from "@/lib/app-prefs";
import { formatRelativeTime } from "@/lib/i18n/format";
import type { AgentTaskSnapshot, SessionInfo } from "@/lib/types";
import { createTasksPoller, describeActivity, groupTasks, projectLabel, sessionTitle, type TaskRow } from "./tasks-helpers";
import { TaskCalendar } from "./TaskCalendar";
import { ConfigListFilter, useConfigListFilter, WorkListHeader } from "../ConfigListFilter";

interface Props {
  sessions: SessionInfo[];
  focusWaiting: boolean;
  waitingTasksKey: string;
  /** From the sidebar's running stream; a change refetches at once. */
  runningSessionIds: ReadonlySet<string>;
  /** `entryId` scrolls the opened session to that message. */
  onOpenSession: (sessionId: string, entryId?: string) => void;
  /** Opens the Scheduled page on this task's detail. */
  onOpenScheduledTask: (taskId: string) => void;
}

type TasksMode = "list" | "calendar";

// While something runs, the current step changes faster than the running set does.
const LIVE_REFRESH_MS = 3000;

/**
 * The Tasks page: what needs the user, what is running and on which step, and
 * what finished lately. Built for following work from a phone (Settings › Remote
 * access); opening a row goes to the session, where its dialog can be answered.
 */
export function TasksView({ sessions, runningSessionIds, focusWaiting, waitingTasksKey, onOpenSession, onOpenScheduledTask }: Props) {
  const { t, locale } = useI18n();
  const [mode, setModeState] = useState<TasksMode>(() => (!focusWaiting && getPref(APP_PREF_KEYS.tasksMode) === "calendar" ? "calendar" : "list"));
  const [snapshots, setSnapshots] = useState<AgentTaskSnapshot[] | null>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const runningKey = [...runningSessionIds].sort().join(",");

  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    let cancelled = false;
    const poller = createTasksPoller({
      intervalMs: LIVE_REFRESH_MS,
      isVisible: () => document.visibilityState === "visible",
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      load: async () => {
        try {
          const response = await fetch("/api/agent/tasks", { cache: "no-store" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.json() as { tasks: AgentTaskSnapshot[] };
          if (!cancelled) {
            setSnapshots(data.tasks);
            setFailed(false);
          }
          return { live: data.tasks.some((task) => task.running || task.waiting.length > 0) };
        } catch (error) {
          if (!cancelled) setFailed(true);
          throw error;
        }
      },
    });
    const onVisible = () => void poller.onVisibilityChange();
    if (document.visibilityState === "visible") void poller.start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      poller.stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [runningKey, waitingTasksKey]);

  const groups = useMemo(
    () => groupTasks(sessions, snapshots ?? [], runningSessionIds),
    [sessions, snapshots, runningSessionIds],
  );

  // Never hide a blocking request behind a filter, even if it arrives mid-search.
  const filter = useConfigListFilter();
  const matches = ({ session }: TaskRow) => filter.matches(
    sessionTitle(session) || t("appshell.untitledTask"), projectLabel(session, t("workspace.chatTitle")),
  );
  const running = groups.running.filter(matches);
  const recent = groups.recent.filter(matches);
  const pendingFocus = useRef(focusWaiting);
  useEffect(() => {
    if (!pendingFocus.current || snapshots === null) return;
    pendingFocus.current = false;
    // Don't steal focus if the user switched views or moved on while snapshots loaded.
    if (document.activeElement === rootRef.current) {
      rootRef.current?.querySelector<HTMLButtonElement>('[aria-labelledby="tasks-waiting"] button')?.focus();
    }
  }, [snapshots]);

  const renderRow = (row: TaskRow) => {
    const { session, snapshot } = row;
    const outcome = snapshot?.lastRun?.outcome;
    let status: string;
    let tone: "attention" | "running" | "failed" | "done" | "aborted" | "idle";
    if (row.group === "waiting") {
      tone = "attention";
      const prompt = snapshot?.waiting[0]?.prompt;
      status = prompt ? t("tasks.waitingFor", { prompt }) : t("tasks.waiting");
    } else if (row.group === "running") {
      tone = "running";
      const activity = snapshot?.activity ? describeActivity(snapshot.activity, t) : t("tasks.section.running");
      status = snapshot?.runStartedAt
        ? t("tasks.runningSince", { activity, time: formatRelativeTime(new Date(snapshot.runStartedAt), locale) })
        : activity;
    } else {
      tone = outcome?.status ?? "idle";
      const time = formatRelativeTime(new Date(snapshot?.lastRun?.finishedAt ?? session.modified), locale);
      const result = outcome?.status === "failed"
        ? (outcome.error ? t("tasks.failedWith", { error: outcome.error }) : t("tasks.failed"))
        : outcome ? t(`tasks.calendar.status.${outcome.status}`) : null;
      status = result ? `${result} · ${time}` : time;
    }
    return (
      <li key={session.id}>
        <button type="button" className={`scheduled-card tasks-card tasks-card--${tone}`} onClick={() => onOpenSession(session.id)}>
          <span className="work-card-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d={tone === "attention" || tone === "failed" ? "M12 3 2 21h20L12 3Zm0 6v5m0 3v.1"
                : tone === "running" ? "m8 6-6 6 6 6m8-12 6 6-6 6m-2-14-4 16"
                : tone === "done" ? "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6"
                : tone === "aborted" ? "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9h6v6H9z"
                : "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4"} />
            </svg>
          </span>
          <span className="scheduled-card-main">
            <span className="scheduled-card-name">{sessionTitle(session) || t("appshell.untitledTask")}</span>
            <span className={`scheduled-hint tasks-status tasks-status--${tone}`} title={status}>
              <bdi>{projectLabel(session, t("workspace.chatTitle"))}</bdi> · {status}
            </span>
          </span>
          {tone === "attention" && <span className="scheduled-tag scheduled-tag--attention">{t(snapshot?.waiting[0]?.method === "confirm" ? "tasks.needsConfirmation" : "tasks.needsReply")}</span>}
          <svg className="work-card-next" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
        </button>
      </li>
    );
  };

  const section = (key: "waiting" | "running" | "recent", rows: TaskRow[]) => rows.length > 0 && (
    <section className="tasks-section" aria-labelledby={`tasks-${key}`}>
      <h3 id={`tasks-${key}`} className="tasks-section-title">
        {t(`tasks.section.${key}`)}
        <span className="tasks-section-count">{rows.length}</span>
      </h3>
      <ul className="scheduled-list">{rows.map(renderRow)}</ul>
    </section>
  );

  const setMode = (next: TasksMode) => {
    setModeState(next);
    setPref(APP_PREF_KEYS.tasksMode, next);
  };
  const modeSwitch = (
    <div className="task-seg" role="group" aria-label={t("tasks.modeLabel")}>
      <button type="button" aria-pressed={mode === "list"} onClick={() => setMode("list")}>{t("tasks.mode.list")}</button>
      <button type="button" aria-pressed={mode === "calendar"} onClick={() => setMode("calendar")}>{t("tasks.mode.calendar")}</button>
    </div>
  );

  if (mode === "calendar") {
    return (
      <section ref={rootRef} tabIndex={-1} className="scheduled-view tasks-view tasks-view--calendar" aria-label={t("tasks.title")}>
        <TaskCalendar
          sessions={sessions}
          snapshots={snapshots ?? []}
          runningSessionIds={runningSessionIds}
          modeSwitch={modeSwitch}
          onOpenSession={onOpenSession}
          onOpenScheduledTask={onOpenScheduledTask}
        />
      </section>
    );
  }

  return (
    <main ref={rootRef} tabIndex={-1} className="scheduled-view tasks-view" aria-label={t("tasks.title")}
      onKeyDown={event => { if (event.key === "Escape") event.preventDefault(); }}>
      <div className="scheduled-shell">
        <WorkListHeader title={<h2 className="scheduled-title">{t("tasks.title")}</h2>} actions={modeSwitch} active={filter.active}>
          {(filter.active || groups.running.length + groups.recent.length > 0) && (
            <ConfigListFilter {...filter.input} label={t("tasks.filterList")}
              empty={filter.active && !running.length && !recent.length} />
          )}
        </WorkListHeader>
        {failed && <p className="scheduled-error" role="alert">{t("tasks.loadFailed")}</p>}
        {snapshots === null && !failed && <p className="scheduled-hint">{t("tasks.loading")}</p>}
        {snapshots !== null && groups.waiting.length + groups.running.length === 0 && (
          <p className="scheduled-hint">{t("tasks.nothingRunning")}</p>
        )}
        {section("waiting", groups.waiting)}
        {section("running", running)}
        {section("recent", recent)}
      </div>
    </main>
  );
}
