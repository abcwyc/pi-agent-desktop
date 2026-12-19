"use client";

// Fork-owned: cancels pi 0.86's auto-retry backoff. Kept out of
// hooks/useAgentSession.ts (upstream-owned) so upstream merges stay clean.

import { useCallback, type MutableRefObject } from "react";
import { sendAgentCommand } from "@/lib/agent-client";

/** Cancel an auto-retry backoff without stopping the whole session. */
export function useAbortRetry(sessionIdRef: MutableRefObject<string | null>) {
  return useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    try {
      await sendAgentCommand(sid, { type: "abort_retry" });
    } catch (e) {
      console.error("Failed to abort retry:", e);
    }
  }, [sessionIdRef]);
}
