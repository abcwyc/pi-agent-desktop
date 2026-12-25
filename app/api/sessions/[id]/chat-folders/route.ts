import { NextResponse } from "next/server";
import { existsSync } from "node:fs";
import { isNetworkExposedServer } from "@/lib/chat-file-access";
import { chatFolderName, chatFolderStatus, readChatFolders, type ChatFolderGrant } from "@/lib/chat-folders";
import { isChatFolderPath } from "@/lib/chat-workspace";
import { isLocalRequest } from "@/lib/remote-access";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { changeRpcChatFolders, getRpcSession } from "@/lib/rpc-manager";
import { openSessionManager, resolveSessionPath } from "@/lib/session-reader";
import type { SessionEntry } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

function describe(folders: readonly ChatFolderGrant[], canAdd: boolean) {
  return {
    folders: folders.map((folder) => ({ ...folder, name: chatFolderName(folder.path), status: chatFolderStatus(folder.path) })),
    canAdd,
  };
}

/** The chat's session log, live or from disk; null when there is no such chat with a folder. */
async function findChat(id: string) {
  const live = getRpcSession(id);
  const open = live?.isAlive() ? live : undefined;
  const filePath = open?.sessionFile || await resolveSessionPath(id) || undefined;
  const manager = open?.inner.sessionManager ?? (filePath && existsSync(filePath) ? openSessionManager(filePath) : undefined);
  return manager && isChatFolderPath(manager.getCwd()) ? { manager, filePath } : null;
}

const canAdd = (req: Request) => isLocalRequest(req) && !isNetworkExposedServer();

// GET /api/sessions/[id]/chat-folders - the folders this chat may read. The id "new" is a
// chat that has not started: it has none, and the answer says whether one can be added.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === "new") return NextResponse.json(describe([], canAdd(req)), NO_STORE);
  try {
    const chat = await findChat(id);
    if (!chat) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
    const folders = readChatFolders(chat.manager.getEntries() as unknown as SessionEntry[], chat.manager.getSessionId());
    return NextResponse.json(describe(folders, canAdd(req)), NO_STORE);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

// POST /api/sessions/[id]/chat-folders  body: { action: "add" | "remove", path }
// A refusal answers 422 with `error` as one of ChatFolderChangeError.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  try {
    const body = await req.json().catch(() => null) as { action?: unknown; path?: unknown } | null;
    const action = body?.action;
    if ((action !== "add" && action !== "remove") || typeof body?.path !== "string" || !body.path) {
      return NextResponse.json({ error: "action must be add or remove, with a path" }, { status: 400 });
    }
    // What a chat may read is decided at the computer; taking it back is fine from anywhere.
    if (action === "add" && !canAdd(req)) {
      return NextResponse.json({ error: "A folder can only be added on the computer itself." }, { status: 403 });
    }
    const chat = await findChat(id);
    if (!chat) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
    const result = await changeRpcChatFolders(id, chat.filePath, { action, path: body.path });
    if (!result.ok) return NextResponse.json({ error: result.reason }, { status: 422 });
    return NextResponse.json(describe(result.folders, canAdd(req)), NO_STORE);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
