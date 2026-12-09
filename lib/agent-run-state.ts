/**
 * What `GET /api/agent/[id]` says is under way in a session, read one way everywhere.
 *
 * The reply's top-level `running` only means "the server has the session loaded" (an idle
 * wrapper answers `running: true`). Whether anything is under way comes from the state:
 * `isRunning` is the wrapper's isRunning(), the same answer the running-events stream, the
 * `connected` frame and the `!command` check give; `isAgentRunActive` is pi's run from its start
 * to its `agent_settled` (in pi 1.8 that is `isStreaming`, kept here so the page does not
 * depend on that SDK detail). The page once combined `isStreaming`, `isPromptRunning` and
 * `isCompacting` itself, a little differently in each of four places, and none of them counted a
 * `!` command or a manual compaction's queued work. A server older than these fields is read
 * with the old flags.
 */
export interface AgentRunStateFields {
  isRunning?: boolean;
  isAgentRunActive?: boolean;
  isStreaming?: boolean;
  isPromptRunning?: boolean;
  isCompacting?: boolean;
  isBashRunning?: boolean;
}

export interface AgentStatusReply {
  running?: boolean;
  state?: AgentRunStateFields | null;
}

export interface AgentRunActivity {
  /** Anything under way: what the wrapper's isRunning() says. */
  busy: boolean;
  /** pi's agent run, start to settle (back-off and post-run pipeline included). */
  runActive: boolean;
  /** A run or a prompt this server is still admitting or running. */
  promptActive: boolean;
  streaming: boolean;
  promptPending: boolean;
  compacting: boolean;
  bash: boolean;
}

const IDLE: AgentRunActivity = {
  busy: false,
  runActive: false,
  promptActive: false,
  streaming: false,
  promptPending: false,
  compacting: false,
  bash: false,
};

export function readAgentRunActivity(reply: AgentStatusReply | null | undefined): AgentRunActivity {
  const state = reply?.running === true ? reply.state : null;
  if (!state) return IDLE;
  const streaming = state.isStreaming === true;
  const promptPending = state.isPromptRunning === true;
  const compacting = state.isCompacting === true;
  const bash = state.isBashRunning === true;
  const runActive = typeof state.isAgentRunActive === "boolean" ? state.isAgentRunActive || streaming : streaming;
  const promptActive = runActive || promptPending;
  const busy = typeof state.isRunning === "boolean"
    ? state.isRunning
    : promptActive || compacting || bash;
  return { busy, runActive, promptActive, streaming, promptPending, compacting, bash };
}
