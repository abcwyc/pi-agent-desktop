import {
  AGENT_EVENT_HEARTBEAT_MS,
  isDroppableEvent,
  isEventIncludedInSnapshot,
  toClientAgentEvent,
  type AgentEventLike,
} from "./agent-event-wire";
import type { AgentRunStateFields } from "./agent-run-state";
import type { DebugEventStream } from "./debug-types";

export interface AgentEventStreamSession {
  readonly isStreaming: boolean;
  readonly streamingMessage: unknown;
  isAlive?(): boolean;
  isRunning?(): boolean;
  /** What is under way (AgentSessionWrapper.runState()); `connected` carries it whole. */
  runState?(): AgentRunStateFields;
  isExtensionShutdownRequested?(): boolean;
  onEvent(listener: (event: AgentEventLike, seq?: number) => void, options?: { replayHeld?: boolean }): () => void;
  /** The session's event log (lib/agent-event-log.ts); a session without one is never resumed. */
  readonly eventEpoch?: string;
  readonly lastEventSeq?: number;
  eventsSince?(epoch: string, seq: number): { seq: number; event: AgentEventLike }[] | null;
}

/**
 * Backpressure for one SSE connection. The client is often a phone: when it
 * stops reading (screen off, backgrounded tab, flaky network) every event we
 * keep enqueueing stays in this process.
 *
 *  - above STREAM_HIGH_WATER_MARK_BYTES we drop events a later event repairs
 *    (streaming deltas, partial tool output);
 *  - above the backlog limit we terminate the stream instead, so the client
 *    reconnects and re-snapshots.
 *
 * Measured before this: a single 24 MB command with a client that stopped
 * reading left 22.7 MB queued here, and that memory only comes back with a GC
 * this app never triggers (issue #923).
 *
 * The limit also has to absorb what a healthy client on a slow link has in
 * flight: one `read` of an image emits its base64 in the tool result's
 * `message_end` (its `message_start` goes as the role only), and that queues
 * up while earlier events are still being written to the socket.
 */
const STREAM_HIGH_WATER_MARK_BYTES = 512 * 1024;
const DEFAULT_BACKLOG_LIMIT_BYTES = 16 * 1024 * 1024;
const BACKPRESSURE_LOG_INTERVAL_MS = 60_000;
let lastBackpressureLogAt = 0;

/**
 * How long `tool_execution_update` events wait to be coalesced. Each update
 * carries the tool's whole partial result, so only the latest one per tool call
 * matters: a codemode script publishes a snapshot of every call it made each
 * time one starts or ends, and bash streams its output tail per chunk. A burst
 * inside the window reaches the client as one event per tool call.
 */
export const TOOL_UPDATE_COALESCE_MS = 150;

function resolveBacklogLimitBytes(): number {
  const raw = Number(process.env.PI_WEB_SSE_BACKLOG_LIMIT_BYTES);
  return Number.isFinite(raw) && raw >= 64 * 1024 ? raw : DEFAULT_BACKLOG_LIMIT_BYTES;
}

function logBackpressure(
  sessionId: string,
  queuedBytes: number,
  limitBytes: number,
  droppedEvents: number,
  closing: boolean,
): void {
  const now = Date.now();
  if (now - lastBackpressureLogAt < BACKPRESSURE_LOG_INTERVAL_MS) return;
  lastBackpressureLogAt = now;
  const queued = `${Math.round(queuedBytes / 1024)} KB`;
  console.warn(closing
    ? `[pi-web] Agent event stream for ${sessionId} closed: client backlog ${queued} exceeds ${Math.round(limitBytes / 1024)} KB; it reconnects and re-snapshots.`
    : `[pi-web] Agent event stream for ${sessionId} is behind (${queued} queued): dropping rebuildable deltas (${droppedEvents} so far).`);
}

/**
 * Registry of live SSE streams, closed from the SIGINT/SIGTERM hook in
 * instrumentation.ts.
 *
 * In production Next 16 handles those signals with `server.close()` and waits
 * for every connection to end, with no timeout and no `closeAllConnections`
 * (that call is dev-only in next/dist/server/lib/start-server.js). An SSE
 * stream only ends when the client disconnects, so without this the process
 * stops listening (502 upstream) but never exits.
 *
 * instrumentation.ts and the route handlers are bundled into separate module
 * graphs, each with its own copy of this module; a plain module-level Set
 * would be two disconnected registries. Symbol.for + globalThis shares one.
 */
