import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { newTerminalTab, restoreTerminalTabs } from "./terminal-tab-state.ts";

test("restored workspace tabs retain terminal identity and never request a new shell", () => {
  const first = newTerminalTab("/repo/worktree-a");
  const second = newTerminalTab("/repo/worktree-b");
  assert.notEqual(first.id, second.id);
  // Data saved before the bottom dock existed: no dock fields.
  const saved = restoreTerminalTabs(JSON.stringify({ tabs: [first, second], activeId: second.id, open: true }));
  assert.deepEqual(saved, {
    tabs: [{ ...first, restored: true }, { ...second, restored: true }],
    activeId: second.id,
    open: true,
    dockActiveId: null,
    dockOpen: false,
  });
  const docked = restoreTerminalTabs(JSON.stringify({ tabs: [first, second], activeId: null, open: false, dockActiveId: first.id, dockOpen: true }));
  assert.equal(docked.activeId, null);
  assert.equal(docked.dockActiveId, first.id);
  assert.equal(docked.dockOpen, true);
});

test("storage corruption cannot create invalid or duplicate terminal tabs", () => {
  assert.deepEqual(restoreTerminalTabs("broken"), { tabs: [], activeId: null, open: false, dockActiveId: null, dockOpen: false });
  assert.deepEqual(restoreTerminalTabs(null), { tabs: [], activeId: null, open: false, dockActiveId: null, dockOpen: false });
  const tab = newTerminalTab("/repo");
  const saved = restoreTerminalTabs(JSON.stringify({
    tabs: [null, {}, tab, tab, { ...tab, id: "../../bad" }, { ...tab, cwd: null }],
    activeId: "missing",
    dockActiveId: "missing",
  }));
  assert.deepEqual(saved, { tabs: [{ ...tab, restored: true }], activeId: null, open: false, dockActiveId: null, dockOpen: false });
});

test("a move between the right panel and the dock relocates a DOM node, never the React tree", () => {
  const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const shell = read("./AppShell.tsx");
  // One place renders the panels; a second one would remount them (and could start a shell).
  assert.equal(shell.match(/<TerminalPanel$/gm)?.length, 1);
  assert.match(shell, /<TerminalHost key=\{tab\.id\} slot=\{terminalsAtBottom \? dockTerminalSlot : panelTerminalSlot\}/);
  assert.match(read("./TerminalHost.tsx"), /createPortal\(children, host\)/);
  // The mobile layout never docks and offers no button that would change the saved choice.
  assert.match(shell, /const terminalsAtBottom = terminalPosition === "bottom" && !isMobile;/);
  assert.match(shell, /onPositionChange=\{isMobile \? undefined : handleMoveTerminals\}/);
});

test("the dock is inside the center column, below the chat and the pages over it", () => {
  const shell = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const content = shell.indexOf('className="center-content"');
  const dock = shell.indexOf("<TerminalDock\n");
  assert.ok(content > shell.indexOf("{/* Center: chat */}") && shell.indexOf("{artifactsOpen && (") > content);
  assert.ok(dock > shell.indexOf("{artifactsOpen && (") && dock < shell.indexOf("right-panel-container"));
});
