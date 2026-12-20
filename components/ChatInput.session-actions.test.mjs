import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const source = readFileSync(new URL("./ChatInput.tsx", import.meta.url), "utf8");
// The session menu itself is fork-owned and lives outside ChatInput.
const menuSource = readFileSync(new URL("./SessionActionsMenu.tsx", import.meta.url), "utf8");

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { ChatInput } = await jiti.import("./ChatInput.tsx");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");

function render(props) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ChatInput, {
        onSend() {},
        onAbort() {},
        isStreaming: false,
        ...props,
      }),
    ),
  );
}

test("the session menu holds session actions only, not pi's global settings (#333)", () => {
  assert.match(render({ onCompact() {} }), /aria-label="Session actions"/);
  assert.match(menuSource, /t\("chat\.compactContext"\)/);
  assert.doesNotMatch(menuSource, /autoCompaction|autoRetry|steeringMode|followUpMode|type="checkbox"/);
});

test("the session menu is not offered without an action to put in it", () => {
  assert.doesNotMatch(render({}), /aria-label="Session actions"/);
  assert.doesNotMatch(render({ onCompact() {}, isStreaming: true }), /aria-label="Session actions"/);
  assert.doesNotMatch(render({ onCompact() {}, isCompacting: true }), /aria-label="Session actions"/);
});

test("the session menu is a keyboard menu like its neighbours", async () => {
  const { SessionActionsMenu } = await jiti.import("./SessionActionsMenu.tsx");
  const html = renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(SessionActionsMenu, { menuRef: { current: null }, open: true, onOpenChange() {}, onCompact() {} })));
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /role="menu"/);
  assert.match(html, /role="menuitem"/);
  assert.match(source, /useMenuNavigation\(automationDropdownOpen, automationDropdownRef,/);
});

test("ChatWindow only offers Compact once a persisted session has messages", () => {
  const chatWindowSource = readFileSync(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
  assert.match(chatWindowSource, /onCompact=\{session && messages\.length > 0 \? handleCompact : undefined\}/);
});

test("the retry banner can cancel a backoff", () => {
  const rpc = readFileSync(new URL("../lib/rpc-manager.ts", import.meta.url), "utf8");
  assert.match(rpc, /case "abort_retry"/);
  assert.match(readFileSync(new URL("../hooks/useAbortRetry.ts", import.meta.url), "utf8"), /type: "abort_retry"/);
});

test("narrow screens keep Stop one tap away while streaming", () => {
  const html = render({ isStreaming: true });
  assert.equal((html.match(/data-action="stop"/g) ?? []).length, 1);
  assert.ok(html.indexOf('data-action="stop"') < html.indexOf('class="chat-composer-controls"'), "Stop stays in the editor, outside collapsed controls");
  assert.match(html, /aria-label="Stop agent"/);
  assert.doesNotMatch(html, /composer-stop-button/);
});

test("tool preset control dims instead of vanishing while streaming", () => {
  const idx = source.indexOf("{onToolPresetChange && (");
  assert.ok(idx !== -1);
  assert.doesNotMatch(source.slice(idx, idx + 60), /!isStreaming/);
});