const CLOSER_REGISTRY: symbol = Symbol.for("pi-web.agentEventStreamClosers");
type StreamCloser = (closeController: boolean | "error") => void;
const activeStreamClosers: Set<StreamCloser> =
  ((globalThis as Record<symbol, Set<StreamCloser>>)[CLOSER_REGISTRY] ??= new Set<StreamCloser>());

/**
 * What the debug panel lists of each live stream, keyed by its closer. A registry of its own:
 * older module copies share the closer Set's shape, and a stream opened before a hot reload of
 * this file is counted there but not listed here.
 */
const STREAM_INFO_REGISTRY: symbol = Symbol.for("pi-web.agentEventStreamInfos");
interface AgentEventStreamInfo {
  sessionId: string;
  holder: string | null;
  address: string | null;
  client: string | null;
  openedAt: number;
  connectedAt: number | null;
  lastWriteAt: number | null;
  droppedEvents(): number;
  queuedBytes(): number;
}
const streamInfos: Map<StreamCloser, AgentEventStreamInfo> =
  ((globalThis as Record<symbol, Map<StreamCloser, AgentEventStreamInfo>>)[STREAM_INFO_REGISTRY] ??= new Map());

/** Close every live SSE stream (called on process shutdown signals). */
export function closeAllAgentEventStreams(): void {
  for (const close of [...activeStreamClosers]) {
    try { close("error"); } catch { /* stream already closed */ }
  }
}

/** The live streams, for the debug panel: times and counts, never the request or a payload. */
export function listAgentEventStreams(): (DebugEventStream & { sessionId: string })[] {
  const listed: (DebugEventStream & { sessionId: string })[] = [];
  for (const info of streamInfos.values()) {
    try {
      listed.push({
        sessionId: info.sessionId,
        holder: info.holder,
        address: info.address,
        client: info.client,
        openedAt: info.openedAt,
        connectedAt: info.connectedAt,
        lastWriteAt: info.lastWriteAt,
        droppedEvents: info.droppedEvents(),
        queuedBytes: info.queuedBytes(),
      });
    } catch {
      // An entry another version of this file left behind.
    }
  }
  return listed;
}

/** Every live agent event stream, those opened before a hot reload of this file included. */
export function countAgentEventStreams(): number {
  return activeStreamClosers.size;
}

/**
 * The error this stream ends a response with on purpose (shutdown, a client too far behind).
 * Named `AbortError` because that is the only name Next's `pipeToNodeResponse` treats as a
 * normal end: it still destroys the socket with it (the destination writer's `abort`), but
 * returns instead of rethrowing it as "failed to pipe response", which `onRequestError`
 * would report as a server error although nothing failed.
 */
export function agentEventStreamClosedError(message: string): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Open the SSE transport immediately, then publish the session snapshot only
 * after the agent is ready and its event listener has been installed.
 * `meta` (the page's id, the request's reported address and browser label) only labels the
 * stream for the debug panel.
 */
