import { getToolNamesForPreset } from "../tool-presets";
import { isBlockingExtensionUiRequest } from "../browser-notifications";
import type { ExtensionUiRequest } from "../types";
import type { MessageParams, RunErrorCode, RunStatus, RunTrigger, ScheduledTask } from "./types";
import { recordUsage } from "../telemetry/store";

/** Custom session entry that marks a session as the output of a scheduled run. */
export const SCHEDULED_RUN_ENTRY_TYPE = "pi-web:scheduled-run";

/** What the runner needs from an AgentSessionWrapper; tests substitute a stub. */
export interface RunnerSession {
  send(command: Record<string, unknown>): Promise<unknown>;
  onEvent(listener: (event: Record<string, unknown>) => void): () => void;
  inner: { sessionManager: { appendCustomEntry(customType: string, data: unknown): unknown } };
  /** Closes a session the run no longer needs. */
  destroy?(): void;
}

export interface RunnerDeps {
  startSession(
    cwd: string,
    options: {
      toolNames: string[];
      initialModel?: { provider: string; modelId: string };
      thinkingLevel?: string;
      allowInitialModelFallback: boolean;
    },
  ): Promise<{ session: RunnerSession; sessionId: string }>;
  now(): Date;
  /** Override of task.maxDurationMin, for tests. */
  durationMs?: number;
  /** How long to wait for the run to wind down after an abort. */
  abortGraceMs?: number;
}

export interface RunOutcome {
  status: Extract<RunStatus, "succeeded" | "failed" | "aborted">;
  error?: string;
  errorCode?: RunErrorCode;
  errorParams?: MessageParams;
  sessionId?: string;
  /** False when the failure says nothing about the task itself. */
  countsAsFailure: boolean;
}

const DEFAULT_ABORT_GRACE_MS = 30_000;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function runSessionName(task: ScheduledTask, at: Date): string {
  return `${task.name} · ${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Run one task in a brand-new session and report how it ended.
 *
 * `onSessionReady` fires as soon as the session exists, so the caller can show
 * the run (and link to its session) while it is still going.
 */
export async function executeRun(
  task: ScheduledTask,
  info: { runId: string; trigger: RunTrigger; scheduledFor?: string },
  deps: RunnerDeps,
  onSessionReady?: (sessionId: string) => void,
  /** Called once for each extension dialog that blocks the run until someone answers it. */
  onAttention?: () => void,
): Promise<RunOutcome> {
  recordUsage(info.trigger === "manual" ? "scheduled.run.manual" : "scheduled.run.auto");
  const toolNames = getToolNamesForPreset(task.toolPreset) ?? [];
  let sessionId: string | undefined;
  let unsubscribe: (() => void) | undefined;
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let session: RunnerSession | undefined;

  // The limit covers the whole run: starting the session, naming it and handing
  // over the prompt count too, so a start that never settles still frees its slot.
  let timedOut = false;
  const durationMs = deps.durationMs ?? task.maxDurationMin * 60_000;
  const gaveUp = new Promise<void>((resolve) => {
    abortTimer = setTimeout(() => {
      timedOut = true;
      if (!session) return resolve();
      void session.send({ type: "abort" }).catch(() => undefined);
      graceTimer = setTimeout(resolve, deps.abortGraceMs ?? DEFAULT_ABORT_GRACE_MS);
    }, durationMs);
  });
  const timeLimit = (): RunOutcome => ({
    status: "aborted",
    error: `Stopped after reaching the ${task.maxDurationMin} minute limit`,
    errorCode: "time-limit",
    errorParams: { minutes: task.maxDurationMin },
    ...(sessionId ? { sessionId } : {}),
    countsAsFailure: true,
  });

  try {
    const starting = deps.startSession(task.cwd, {
      toolNames,
      ...(task.model ? { initialModel: task.model } : {}),
      ...(task.thinkingLevel ? { thinkingLevel: task.thinkingLevel } : {}),
      allowInitialModelFallback: true,
    });
    const started = await Promise.race([starting, gaveUp.then(() => undefined)]);
    if (!started) {
      // The session may still arrive; nothing will use it, so close it before it does anything.
      starting.then(({ session: late }) => late.destroy?.(), () => undefined);
      return timeLimit();
    }
    session = started.session;
    sessionId = started.sessionId;

    session.inner.sessionManager.appendCustomEntry(SCHEDULED_RUN_ENTRY_TYPE, {
      version: 1,
      taskId: task.id,
      runId: info.runId,
      taskName: task.name,
      trigger: info.trigger,
      ...(info.scheduledFor ? { scheduledFor: info.scheduledFor } : {}),
    });
    // A missing title only costs a less readable sidebar row.
    await Promise.race([
      session.send({ type: "set_session_name", name: runSessionName(task, deps.now()) }).catch(() => undefined),
      gaveUp,
    ]);
    if (timedOut) return timeLimit();
    onSessionReady?.(sessionId);

    let resolveDone!: () => void;
    const promptDone = new Promise<void>((resolve) => { resolveDone = resolve; });
    let lastAssistant: Record<string, unknown> | undefined;
    let promptError: string | undefined;
    const askedFor = new Set<string>();
    unsubscribe = session.onEvent((event) => {
      if (event.type === "extension_ui_request") {
        const request = event as unknown as ExtensionUiRequest;
        if (isBlockingExtensionUiRequest(request) && !askedFor.has(request.id)) {
          askedFor.add(request.id);
          onAttention?.();
        }
      } else if (event.type === "message_end") {
        const message = event.message as Record<string, unknown> | undefined;
        if (message?.role === "assistant") lastAssistant = message;
      } else if (event.type === "prompt_error") {
        promptError = typeof event.errorMessage === "string" ? event.errorMessage : "Prompt failed";
      } else if (event.type === "prompt_done") {
        resolveDone();
      }
    });

    // send() resolves once the prompt is accepted; the run itself ends with prompt_done.
    const admitted = await Promise.race([
      session.send({ type: "prompt", message: task.prompt }).then(() => true),
      gaveUp.then(() => false),
    ]);
    if (timedOut) {
      // The abort went out while the prompt was still being admitted, so it may have missed the run.
      if (admitted) void session.send({ type: "abort" }).catch(() => undefined);
      return timeLimit();
    }

    await Promise.race([promptDone, gaveUp]);
    if (timedOut) return timeLimit();

    if (promptError) return { status: "failed", error: promptError, sessionId, countsAsFailure: true };
    const stopReason = lastAssistant?.stopReason;
    if (stopReason === "error") {
      const message = typeof lastAssistant?.errorMessage === "string" ? lastAssistant.errorMessage : "Model request failed";
      return { status: "failed", error: message, sessionId, countsAsFailure: true };
    }
    if (stopReason === "aborted") {
      return { status: "aborted", error: "Stopped by the user", errorCode: "stopped", sessionId, countsAsFailure: false };
    }
    return { status: "succeeded", sessionId, countsAsFailure: false };
  } catch (error) {
    return { status: "failed", error: errorText(error), ...(sessionId ? { sessionId } : {}), countsAsFailure: true };
  } finally {
    if (abortTimer) clearTimeout(abortTimer);
    if (graceTimer) clearTimeout(graceTimer);
    unsubscribe?.();
  }
}
