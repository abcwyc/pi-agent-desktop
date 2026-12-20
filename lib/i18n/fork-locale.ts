import type { LocalePlugin } from "./types";

export interface ForkMessagePatch {
  set: Record<string, string>;
  remove: readonly string[];
}

/**
 * Fork message patches.
 *
 * The upstream message files (./messages) stay in their upstream shape so syncs
 * can edit them directly. The fork-owned layer (./fork-messages, a file per
 * language so each loads on its own) applies additions, replacements, and
 * deliberate deletions to immutable copies before the UI reads them.
 */
export function withForkMessages(plugin: LocalePlugin, patch: ForkMessagePatch): LocalePlugin {
  const messages = { ...plugin.messages, ...patch.set };
  for (const key of patch.remove) delete messages[key];
  return { ...plugin, messages };
}
