# Workspace visual review · #331

The 15 scenes were reviewed in light and dark at 1280 × 900 and 390 × 900 in Chrome. This is a visual comparison, not pixel parity or approval of the remaining differences.

## Reproduce

With the normal development server running on port 30141, supply the final HTML from the issue locally (the file is not part of this commit):

```sh
E2E_BROWSER_CHANNEL=chrome node e2e/workspace-visual.mjs docs/design/pi-workspace-final.html
```

Open `test-results/workspace-visual/index.html`. Each pair has the reference on the left and the application on the right. The runner checks scene identity, reference theme and image dimensions, not visual similarity. Capture in a clean working tree for release review. The regular E2E suite does not need the prototype.

Scenes 1–4, 11 and 15 use the Next dev app, intercepted APIs and synthetic events. The small Next development badge is not product UI. Scenes 5–10 and 12–14 render the real components with local fixtures, not the whole shell; do not compare their backdrops or missing outer navigation. Labels use Simplified Chinese; sample names, counts, timestamps, text and files differ. No real model, sign-in, shell or scheduled job is involved. Screenshots do not validate native keyboards or desktop window controls.

## Findings

| Scene | Observed result and differences |
| --- | --- |
| 1 · New session | Wave, composer, starters and recent work are in order. Recent work now uses dividers rather than outlined cards. The greeting and controls are contextual. Chats stay above Projects; the prototype's branding and demo navigation are absent. |
| 2 · Running | Desktop has a live plan, agent, files and tool history. Phone shows chat first; overview opens separately. A sparse run has no invented narrative, diff or progress. |
| 3 · Summary | Desktop shows the summary alongside the workbench; mobile stacks the metrics. The screenshot opens the report and overview explicitly. The app does not open them automatically or assume a plan existed. |
| 4 · Review | Existing Diff viewer and viewed-file navigation work at both widths. The prototype's continuous multi-file diff is not implemented: one selected file is shown at a time. |
| 5 · Appearance | Three previews instead of two preserve System. Font and stylesheet controls replace the demo-only compact toggle. |
| 6 · Models | Provider and model hierarchy remains a tree with a detail editor, not a flat list. Model test, save and advanced settings remain available. |
| 7 · MCP | List shows transport, not credentials. Connection and test actions stay in details rather than being simulated in the list. |
| 8 · Skills | Description and manual invocation states are list metadata. Real instructions stay in details. |
| 9 · Sub-agents | The feature switch and concurrency controls remain above the profiles; on narrow phones they no longer squeeze the description into a few characters. |
| 10 · Plugins | Marketplace and installed resources share a list. Detail actions depend on resource type, permissions and trust. |
| 11 · Terminal | App workbench and xterm, with fixture output. Theme follows the app, unlike the always-dark demo. No demo command shortcuts. |
| 12 · Tasks | Waiting first, then running and recent. Search, calendar, real outcome labels and focus indication increase density. |
| 13 · Automation | On phones the unread count now sits beside the title and status stays with the schedule. History and write-capable run review are retained. |
| 14 · Gallery | Three columns in the desktop fixture, one on mobile. Inset thumbnails use type colours. Unstyled HTML follows the theme; authored colours remain the document's choice. Content is not replaced by demo illustrations. |
| 15 · Waiting | The extension's confirmation remains a cancellable, resizable chat overlay, not an inline task page. Phone buttons have 44px targets; the default focus remains Cancel. |

The largest unresolved structural differences are the one-file review, the seven-section Settings split view (phone drill-down), and the confirmation overlay. A closer match would require interaction design changes rather than palette adjustments. Keep existing settings drafts, trust decisions, review navigation and extension response semantics when considering them.
