import { getLiveRpcSession } from "@/lib/rpc-manager";
import { buildSessionContext } from "@/lib/session-reader";
import { turnOutputs } from "@/lib/turn-outputs";
import type { SessionEntry } from "@/lib/types";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const manager = getLiveRpcSession(id)?.inner.sessionManager;
  if (!manager) return Response.json([]);
  const { messages } = buildSessionContext(manager.getBranch() as unknown as SessionEntry[], manager.getLeafId(), {
    tail: 1, wholeTurns: true,
  });
  return Response.json(await turnOutputs(messages, manager.getHeader()?.cwd ?? ""), {
    headers: { "Cache-Control": "no-store" },
  });
}
