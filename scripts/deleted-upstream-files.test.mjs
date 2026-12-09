import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

// Upstream (agegr/pi-web) files this fork deleted: modules its own components never
// imported, and the GitHub Pages demo, a 70k-line copy of components/, hooks/ and lib/
// for a site this fork does not publish. A merge where upstream changed one of them
// brings it back as a modify/delete conflict that is easy to resolve the wrong way.
// A failure here means "take the deletion again", not "drop the path from this list".
const DELETED = [
  "demo",
  ".github/workflows/demo-pages.yml",
  "lib/markdown-blocks.ts",
  "lib/highlight-queue.ts",
  "lib/prism-languages.ts",
  "hooks/usePrismLanguages.ts",
  "hooks/useStreamingSelector.ts",
  "lib/turn-duration.ts",
  "lib/turn-views.ts",
  "lib/stream-token-rate.ts",
  "lib/favicon-badge.ts",
  "lib/page-debug.ts",
  "lib/session-tree.ts",
  "lib/session-links.ts",
  "lib/project-groups.ts",
  "lib/file-tree-expansion.ts",
  "lib/minimap-preview-lock.ts",
  "lib/notice-text.ts",
  "lib/session-stats-format.ts",
  "hooks/useSidebarMotion.ts",
  "hooks/useFilesPlacement.ts",
  "components/side-tab-state.ts",
  "components/PiWebTitle.tsx",
];

test("upstream files this fork deleted stay deleted", () => {
  const back = DELETED.filter((path) => existsSync(new URL(`../${path}`, import.meta.url)));
  assert.deepEqual(back, [], `an upstream merge brought these back; delete them again: ${back.join(", ")}`);
});
