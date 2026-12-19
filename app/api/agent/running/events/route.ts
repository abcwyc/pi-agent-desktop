import { getLxUsername, getRunningRpcSessionIds, subscribeRunningSessions } from "@/lib/rpc-manager";
import { getSessionListVersion } from "@/lib/session-reader";
import { getSessionUiStateRevision } from "@/lib/session-ui-state";
import { connectionPhases, type ConnectionPhases } from "@/lib/connection-status";
import { isLocalRequest } from "@/lib/remote-access";
import { isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

// GET /api/agent/running/events - SSE stream of the set of currently-running
// session ids. Pushes an update whenever any session starts or stops working,
// so the sidebar never has to poll.
export async function GET(req: Request) {
  let dispose = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      let unsubscribe = () => {};
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let statusTimer: ReturnType<typeof setInterval> | undefined;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        clearInterval(statusTimer);
        unsubscribe();
        req.signal?.removeEventListener("abort", cleanup);
        try { controller.close(); } catch { /* already closed/cancelled */ }
      };
      dispose = cleanup;
      req.signal?.addEventListener("abort", cleanup);
      const encode = (data: unknown) => {
        if (closed) return false;
        const text = `data: ${JSON.stringify(data)}\n\n`;
        try {
          controller.enqueue(encoder.encode(text));
          return true;
        } catch {
          cleanup();
          return false;
        }
      };

      // Subscribe BEFORE taking the initial snapshot so no state change can slip
      // through the gap between snapshot and subscription. Every frame carries
      // the session-list version: renames/deletes/creates in other windows bump
      // it, letting connected sidebars refetch without waiting for focus.
      // sessionUiStateRevision lets the sidebar pick up pins/archive changed in
      // another window (one stat while the state file is unchanged).
      const frame = (ids: string[]) => ({
        type: "running",
        runningSessionIds: ids,
        lxUsername: getLxUsername(),
        sessionListVersion: getSessionListVersion(),
        sessionUiStateRevision: getSessionUiStateRevision(),
      });
      const nextUnsubscribe = subscribeRunningSessions((ids) => {
        encode(frame(ids));
      });
      if (closed) nextUnsubscribe();
      else unsubscribe = nextUnsubscribe;

      // Initial snapshot so the client renders the correct state immediately.
      // (A duplicate frame here is harmless: the client just sets the same set.)
      encode(frame(getRunningRpcSessionIds()));

      // WebSocket reconnects and QR progress can change without an agent turn.
      // Share this stream across chats and send only actual changes.
      if (!closed && isLocalRequest(req) && isApiRequestAllowed(req)) {
        let previous: ConnectionPhases | undefined;
        const update = () => {
          let phases: ConnectionPhases;
          try {
            phases = connectionPhases();
          } catch {
            // A plugin being torn down must not interrupt the running-session stream.
            return;
          }
          if (previous?.feishu === phases.feishu && previous.wechat === phases.wechat) return;
          previous = phases;
          encode({ type: "connections", phases });
        };
        statusTimer = setInterval(update, 2000);
        update();
      }

      // Heartbeat to keep the connection alive through proxies/timeouts.
      if (!closed) heartbeat = setInterval(() => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(":\n\n")); }
        catch { cleanup(); }
      }, 30_000);

    },
    cancel() {
      dispose();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
