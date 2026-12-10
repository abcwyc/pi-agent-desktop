import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

// Features whose code survived an upstream merge while the wiring that made
// them reachable did not. Each check fails if the wiring is dropped again.
const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { ModelScopeWarningBanner } = await jiti.import("./ChatInput.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const read = async (file) => (await readFile(new URL(file, import.meta.url), "utf8")).replace(/\r\n/g, "\n");

test("model scope warnings can be dismissed and link to provider setup (#48)", async () => {
  const html = renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(ModelScopeWarningBanner, {
      warnings: [{ code: "unauthenticated-provider", pattern: "acme/*", message: "", unauthenticatedProviders: ["acme"] }],
      onDismiss() {},
      dismissLabel: "Dismiss",
      onOpenModelsConfig() {},
    })));
  assert.match(html, /aria-label="Dismiss"/);
  assert.match(html, /Configure providers/);

  const chatInput = await read("./ChatInput.tsx");
  assert.match(chatInput, /<ModelScopeWarningBanner\s+warnings=\{modelScopeWarnings\}\s+onDismiss=\{onDismissModelScopeWarnings\}\s+dismissLabel=\{t\("chat\.modelScopeDismiss"\)\}\s+onOpenModelsConfig=\{onOpenModelsConfig\}/);
  const hook = await read("../hooks/useAgentSession.ts");
  assert.match(hook, /modelScopeWarnings: visibleModelScopeWarnings,/, "dismissed warnings must be filtered out");
});

test("patch diffs in chat follow the diff display setting", async () => {
  const messageView = await read("./MessageView.tsx");
  const splitPatch = messageView.slice(messageView.indexOf("function SplitPatchView("), messageView.indexOf("function SplitFilesView("));
  // The setting reaches the view through usePatchLayout; only a phone overrides it (F7).
  assert.match(splitPatch, /const mode = usePatchLayout\(\);/);
  assert.match(splitPatch, /<SplitFilesView files=\{files\} mode=\{mode\} \/>/);
  const layout = messageView.slice(messageView.indexOf("function usePatchLayout("), messageView.indexOf("function ApplyPatchDiffView("));
  assert.match(layout, /const \{ mode \} = useDiffViewMode\(\);[\s\S]*?return isMobile \? "unified" : mode;/);
});

test("the file viewer forwards whole-file @mentions to the text viewer", async () => {
  const viewer = await read("./FileViewer.tsx");
  const fileViewer = viewer.slice(viewer.indexOf("export function FileViewer("), viewer.indexOf("function TextFileViewer("));
  assert.match(fileViewer, /<TextFileViewer [^>]*onAtMention=\{onAtMention\}/);
});

test("long user messages scroll inside a height-capped bubble (#419)", async () => {
  const messageView = await read("./MessageView.tsx");
  const bubble = messageView.slice(messageView.indexOf("message-user-bubble"));
  assert.match(bubble.slice(0, 300), /maxHeight: USER_BUBBLE_MAX_HEIGHT,\s+overflowY: "auto",/);
});

test("the right-panel file tree refreshes when a run ends", async () => {
  const shell = await read("./AppShell.tsx");
  const explorer = shell.slice(shell.indexOf("<FileExplorer\n"));
  assert.match(explorer.slice(0, 400), /refreshKey=\{explorerRefreshKey\}/);
  assert.match(shell, /const handleAgentEnd = useCallback\(\((?:end\?: AgentEndInfo)?\) => \{[\s\S]{0,120}setExplorerRefreshKey\(/);
});

test("the sidebar scrollbar hides again and a failed list load is reported", async () => {
  const sidebar = await read("./SessionSidebar.tsx");
  // Without the ref the hide timer finds no element and `is-scrolling` sticks.
  assert.match(sidebar, /<div\s+ref=\{listScrollRef\}\s+className="sidebar-project-tree"\s+role="tree"\s+aria-label=\{`\$\{t\("sidebar\.chats"\)\} \/ \$\{t\("sidebar\.projects"\)\}`\}\s+onScroll=\{handleListScroll\}\s*>/);
  assert.match(sidebar, /t\("sidebar\.loadFailed"\)/);
  assert.match(sidebar, /onClick=\{\(\) => void loadSessions\(true, true\)\}/);
});

// Lost in merges because the fork owns these components; found by an import
// graph of the tree (2026-12), each module tested yet imported by nothing.
test("Linux desktop paste falls back to the native clipboard image (#40, WebKit bug 320303)", async () => {
  const source = await read("./ChatInput.tsx");
  assert.match(source, /import \{[^}]*readClipboardImageFileNative[^}]*\} from "@\/lib\/desktop-native"/);
  assert.match(source, /desktop: isTauriDesktop\(\),/);
  assert.match(source, /if \(route === "native-image"\) \{\n\s+e\.preventDefault\(\);\n\s+void readClipboardImageFileNative\(\)/);
});

test("the scripted HTML preview gets in-memory storage before the page's scripts (#1494)", async () => {
  const source = await read("./FileViewer.tsx");
  assert.match(source, /injectSandboxedHtmlPolyfill\(viewerContent\)/);
  assert.match(source, /srcDoc=\{htmlScriptPreview\}\n\s+sandbox="allow-scripts"/);
});

test("a hidden page lets go of its file watch and reloads only a changed file on return (#1283)", async () => {
  const source = await read("./FileViewer.tsx");
  assert.match(source, /const pageHidden = usePageHiddenFor\(HIDDEN_PAGE_GRACE_MS\);\n\s+const watchEnabled = watchRequested && !pageHidden;/);
  // Image, audio, video, document and text viewers each compare versions.
  assert.equal(source.match(/const shownVersionRef = useRef<string \| null>\(null\);/g)?.length, 5);
});

test("the agent stream has a heartbeat watchdog and a hidden page releases it (#1283)", async () => {
  const source = await read("../hooks/useAgentSession.ts");
  // The lease reply no longer reports `renewed`; the watchdog is what notices a dead stream.
  assert.match(source, /staleAfterMs: EVENT_STREAM_STALE_MS,/);
  assert.doesNotMatch(source, /result\.renewed === 0/);
  assert.match(source, /if \(!canReleaseHiddenEventStream\(reply\)\) \{/);
  assert.match(source, /\(sessionPropIdRef\.current === sid && !eventStreamReleasedRef\.current\)/);
  assert.match(source, /if \(sessionLeaseShowsActivity\(reply\)\) reattachEventStreamRef\.current\(sid\);/);
});
