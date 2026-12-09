import { randomUUID } from "node:crypto";
import { isDroppableEvent, toClientAgentEvent, type AgentEventLike } from "./agent-event-wire";

/**
 * Numbers one session's events and keeps the recent ones a reconnecting page may have missed.
 *
 * Every event a wrapper emits gets the next `seq`; `epoch` names this log, so a number from an
 * earlier wrapper (the session closed and reopened, the server restarted) never matches. A page
 * that loses its event stream mid-run asks for the events after the last number it saw
 * (`since()`), and the stream replays them instead of starting over from a snapshot, so a tool
 * result or a finished reply that ended while it was away still arrives.
 *
 * Only what the client cannot rebuild is kept, in its wire form (`toClientAgentEvent()`): no
 * `*_delta` and no `tool_execution_update`, which the stream may drop anyway and whose loss the
 * streaming snapshot after a replay repairs, and no `partial`. That bounds the log to a few
 * events per message; the limits below only guard against an extension that floods it.
 */
export const AGENT_EVENT_LOG_MAX_EVENTS = 1_000;
export const AGENT_EVENT_LOG_MAX_BYTES = 4 * 1024 * 1024;

export interface LoggedAgentEvent {
  seq: number;
  event: AgentEventLike;
}

export class AgentEventLog {
  readonly epoch = randomUUID();
  private seq = 0;
  private entries: { seq: number; event: AgentEventLike; bytes: number }[] = [];
  private bytes = 0;
  /** The highest seq whose event may be missing from `entries` (dropped for space or unloggable). */
  private gapThrough = 0;

  constructor(
    private readonly maxEvents = AGENT_EVENT_LOG_MAX_EVENTS,
    private readonly maxBytes = AGENT_EVENT_LOG_MAX_BYTES,
  ) {}

  get lastSeq(): number {
    return this.seq;
  }

  /** Number the event and keep it if a reconnecting page needs it. Returns its seq. */
  append(event: AgentEventLike): number {
    const seq = ++this.seq;
    const clientEvent = toClientAgentEvent(event);
    if (!clientEvent || isDroppableEvent(clientEvent)) return seq;
    let bytes: number;
    try {
      bytes = JSON.stringify(clientEvent).length;
    } catch {
      // Not serializable, so no stream could send it either; a resume across it starts over.
      this.gapThrough = seq;
      return seq;
    }
    this.entries.push({ seq, event: clientEvent, bytes });
    this.bytes += bytes;
    while (this.entries.length > 0 && (this.entries.length > this.maxEvents || this.bytes > this.maxBytes)) {
      const dropped = this.entries.shift()!;
      this.bytes -= dropped.bytes;
      this.gapThrough = Math.max(this.gapThrough, dropped.seq);
    }
    return seq;
  }

  /**
   * The kept events after `seq`, in order, or null when this log cannot say what came after it:
   * another epoch, a number it never issued, or one older than what it still holds.
   */
  since(epoch: string, seq: number): LoggedAgentEvent[] | null {
    if (epoch !== this.epoch || !Number.isSafeInteger(seq) || seq < 0 || seq > this.seq) return null;
    if (seq < this.gapThrough) return null;
    return this.entries.filter((entry) => entry.seq > seq).map(({ seq: entrySeq, event }) => ({ seq: entrySeq, event }));
  }
}

/** Parse `<epoch>:<seq>` from the events route's `resume` parameter. */
export function parseResumePoint(value: string | null): { epoch: string; seq: number } | null {
  if (!value) return null;
  const match = /^([0-9a-f-]{36}):(\d{1,15})$/i.exec(value);
  if (!match) return null;
  return { epoch: match[1], seq: Number(match[2]) };
}
