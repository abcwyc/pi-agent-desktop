import type { SessionInfo } from "@/lib/types";
import { isHiddenRelation } from "@/lib/session-family";
import { sessionRowTitle } from "@/lib/sidebar-session-nodes";

export interface RecentWork {
  cwd: string;
  chat: boolean;
  items: { id: string; title: string; modified: string; state: "waiting" | "running" | "idle" }[];
}

/** Search, pins and folds don't change recency. Only top-level, unarchived sessions belong here. */
export function recentWork(catalogue: readonly SessionInfo[], cwd: string, chat: boolean, scope: {
  chatRoot: string | null;
  projectRoot: string | null;
  archived: ReadonlySet<string>;
  archivedProjects: ReadonlySet<string>;
  waiting: ReadonlySet<string>;
  running: ReadonlySet<string>;
}): RecentWork {
  const visible = catalogue.filter(session => {
    if (session.transient || session.detailsPending || !session.messageCount || !Number.isFinite(Date.parse(session.modified))
      || scope.archived.has(session.id)
      || isHiddenRelation(session.relation) || session.relation?.kind === "scheduled") return false;
    const isChat = session.workspaceKind === "chat" || session.cwd === scope.chatRoot;
    if (chat || isChat) return chat && isChat;
    const root = session.projectRoot ?? session.cwd;
    return !scope.archivedProjects.has(root) && (session.cwd === cwd || root === scope.projectRoot);
  });
  return { cwd, chat, items: visible.sort((a, b) => Date.parse(b.modified) - Date.parse(a.modified)).slice(0, 3)
    .map(session => ({ id: session.id, title: sessionRowTitle(session), modified: session.modified,
      state: scope.waiting.has(session.id) ? "waiting" : scope.running.has(session.id) ? "running" : "idle" })) };
}
