"use client";

import { useEffect, useRef, useState } from "react";
import { refreshScheduledTasks, useScheduledTasks } from "@/hooks/useScheduledTasks";
import { useI18n } from "@/hooks/useI18n";
import { formatRelativeTime } from "@/lib/i18n/format";
import { apiErrorText, scheduledApi } from "@/lib/scheduled-tasks/client";
import type { ScheduledRun, ScheduledTaskView } from "@/lib/scheduled-tasks/types";
import { AppSelect } from "../AppSelect";
import { ConfigSwitch } from "../SettingsUi";
import { ConfigListFilter, useConfigListFilter, WorkListHeader } from "../ConfigListFilter";
import { ScheduledRunHistory } from "./ScheduledRunHistory";
import { ScheduledTaskEditor } from "./ScheduledTaskEditor";
import { TOOL_PRESET_KEYS, canWrite, describeSchedule, formatDateTime, runTime, taskStatus } from "./scheduled-helpers";

interface Props {
  projectRoots: string[];
  /** Folder preselected for a new task. */
  defaultCwd: string | null;
  onBrowseFolder?: () => Promise<string | null>;
  /** Open a run's session in the chat view. Resolves false when the session no longer exists. */
  onOpenSession: (sessionId: string) => Promise<boolean>;
  /** Open on this task's detail instead of the list (from the Tasks calendar). */
  initialTaskId?: string | null;
}

type Mode = { kind: "list" } | { kind: "detail"; id: string } | { kind: "edit"; id: string | null; fromList?: boolean };

