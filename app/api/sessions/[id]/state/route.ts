import { NextResponse } from "next/server";
import { getRpcSession } from "@/lib/rpc-manager";
import { readSessionHeader, resolveSessionPath } from "@/lib/session-reader";
import { automationState, behaviorScope, effectiveBehavior } from "@/lib/agent-behavior-settings";
import { defaultAgentDir } from "@/lib/agent-dir";
import { isChatWorkspacePath } from "@/lib/chat-workspace";
import { getComposerQueueVersion, getPendingComposerMessages } from "@/lib/composer-queue";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const rpc = getRpcSession(id);
    if (rpc?.isAlive()) {
      const state = await rpc.send({ type: "get_state" });
      return NextResponse.json({ running: true, state });
    }

    const path = await resolveSessionPath(id);
    if (!path) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    const pending = getPendingComposerMessages(id);
    // Reading an idle conversation must not create an AgentSession or load extensions.
    const cwd = readSessionHeader(path)?.cwd;
    const automation = cwd ? automationState(effectiveBehavior(
      await behaviorScope(cwd, isChatWorkspacePath(cwd), id, defaultAgentDir()),
    )) : undefined;
    return NextResponse.json({ running: false, automation, ...(pending.length ? { state: { queuedMessages: { pending, pendingVersion: getComposerQueueVersion(id) } } } : {}) });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
