// The terminals' bottom position (#242). Run by e2e/terminal.mjs, which owns the
// server and the generated fixtures.
import assert from "node:assert/strict";
import { join } from "node:path";

const TABS_KEY = "pi-web:terminal-tabs";
const POSITION_KEY = "pi-web:terminal-position";
const HEIGHT_KEY = "pi-web:terminal-dock-height";
const CHAT_MIN = 240;

export async function runTerminalDockChecks({ browser, base, artifacts, otherWorkspace }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", colorScheme: "light" });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const errors = [];
  const created = [];
  const streams = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/terminal" && request.method() === "POST") created.push(request.postDataJSON().id);
    if (/^\/api\/terminal\/[^/]+\/events$/.test(path)) streams.push(path);
  });

  const dock = page.locator("#terminal-dock");
  const panel = page.locator("#file-panel");
  const terminal = page.locator(".terminal-panel:visible");
  const toggle = page.locator(".terminal-toggle");
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  // The position is a choice in the terminals' "…" menu, in the panel's header or the dock's tab row.
  const moveTo = async (scope, where) => {
    await button(scope, "Terminal options").click();
    await page.getByRole("menuitemradio", { name: where === "bottom" ? "Bottom" : "Right", exact: true }).click();
  };
  const stored = (key) => page.evaluate((name) => localStorage.getItem(name), key);
  const savedTabs = () => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key)), TABS_KEY);
  const ready = () => page.locator('.terminal-panel:visible[data-status="ready"]').waitFor();
  const type = async (command) => {
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
  };
  const waitOutput = (pattern) => page.waitForFunction((value) => {
    const element = [...document.querySelectorAll(".terminal-panel")].find((item) => item.getBoundingClientRect().width > 0);
    return new RegExp(value).test(element?.querySelector(".xterm-rows")?.textContent ?? "");
  }, pattern);
  const waitFocus = (inTerminal = true) => page.waitForFunction((expected) => (
    Boolean(document.activeElement?.closest(".terminal-panel")) === expected
  ), inTerminal);
  const box = (selector) => page.locator(selector).evaluate((element) => element.getBoundingClientRect().toJSON());
  const assertFits = async () => {
    await page.waitForTimeout(300);
    const fit = await terminal.evaluate((element) => {
      const outer = element.getBoundingClientRect();
      const screen = element.querySelector(".xterm-screen").getBoundingClientRect();
      return { outer: outer.toJSON(), screen: screen.toJSON() };
    });
    assert.ok(fit.screen.height > 20 && fit.screen.right <= fit.outer.right + 1 && fit.screen.bottom <= fit.outer.bottom + 1, JSON.stringify(fit));
  };
  const assertLayout = async () => {
    const [column, dockBox, panelBox, content] = await Promise.all([
      box(".app-main-column"), box("#terminal-dock"), box("#file-panel"), box(".center-content"),
    ]);
    assert.ok(Math.abs(dockBox.left - column.left) <= 1 && Math.abs(dockBox.right - column.right) <= 1, "the dock spans the chat column only");
    assert.ok(content.bottom <= dockBox.top + 1, "the chat ends where the dock starts");
    assert.ok(Math.abs(panelBox.height - await page.evaluate(() => innerHeight)) <= 1, "the right panel keeps its full height");
    return { column, dockBox, content };
  };
  const shot = (name) => page.screenshot({ path: join(artifacts, `dock-${name}.png`) });
  const theme = async (colorScheme) => {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(400);
  };

  try {
    await page.goto(`${base}/?session=terminal-dock1`);
    await page.getByText("Dock session message", { exact: true }).waitFor();

    // --- Default: the right panel; the topbar switch opens a terminal there ---
    assert.equal(await toggle.getAttribute("aria-label"), "New terminal");
    await toggle.click();
    await ready();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    // It hides the panel and brings the same terminal back.
    await toggle.click();
    assert.equal(await panel.evaluate((element) => element.inert), true);
    assert.equal(await toggle.getAttribute("aria-label"), "Show terminal");
    await toggle.click();
    await ready();
    assert.equal(await panel.locator(".terminal-panel").count(), 1);
    // With the file list open the right panel has something to show after the move.
    const showList = panel.locator('.file-tree-toggle[aria-label="Show file list"]');
    if (await showList.isVisible()) {
      await showList.click();
      await terminal.locator(".xterm-helper-textarea").focus();
    }
    // No host or user name in the screenshots.
    await waitFocus();
    await type("PS1='$ '; export DOCK_TOKEN=kept; clear");
    await type("printf 'PID:%s:%s\\n' \"$DOCK_TOKEN\" \"$$\"");
    await waitOutput("PID:kept:[0-9]+");
    const pid = (await terminal.locator(".xterm-rows").innerText()).match(/PID:kept:(\d+)/)[1];
    const { tabs: [{ id }] } = await savedTabs();
    await type("clear; git status --short; echo ready");
    await waitOutput("M greet.js.*ready");
    await shot("right-light");
    const samePty = async (label) => {
      await page.waitForFunction((key) => JSON.parse(sessionStorage.getItem(key)).tabs.length > 0, TABS_KEY);
      assert.equal((await savedTabs()).tabs[0].id, id, label);
      await waitFocus();
      await type(`printf '${label}:%s:%s\\n' "$DOCK_TOKEN" "$$"`);
      await waitOutput(`${label}:kept:${pid}`);
    };

    // --- Move down: same shell, same stream, focus kept ---
    const streamsBefore = streams.length;
    await moveTo(panel, "bottom");
    await dock.waitFor();
    // One header row: the dock's tabs and menu, no path row of the panel's own.
    assert.equal(await dock.locator(".terminal-panel-header").count(), 0);
    assert.equal(await panel.locator(".terminal-panel").count(), 0);
    assert.equal(await dock.locator(".terminal-panel").count(), 1);
    assert.equal(await stored(POSITION_KEY), "bottom");
    // Its file list was open, so the right panel stays for it.
    assert.equal(await panel.evaluate((element) => element.inert), false);
    await samePty("DOWN");
    await assertFits();
    assert.equal(streams.length, streamsBefore, "moving must not reconnect");

    // --- Terminal and diff together ---
    const fileList = panel.locator('.file-tree-toggle[aria-label="Show file list"]');
    if (await fileList.isVisible()) await fileList.click();
    await panel.locator('button[aria-pressed][title*="changed"]').click();
    await panel.locator('[title*="greet.js"]').first().click();
    await panel.getByText(/Welcome/).first().waitFor();
    assert.equal(await panel.getByRole("tab").count(), 1, "the terminal left the right panel's tabs");
    assert.equal(await terminal.isVisible(), true);
    await assertLayout();
    await assertFits();
    await button(panel, "Hide file list").click();
    await shot("bottom-diff-light");
    await theme("dark");
    await shot("bottom-diff-dark");
    await theme("light");

    // --- Resize by drag; kept after a refresh; the chat keeps its minimum ---
    const handle = page.locator('[data-resize-handle="terminal-dock"]');
    const drag = async (delta) => {
      const grip = await handle.boundingBox();
      const x = grip.x + 60;
      const y = grip.y + grip.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + delta, { steps: 8 });
      await page.mouse.up();
    };
    const before = (await box("#terminal-dock")).height;
    await drag(-80);
    const taller = (await box("#terminal-dock")).height;
    assert.ok(Math.abs(taller - before - 80) <= 2, `${before} -> ${taller}`);
    assert.equal(Number(await stored(HEIGHT_KEY)), taller);
    await assertFits();
    await drag(-2000);
    assert.ok((await assertLayout()).content.height >= CHAT_MIN - 1);
    await handle.focus();
    await page.keyboard.press("Home");
    assert.equal((await box("#terminal-dock")).height, 140);
    await drag(140 - taller);
    assert.equal((await box("#terminal-dock")).height, taller);

    // --- A small window shows less without forgetting the chosen height ---
    await page.setViewportSize({ width: 1000, height: 560 });
    await page.waitForTimeout(400);
    const small = await assertLayout();
    assert.ok(small.content.height >= CHAT_MIN - 1, `chat ${small.content.height}`);
    assert.ok(small.dockBox.height < taller && small.dockBox.height >= 140);
    assert.equal(await page.locator(".chat-input-shell:visible").count() > 0, true);
    await assertFits();
    await shot("small-light");
    await theme("dark");
    await shot("small-dark");
    await theme("light");
    assert.equal(Number(await stored(HEIGHT_KEY)), taller);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction((height) => document.querySelector("#terminal-dock").getBoundingClientRect().height === height, taller);

    // --- Refresh: position, height and shell are back ---
    await page.reload();
    await dock.waitFor();
    await ready();
    assert.equal((await box("#terminal-dock")).height, taller);
    await dock.locator(".xterm-helper-textarea").focus();
    await samePty("REFRESH");

    // --- Collapse keeps the shell; nothing inside is focusable; the button reopens it ---
    await type("(sleep 1; echo BACKGROUND-$((40+2))) &");
    await button(dock, "Hide terminal").click();
    await dock.waitFor({ state: "hidden" });
    await waitFocus(false);
    assert.equal(await dock.evaluate((element) => [...element.querySelectorAll("button, textarea, [tabindex]")]
      .some((item) => { item.focus(); return document.activeElement === item; })), false, "collapsed content must not take focus");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    // Collapsed survives a refresh too.
    await page.reload();
    await toggle.waitFor();
    assert.equal(await dock.isVisible(), false);
    await toggle.click();
    await dock.waitFor();
    await ready();
    await waitOutput("BACKGROUND-42");
    await samePty("REOPEN");

    // --- Pages over the chat leave the dock usable ---
    await page.goto(`${base}/?session=terminal-dock1&view=tasks`);
    await page.locator(".scheduled-view").waitFor();
    await ready();
    const covered = await page.locator(".scheduled-view").evaluate((element) => element.getBoundingClientRect().bottom);
    assert.ok(covered <= (await box("#terminal-dock")).top + 1, "a page covers the chat, not the dock");
    await page.goto(`${base}/?session=terminal-dock1`);
    await ready();

    // --- A chat shows no terminals and no button; the project brings them back ---
    const { cwd: chatCwd } = await (await fetch(`${base}/api/chat-workspace`)).json();
    await page.goto(`${base}/?cwd=${encodeURIComponent(chatCwd)}`);
    await page.locator(".chat-input-shell").first().waitFor();
    await dock.waitFor({ state: "hidden" });
    await toggle.waitFor({ state: "detached" });
    await page.locator('[role="treeitem"]').getByText("Dock session", { exact: true }).or(page.getByText("Dock session", { exact: true })).first().click();
    await page.getByText("Dock session message", { exact: true }).waitFor();
    await dock.waitFor();
    await ready();

    // --- Compact window: the right panel is a drawer over the dock, so "+" closes it ---
    await page.setViewportSize({ width: 900, height: 700 });
    await page.waitForTimeout(300);
    await button(page, "Show workspace").first().click();
    await button(panel, "New terminal").click();
    await waitFocus();
    assert.equal(await panel.evaluate((element) => element.inert), true);
    assert.equal(await terminal.isVisible(), true);
    await assertFits();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(300);

    // --- "+" in the full-width right panel: the dock must not open behind it ---
    await button(page, "Show workspace").first().click();
    await panel.locator(".file-panel-expand-button").click();
    await button(panel, "New terminal").click();
    await page.waitForFunction(() => !document.querySelector(".right-panel-full-width"));
    await waitFocus();
    assert.equal(await dock.locator(".terminal-panel:visible").count(), 1);

    // --- The project menu opens in the dock, without opening the right panel ---
    await button(panel, "Hide workspace").click();
    assert.equal(await panel.evaluate((element) => element.inert), true);
    await button(dock, "Hide terminal").click();
    const otherRow = page.locator(`[role="treeitem"][aria-label*="${otherWorkspace}"]`);
    await otherRow.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open terminal here", exact: true }).click();
    await dock.waitFor();
    await ready();
    await waitFocus();
    assert.equal(await panel.evaluate((element) => element.inert), true, "opening in the dock must not open the right panel");
    assert.equal(await dock.getByRole("tab").count(), 2);
    assert.equal(await dock.getByRole("tab", { name: "Terminal: workspace-b", exact: true }).getAttribute("aria-selected"), "true");

    // --- Another project's session keeps the dock and its tabs ---
    if (await otherRow.getAttribute("aria-expanded") === "false") await otherRow.click();
    await page.getByText("Other workspace session", { exact: true }).first().click();
    await page.getByText("Other workspace session message", { exact: true }).waitFor();
    assert.equal(await dock.isVisible(), true);
    await dock.getByRole("tab", { name: "Terminal: workspace-dock", exact: true }).click();
    await samePty("SWITCH");

    // --- Crossing into the mobile layout: right panel, no position choice, choice kept ---
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelectorAll("#file-panel .terminal-panel").length === 2);
    assert.equal(await dock.isVisible(), false);
    assert.equal(await toggle.count(), 0);
    await page.locator(".right-panel-toggle-button").click();
    await panel.getByRole("tab", { name: "Terminal: workspace-dock", exact: true }).click();
    await page.waitForTimeout(400);
    await button(terminal, "Terminal options").click();
    assert.equal(await page.getByRole("menuitemradio").count(), 0);
    await page.keyboard.press("Escape");
    await terminal.locator(".xterm-helper-textarea").focus();
    await samePty("MOBILE");
    assert.equal(await stored(POSITION_KEY), "bottom");
    await page.reload();
    await panel.locator(".terminal-panel:visible .is-ready").waitFor();
    assert.equal(await stored(POSITION_KEY), "bottom");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => document.querySelectorAll("#terminal-dock .terminal-panel").length === 2);
    await dock.waitFor();
    await dock.getByRole("tab", { name: "Terminal: workspace-dock", exact: true }).click();
    await dock.locator(".terminal-panel:visible .xterm-helper-textarea").focus();
    await samePty("DESKTOP");

    // --- Move up: both terminals, same shell, focus kept ---
    const upStreams = streams.length;
    await moveTo(dock, "right");
    await panel.locator(".terminal-panel:visible").waitFor();
    assert.equal(await panel.locator(".terminal-panel").count(), 2);
    assert.equal(await dock.isVisible(), false);
    assert.equal(await toggle.getAttribute("aria-controls"), "file-panel");
    assert.equal(await stored(POSITION_KEY), "right");
    await samePty("UP");
    await assertFits();
    assert.equal(streams.length, upStreams);

    // --- The whole scrollback moves along, more than a replay would bring back ---
    // In steps: one burst this long fills the stream's queue, and the server's reset cuts it by itself.
    await type("clear; printf 'FIRST-%s\\n' LINE; for n in 0 1 2 3 4 5 6 7 8 9; do seq -f 'filler %06.0f --------------' $((n*500+1)) $((n*500+500)); sleep 0.3; done; echo LAST-$((1+1))");
    await waitOutput("LAST-2");
    await moveTo(panel.locator(".terminal-panel:visible"), "bottom");
    await dock.locator(".terminal-panel:visible").waitFor();
    await waitFocus();
    await dock.locator(".terminal-panel:visible .xterm-screen").hover();
    const slider = dock.locator(".terminal-panel:visible .xterm .scrollbar.vertical .slider");
    for (let i = 0; i < 10 && !(await terminal.locator(".xterm-rows").innerText()).includes("FIRST-LINE"); i++) {
      await page.mouse.wheel(0, -2000);
      const grip = await slider.boundingBox();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2, 0, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(100);
    }
    assert.match(await terminal.locator(".xterm-rows").innerText(), /FIRST-LINE/, "scrollback older than the server's replay is still there");
    // A scrolled-back terminal stays where it was read through a move.
    await moveTo(dock, "right");
    await panel.locator(".terminal-panel:visible").waitFor();
    await page.waitForTimeout(400);
    assert.match(await terminal.locator(".xterm-rows").innerText(), /filler 00000\d/, "the reading position moves along");

    // --- An exited shell is moved as it is, never restarted ---
    await terminal.locator(".xterm-helper-textarea").focus();
    await type("clear; echo GOODBYE-$((6*7)); exit 7");
    await page.getByText("Process exited with code 7", { exact: true }).waitFor();
    assert.equal((await fetch(`${base}/api/terminal/${id}`, { method: "DELETE" })).ok, true);
    const createdBefore = created.length;
    for (const [from, where, to] of [[panel.locator(".terminal-panel:visible"), "bottom", dock], [dock, "right", panel]]) {
      await moveTo(from, where);
      await to.locator(".terminal-panel:visible").waitFor();
      await page.waitForTimeout(300);
      await to.getByText("Process exited with code 7", { exact: true }).waitFor();
      await waitOutput("GOODBYE-42");
    }
    assert.equal(created.length, createdBefore, "a move must not create a shell, even when the server forgot the old one");
    assert.equal((await fetch(`${base}/api/terminal/${id}`)).status, 404);

    // --- Closing the last docked terminal collapses the dock; the button opens a new one ---
    await moveTo(panel.locator(".terminal-panel:visible"), "bottom");
    for (const name of ["workspace-dock", "workspace-b"]) await button(dock, `Terminate terminal ${name}`).click();
    await page.locator(".terminal-panel").first().waitFor({ state: "detached" });
    await dock.waitFor({ state: "hidden" });
    await toggle.click();
    await dock.waitFor();
    await ready();
    await button(dock, "Terminate terminal workspace-b").click();
    await page.locator(".terminal-panel").waitFor({ state: "detached" });

    // Every shell was asked for once: the two tabs and the one the button opened.
    assert.equal(new Set(created).size, 3, created.join(" "));
    assert.deepEqual(errors, []);
    console.log("PASS dock: move both ways, scrollback, refresh, diff beside it, resize, small window, collapse, pages, projects, mobile, exited shell");
  } catch (error) {
    await shot("failure");
    console.error(await page.locator("body").innerText());
    throw error;
  } finally {
    await context.close();
  }
}