/** The Scheduled page: task list, a task's detail with its run history, and the editor. */
export function ScheduledView({ projectRoots, defaultCwd, onBrowseFolder, onOpenSession, initialTaskId }: Props) {
  const { t, locale } = useI18n();
  const { tasks, loaded, error, schedulerOwner, schedulerOwnerInfo, runningTaskIds } = useScheduledTasks();
  const [mode, setMode] = useState<Mode>(() => (initialTaskId ? { kind: "detail", id: initialTaskId } : { kind: "list" }));
  const [busy, setBusy] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ScheduledTaskView | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);

  const selected = mode.kind === "list" ? null : tasks.find((task) => task.id === mode.id) ?? null;
  // A task that disappeared (deleted elsewhere) sends a detail view back to the list.
  const effectiveMode: Mode = mode.kind !== "list" && mode.id !== null && !selected ? { kind: "list" } : mode;
  const returnFromEdit = () => setMode(selected && mode.kind === "edit" && !mode.fromList
    ? { kind: "detail", id: selected.id } : { kind: "list" });
  const openDetail = (id: string) => {
    setActionError(null);
    setMode({ kind: "detail", id });
  };

  async function act(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setActionError(null);
    try {
      await action();
      await refreshScheduledTasks();
    } catch (caught) {
      setActionError(apiErrorText(caught, t));
    } finally {
      setBusy(null);
    }
  }

  async function openRun(sessionId: string, task: ScheduledTaskView, run: ScheduledRun) {
    setActionError(null);
    if (!(await onOpenSession(sessionId))) {
      // Deleted from the sidebar's menu or on disk since the run; nothing to open.
      setActionError(t("scheduled.sessionMissing"));
      return;
    }
    if (!run.seenAt) void scheduledApi.markSeen(task.id, run.runId).catch(() => undefined);
  }

  const filter = useConfigListFilter();
  const [statusFilter, setStatusFilter] = useState("");
  const matching = tasks.filter(task => filter.matches(task.name));
  const byStatus = (value: string) => matching.filter(task => value === "unread"
    ? task.unreadRuns > 0 : taskStatus(task, runningTaskIds) === value);
  const visible = statusFilter ? byStatus(statusFilter) : matching;
  // The overview only supplies the latest record per task. Never fetch every history on mount.
  const recent = visible.flatMap(task => {
    const run = task.lastRun;
    const time = run && runTime(run);
    return run && time && Number.isFinite(Date.parse(time)) ? [{ task, run, time }] : [];
  }).sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(0, 5);
  const statusOptions = [
    { value: "", label: `${t("scheduled.back")} · ${matching.length}` },
    ...["unread", "running", "attention", "active", "paused", "manual", "done"].map(value => ({
      value, label: `${t(value === "unread" ? "scheduled.unreadOnly" : `scheduled.status.${value}`)} · ${byStatus(value).length}`,
    })),
  ];
  const lastRunText = (task: ScheduledTaskView) => {
    const time = task.lastRun?.startedAt ?? task.lastRun?.scheduledFor;
    return time ? formatRelativeTime(time, locale) : t("scheduled.never");
  };
  const ownerTakeoverReady = Boolean(schedulerOwnerInfo && (!schedulerOwnerInfo.fresh || !schedulerOwnerInfo.alive));
  const ownerPanel = schedulerOwner === false && (
    // One quiet line; the process details are for troubleshooting, so they sit
    // behind a disclosure instead of taking half the page.
    <div className="scheduled-notice scheduled-owner-notice" role="status">
      <div className="scheduled-owner-summary">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8h.01M11 12h1v4h1" />
        </svg>
        <span>{t("scheduled.ownerNoticeShort")}</span>
      </div>
      <details className="scheduled-owner-details">
        <summary>{t("scheduled.ownerDetailsToggle")}</summary>
        <p>{t("scheduled.ownerNotice")}</p>
        {schedulerOwnerInfo && (
          <p className="scheduled-mono">
            {t("scheduled.ownerDetails", {
              pid: schedulerOwnerInfo.pid,
              heartbeat: formatRelativeTime(schedulerOwnerInfo.heartbeatAt, locale),
              started: formatDateTime(schedulerOwnerInfo.startedAt, locale),
            })}
          </p>
        )}
        <p>{t(ownerTakeoverReady ? "scheduled.ownerTakeoverReady" : "scheduled.ownerTakeoverHint")}</p>
      </details>
      <div className="scheduled-owner-actions">
        <button
          type="button"
          className="scheduled-button"
          disabled={busy !== null}
          onClick={() => void act("scheduler-refresh", () => refreshScheduledTasks())}
        >
          {t("scheduled.checkAgain")}
        </button>
        {ownerTakeoverReady && (
          <button
            type="button"
            className="scheduled-button scheduled-button--primary"
            disabled={busy !== null}
            onClick={() => void act("scheduler-takeover", () => scheduledApi.takeoverScheduler())}
          >
            {busy === "scheduler-takeover" ? t("scheduled.takingOver") : t("scheduled.takeOver")}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <section
      ref={rootRef}
      className="scheduled-view"
      tabIndex={-1}
      aria-label={t("scheduled.title")}
      // Esc here must not reach the global shortcut that stops the agent running behind this page.
      onKeyDown={(event) => { if (event.key === "Escape") event.preventDefault(); }}
    >
      <div className="scheduled-shell">
        {effectiveMode.kind === "list" && (
          <>
            <header>
              <div className="work-list-heading">
                <h2 className="scheduled-title">{t("scheduled.title")}</h2>
                <button type="button" className="scheduled-button scheduled-button--primary" onClick={() => setMode({ kind: "edit", id: null })}>
                  <span aria-hidden="true">＋ </span>{t("scheduled.new")}
                </button>
              </div>
              <p className="scheduled-subtitle">{t("scheduled.subtitle")}</p>
            </header>
            {ownerPanel}
            {actionError && <p className="scheduled-error" role="alert">{actionError}</p>}
            {error && <div className="scheduled-error" role="alert">
              {t("scheduled.loadFailed", { error })}
              <button type="button" className="scheduled-button scheduled-button--small" onClick={() => void refreshScheduledTasks()}>{t("common.retry")}</button>
            </div>}
            {!loaded && <p className="scheduled-hint">{t("scheduled.loading")}</p>}
            {loaded && !error && tasks.length === 0 && (
              <div className="scheduled-empty">
                <h3>{t("scheduled.empty.title")}</h3>
                <p>{t("scheduled.empty.body")}</p>
              </div>
            )}
            {tasks.length > 0 && (
              <WorkListHeader active={filter.active || Boolean(statusFilter)} title={
                <h3 className="tasks-section-title">{t("tasks.calendar.filter.scheduled")}<span className="tasks-section-count">{visible.length}</span></h3>
              }>
                <ConfigListFilter {...filter.input} label={t("scheduled.filterName")} />
                <AppSelect value={statusFilter} options={statusOptions} onValueChange={setStatusFilter} aria-label={t("scheduled.filterStatus")} />
              </WorkListHeader>
            )}
            {tasks.length > 0 && !visible.length && <p className="scheduled-hint" role="status">{t("settingsSearch.empty")}</p>}
            <ul className="scheduled-list automation-list">
              {visible.map((task) => {
                const status = taskStatus(task, runningTaskIds);
                const writable = canWrite(task.toolPreset);
                const expanded = historyId === task.id;
                const toggleable = task.schedule.kind !== "manual" && status !== "done";
                return (
                  <li key={task.id} className="automation-card">
                    <button type="button" className="scheduled-card" onClick={() => openDetail(task.id)}>
                      <span className="work-card-icon" aria-hidden="true">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                          <circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" />
                        </svg>
                      </span>
                      <span className="scheduled-card-main">
                        <span className="scheduled-card-name">{task.name}</span>
                        <span className="scheduled-hint">{describeSchedule(task.schedule, t, locale)} · <span className={writable ? "work-outcome--aborted" : undefined}>{t(TOOL_PRESET_KEYS[task.toolPreset])}</span></span>
                        {task.lastRun && task.lastRun.status !== "running" && (
                          <span className={`scheduled-hint work-outcome--${task.lastRun.status}`}>
                            {t("scheduled.lastRun")}: {t(`scheduled.run.status.${task.lastRun.status}`)}
                          </span>
                        )}
                      </span>
                      <span className="scheduled-card-meta">
                        <span className={`scheduled-tag scheduled-tag--${status}`}>{t(`scheduled.status.${status}`)}</span>
                        <span className="scheduled-hint">
                          {task.nextRunAt ? `${t("scheduled.nextRun")}: ${formatDateTime(task.nextRunAt, locale)}` : lastRunText(task)}
                        </span>
                      </span>
                      {task.unreadRuns > 0 && <span className="scheduled-unread-count" aria-label={t("sidebar.scheduledUnread", { count: task.unreadRuns })}>{task.unreadRuns}</span>}
                    </button>
                    <div className="automation-actions" role="group" aria-label={task.name}>
                      {toggleable && <ConfigSwitch checked={task.enabled} disabled={busy !== null}
                        loading={busy === `toggle:${task.id}`} label={`${t(task.enabled ? "scheduled.pause" : "scheduled.resume")} · ${task.name}`}
                        onChange={enabled => void act(`toggle:${task.id}`, () => scheduledApi.update(task.id, { enabled }))} />}
                      <button type="button" className="scheduled-button scheduled-button--small automation-run"
                        disabled={busy !== null || status === "running"}
                        onClick={() => writable ? openDetail(task.id) : void act(`run:${task.id}`, () => scheduledApi.run(task.id))}>
                        {t(busy === `run:${task.id}` ? "scheduled.runStarting" : writable ? "scheduled.openToRun" : "scheduled.runNow")}
                      </button>
                      <button type="button" className="scheduled-button scheduled-button--small automation-history"
                        aria-expanded={expanded} onClick={() => { setActionError(null); setHistoryId(expanded ? null : task.id); }}>
                        {t("scheduled.historyLink")}
                      </button>
                      <button type="button" className="scheduled-button scheduled-button--small automation-edit" disabled={busy !== null}
                        onClick={() => { setActionError(null); setMode({ kind: "edit", id: task.id, fromList: true }); }}>
                        {t("scheduled.edit")}
                      </button>
                    </div>
                    {expanded && <ScheduledRunHistory task={task} onOpenSession={(sessionId, run) => openRun(sessionId, task, run)} />}
                  </li>
                );
              })}
            </ul>
            {recent.length > 0 && (
              <section className="automation-recent">
                <h3 className="tasks-section-title">{t("scheduled.recent")}</h3>
                {recent.map(({ task, run, time }) => (
                  <button key={task.id} type="button" onClick={() => openDetail(task.id)}>
                    <span className="automation-name" dir="auto">{task.name}</span>
                    <span className={`work-outcome--${run.status}`}>{t(`scheduled.run.status.${run.status}`)}</span>
                    <time dateTime={time}>{formatDateTime(time, locale)}</time>
                  </button>
                ))}
              </section>
            )}
          </>
        )}

        {effectiveMode.kind === "edit" && (
          <>
            <button type="button" className="scheduled-back" onClick={returnFromEdit}>← {selected && !effectiveMode.fromList ? selected.name : t("scheduled.back")}</button>
            <h2 className="scheduled-title">{selected ? t("scheduled.edit") : t("scheduled.new")}</h2>
            <ScheduledTaskEditor
              key={selected?.id ?? "new"}
              task={selected}
              projectRoots={projectRoots}
              defaultCwd={defaultCwd}
              onBrowseFolder={onBrowseFolder}
              onCancel={returnFromEdit}
              onSaved={(saved) => {
                void refreshScheduledTasks();
                setMode({ kind: "detail", id: saved.id });
              }}
            />
          </>
        )}

        {effectiveMode.kind === "detail" && selected && (
          <>
            <button type="button" className="scheduled-back" onClick={() => { setActionError(null); setMode({ kind: "list" }); }}>← {t("scheduled.back")}</button>
            <header className="scheduled-header">
              <div>
                <h2 className="scheduled-title">{selected.name}</h2>
                {selected.description && <p className="scheduled-subtitle">{selected.description}</p>}
              </div>
              <div className="scheduled-actions">
                <button type="button" className="scheduled-button scheduled-button--primary" disabled={busy !== null || taskStatus(selected, runningTaskIds) === "running"} onClick={() => void act("run", () => scheduledApi.run(selected.id))}>
                  {busy === "run" ? t("scheduled.runStarting") : t("scheduled.runNow")}
                </button>
                {selected.schedule.kind !== "manual" && taskStatus(selected, runningTaskIds) !== "done" && (
                  <button type="button" className="scheduled-button" disabled={busy !== null} onClick={() => void act("toggle", () => scheduledApi.update(selected.id, { enabled: !selected.enabled }))}>
                    {selected.enabled ? t("scheduled.pause") : t("scheduled.resume")}
                  </button>
                )}
                <button type="button" className="scheduled-button" onClick={() => setMode({ kind: "edit", id: selected.id })}>{t("scheduled.edit")}</button>
                <button type="button" className="scheduled-button scheduled-button--danger" onClick={() => setConfirmDelete(selected)}>{t("scheduled.delete")}</button>
              </div>
            </header>

            {actionError && <p className="scheduled-error" role="alert">{actionError}</p>}
            {selected.autoPausedReason && <p className="scheduled-warning" role="status">{t("scheduled.autoPaused", { reason: selected.autoPausedReason })}</p>}
            {ownerPanel}

            <dl className="scheduled-facts">
              <div><dt>{t("scheduled.field.schedule")}</dt><dd>{describeSchedule(selected.schedule, t, locale)}</dd></div>
              <div><dt>{t("scheduled.nextRun")}</dt><dd>{selected.nextRunAt ? formatDateTime(selected.nextRunAt, locale) : "—"}</dd></div>
              <div><dt>{t("scheduled.lastRun")}</dt><dd>
                {selected.lastRun && <span className={`work-outcome--${selected.lastRun.status}`}>{t(`scheduled.run.status.${selected.lastRun.status}`)} · </span>}
                {lastRunText(selected)}
              </dd></div>
              <div><dt>{t("scheduled.field.folder")}</dt><dd className="scheduled-mono">{selected.cwd}</dd></div>
              <div>
                <dt>{t("scheduled.field.tools")}</dt>
                <dd><span className={`scheduled-tag${canWrite(selected.toolPreset) ? " scheduled-tag--write" : ""}`}>{t(TOOL_PRESET_KEYS[selected.toolPreset])}</span></dd>
              </div>
              <div><dt>{t("scheduled.field.model")}</dt><dd>{selected.model ? `${selected.model.provider}/${selected.model.modelId}` : t("scheduled.model.default")}{selected.thinkingLevel ? ` · ${selected.thinkingLevel}` : ""}</dd></div>
              <div><dt>{t("scheduled.field.timeLimit")}</dt><dd>{t("scheduled.timeLimit.minutes", { count: selected.maxDurationMin })}</dd></div>
            </dl>

            <section className="scheduled-section">
              <h3 className="scheduled-section-title">{t("scheduled.field.prompt")}</h3>
              <pre className="scheduled-prompt">{selected.prompt}</pre>
            </section>

            <ScheduledRunHistory key={selected.id} task={selected} onOpenSession={(sessionId, run) => openRun(sessionId, selected, run)} />
          </>
        )}
      </div>

      {confirmDelete && (
        <DeleteDialog
          task={confirmDelete}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={async () => {
            const task = confirmDelete;
            setConfirmDelete(null);
            await act("delete", () => scheduledApi.remove(task.id));
            setMode({ kind: "list" });
          }}
        />
      )}
    </section>
  );
}

function DeleteDialog({ task, onCancel, onConfirm }: {
  task: ScheduledTaskView;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return (
    <div className="scheduled-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div className="scheduled-dialog" role="alertdialog" aria-modal="true" aria-labelledby="scheduled-delete-title">
        <h3 id="scheduled-delete-title">{t("scheduled.deleteTitle", { name: task.name })}</h3>
        <p>{t("scheduled.deleteBody")}</p>
        <div className="scheduled-actions">
          <button type="button" className="scheduled-button" autoFocus onClick={onCancel}>{t("scheduled.cancel")}</button>
          <button type="button" className="scheduled-button scheduled-button--danger" onClick={onConfirm}>{t("scheduled.confirmDelete")}</button>
        </div>
      </div>
    </div>
  );
}