export function createAgentEventStream(
  req: Request,
  sessionId: string,
  sessionPromise: Promise<AgentEventStreamSession>,
  meta?: { holder?: string | null; address?: string | null; client?: string | null },
  /** The page's last seen event (`?resume=<epoch>:<seq>`): replay what came after it if the log still can. */
  resume?: { epoch: string; seq: number } | null,
): ReadableStream<Uint8Array> {
  let cancelStream: (closeController: boolean | "error") => void = () => {};

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let unsubscribe: (() => void) | null = null;
      let abortHandler: (() => void) | null = null;
      // Latest `tool_execution_update` per tool call id, waiting for the flush.
      const pendingToolUpdates = new Map<unknown, AgentEventLike>();
      let toolUpdateTimer: ReturnType<typeof setTimeout> | null = null;

      // "error": hard-terminate the response (SSE client sees a broken
      // stream and reconnects). Used on process shutdown: a plain close() is
      // swallowed by the Next/Node response pipeline without emitting a
      // chunked termination, so the socket stays ESTABLISHED and Next's
      // server.close() drain never completes (the original zombie bug).
      // Also used when a client stops consuming: a graceful close() there
      // would leave the socket (and the queued backlog) alive.
      // "true": graceful close after we finished writing a final event.
      const cleanup = (closeController: boolean | "error", reason?: Error) => {
        if (closed) return;
        closed = true;
        activeStreamClosers.delete(cleanup);
        streamInfos.delete(cleanup);
        if (heartbeat !== null) clearInterval(heartbeat);
        if (toolUpdateTimer !== null) clearTimeout(toolUpdateTimer);
        pendingToolUpdates.clear();
        unsubscribe?.();
        unsubscribe = null;
        if (abortHandler) req.signal.removeEventListener("abort", abortHandler);
        if (closeController === "error") {
          try { controller.error(reason ?? agentEventStreamClosedError("pi-web server shutting down")); } catch { /* already closed */ }
        } else if (closeController) {
          try { controller.close(); } catch { /* stream already closed */ }
        }
      };
      cancelStream = cleanup;
      activeStreamClosers.add(cleanup);

      const backlogLimitBytes = resolveBacklogLimitBytes();
      let droppedEvents = 0;
      const info: AgentEventStreamInfo = {
        sessionId,
        holder: meta?.holder ?? null,
        address: meta?.address ?? null,
        client: meta?.client ?? null,
        openedAt: Date.now(),
        connectedAt: null,
        lastWriteAt: null,
        droppedEvents: () => droppedEvents,
        queuedBytes: () => Math.max(0, STREAM_HIGH_WATER_MARK_BYTES - (controller.desiredSize ?? STREAM_HIGH_WATER_MARK_BYTES)),
      };
      streamInfos.set(cleanup, info);
      const enqueueText = (text: string, options?: { droppable?: boolean }) => {
        if (closed) return;
        const desiredSize = controller.desiredSize;
        if (desiredSize === null) {
          cleanup(false);
          return;
        }
        const queuedBytes = STREAM_HIGH_WATER_MARK_BYTES - desiredSize;
        if (options?.droppable && queuedBytes > STREAM_HIGH_WATER_MARK_BYTES) {
          droppedEvents += 1;
          logBackpressure(sessionId, queuedBytes, backlogLimitBytes, droppedEvents, false);
          return;
        }
        if (queuedBytes > backlogLimitBytes) {
          logBackpressure(sessionId, queuedBytes, backlogLimitBytes, droppedEvents, true);
          cleanup(
            "error",
            agentEventStreamClosedError(`pi-web agent event stream closed: client backlog exceeded ${Math.round(backlogLimitBytes / 1024)} KB`),
          );
          return;
        }
        try {
          controller.enqueue(encoder.encode(text));
          info.lastWriteAt = Date.now();
        } catch {
          cleanup(false);
        }
      };
      const encode = (data: unknown, options?: { droppable?: boolean }) => {
        enqueueText(`data: ${JSON.stringify(data)}\n\n`, options);
      };
      const flushToolUpdates = () => {
        toolUpdateTimer = null;
        const updates = [...pendingToolUpdates.values()];
        pendingToolUpdates.clear();
        for (const update of updates) encode(update, { droppable: true });
      };
      const sendClientEvent = (clientEvent: AgentEventLike) => {
        if (clientEvent.type === "tool_execution_update") {
          pendingToolUpdates.set(clientEvent.toolCallId, clientEvent);
          toolUpdateTimer ??= setTimeout(flushToolUpdates, TOOL_UPDATE_COALESCE_MS);
          return;
        }
        // The end supersedes a partial result still waiting here, and the client
        // would treat one arriving after the end as a tool that is running again.
        // agent_end does the same for any tool call whose end never came.
        if (clientEvent.type === "tool_execution_end") {
          pendingToolUpdates.delete(clientEvent.toolCallId);
        } else if (clientEvent.type === "agent_end") {
          pendingToolUpdates.clear();
        }
        encode(clientEvent, { droppable: isDroppableEvent(clientEvent) });
      };
      // `seq` rides on the event so the page knows where to resume; replayed held requests have none.
      const withSeq = (clientEvent: AgentEventLike, seq: number | undefined): AgentEventLike => (
        seq === undefined ? clientEvent : { ...clientEvent, seq }
      );
      const forwardEvent = (event: AgentEventLike, snapshot: unknown, seq?: number) => {
        if (isEventIncludedInSnapshot(event, snapshot)) return;
        const clientEvent = toClientAgentEvent(event);
        if (clientEvent) sendClientEvent(withSeq(clientEvent, seq));
      };

      const publishSession = async () => {
        try {
          const session = await sessionPromise;
          if (closed) return;
          if (session.isAlive && !session.isAlive() && !session.isExtensionShutdownRequested?.()) {
            cleanup(true);
            return;
          }

          const bufferedEvents: { event: AgentEventLike; seq?: number }[] = [];
          let snapshotPublished = false;
          // Read together with the subscription below, in the same tick: no event falls between.
          const replay = resume && session.eventEpoch !== undefined ? session.eventsSince?.(resume.epoch, resume.seq) ?? null : null;
          const handleEvent = (event: AgentEventLike, seq?: number) => {
            if (event.type === "session_ended") {
              encode(event);
              cleanup(true);
              return;
            }
            if (event.type === "session_shutdown") {
              cleanup(true);
              return;
            }
            if (!snapshotPublished) {
              bufferedEvents.push({ event, seq });
              return;
            }
            forwardEvent(event, snapshot, seq);
          };

          const stopListening = session.onEvent(handleEvent, replay ? { replayHeld: false } : undefined);
          if (closed) {
            stopListening();
            return;
          }
          if (session.isAlive && !session.isAlive() && !session.isExtensionShutdownRequested?.()) {
            stopListening();
            cleanup(true);
            return;
          }
          unsubscribe = stopListening;

          const snapshot = session.streamingMessage;
          const eventLog = session.eventEpoch !== undefined
            ? { epoch: session.eventEpoch, seq: session.lastEventSeq ?? 0 }
            : {};
          if (replay) {
            // Resumed: the page keeps what it has and hears what it missed, in order, then the
            // streaming reply whole, which repairs the deltas the log does not keep.
            encode({
              type: "connected",
              sessionId,
              resumed: true,
              isStreaming: session.isStreaming,
              running: session.isRunning?.() ?? session.isStreaming,
              ...(session.runState ? { runState: session.runState() } : {}),
              ...eventLog,
            });
            info.connectedAt = Date.now();
            for (const { seq, event } of replay) sendClientEvent(withSeq(event, seq));
          } else {
            encode({
              type: "connected",
              sessionId,
              isStreaming: session.isStreaming,
              // isStreaming (pi's run) is false in a compaction outside a run and while a prompt
              // is still being admitted; isRunning() covers both.
              running: session.isRunning?.() ?? session.isStreaming,
              // What is under way, read by readConnectedRunActivity(): `running` alone made a page
              // reconnecting during a manual /compact show a run that never settled.
              ...(session.runState ? { runState: session.runState() } : {}),
              ...eventLog,
              // onEvent() has just replayed every request the session still holds,
              // so a reconnecting client can drop the ones closed while it was away.
              pendingExtensionUiIds: bufferedEvents
                .filter(({ event }) => event.type === "extension_ui_request" && typeof event.id === "string")
                .map(({ event }) => event.id as string),
            });
            info.connectedAt = Date.now();
          }
          for (const { event, seq } of bufferedEvents) forwardEvent(event, snapshot, seq);
          if (snapshot !== undefined && snapshot !== null) {
            forwardEvent({ type: "message_start", message: snapshot }, undefined);
          }
          snapshotPublished = true;
        } catch (error) {
          if (closed) return;
          encode({
            type: "startup_error",
            errorMessage: `Failed to start agent: ${errorMessage(error)}`,
          });
          cleanup(true);
        }
      };

      // Attach the rejection handler before checking the request signal. The
      // route may already have started a shared cold-start promise.
      void publishSession();

      abortHandler = () => cleanup(true);
      if (req.signal.aborted) {
        cleanup(true);
        return;
      }
      req.signal.addEventListener("abort", abortHandler, { once: true });

      heartbeat = setInterval(() => encode({ type: "heartbeat" }, { droppable: true }), AGENT_EVENT_HEARTBEAT_MS);

      // Force the response headers through without claiming that the agent is
      // ready. The client waits for the later `connected` data event.
      enqueueText(":\n\n");
    },
    cancel() {
      cancelStream(false);
    },
  }, {
    highWaterMark: STREAM_HIGH_WATER_MARK_BYTES,
    size: (chunk) => chunk.byteLength,
  });
}
