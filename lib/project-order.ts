// The sidebar's project order on the server's `projectOrder`
// (`lib/session-ui-state-shared.ts`). Pure, so the sidebar and its tests share it.

import { MAX_SESSION_UI_IDS_PER_REQUEST, type ProjectMovePosition, type SessionUiStateRequest } from "./session-ui-state-shared.ts";

/** Saved projects follow the saved order; ones without a place come first, in their default order. */
export function orderProjects<T extends { projectRoot: string }>(projects: T[], order: readonly string[] = []): T[] {
  if (order.length === 0) return projects;
  const ranks = new Map(order.map((root, index) => [root, index]));
  const rank = (project: T) => ranks.get(project.projectRoot) ?? -1;
  return [...projects].sort((a, b) => rank(a) - rank(b));
}

/**
 * The request that puts `source` next to `target`, or null when they are not
 * two projects of `band` (the shown roots of one band, pinned or not, top
 * first): pinned projects always sit above the others, so a move across would
 * not show. The band's unsaved roots go along so the move lands where it was seen.
 */
export function projectMoveRequest(
  band: readonly string[],
  order: readonly string[],
  source: string,
  target: string,
  position: ProjectMovePosition,
): Extract<SessionUiStateRequest, { action: "move-project" }> | null {
  if (source === target || !band.includes(source) || !band.includes(target)) return null;
  const saved = new Set(order);
  const add = band.filter((root) => !saved.has(root)).slice(-MAX_SESSION_UI_IDS_PER_REQUEST);
  return { action: "move-project", projectKey: source, anchorKey: target, position, add };
}
