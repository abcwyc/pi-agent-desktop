import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  clampPanelWidth,
  getDefaultRightPanelWidth,
  getRightPanelMaxWidth,
  getDefaultTerminalDockHeight,
  getSidebarMaxWidth,
  getTerminalDockMaxHeight,
  TERMINAL_DOCK_CHAT_MIN_HEIGHT,
  TERMINAL_DOCK_MIN_HEIGHT,
} = await jiti.import("./panel-layout.ts");

test("clamps panel widths to finite bounds", () => {
  assert.equal(clampPanelWidth(420.4, 180, 480), 420);
  assert.equal(clampPanelWidth(120, 180, 480), 180);
  assert.equal(clampPanelWidth(600, 180, 480), 480);
  assert.equal(clampPanelWidth(Number.NaN, 180, 480), 180);
  assert.equal(clampPanelWidth(200, 300, 250), 300);
});

test("keeps the responsive right panel default within useful limits", () => {
  assert.equal(getDefaultRightPanelWidth(700), 360);
  assert.equal(getDefaultRightPanelWidth(1366), 574);
  assert.equal(getDefaultRightPanelWidth(1920), 640);
});

test("reserves chat space while split panels are visible", () => {
  assert.equal(getSidebarMaxWidth({
    viewportWidth: 700,
    rightPanelOpen: true,
    rightPanelWidth: 560,
  }), 380);
  assert.equal(getSidebarMaxWidth({
    viewportWidth: 1366,
    rightPanelOpen: true,
    rightPanelWidth: 686,
  }), 260);
  assert.equal(getRightPanelMaxWidth({
    viewportWidth: 1024,
    sidebarOpen: true,
    sidebarWidth: 260,
  }), 344);
  assert.equal(getRightPanelMaxWidth({
    viewportWidth: 1366,
    sidebarOpen: true,
    sidebarWidth: 260,
  }), 686);
});

test("does not rewrite desktop widths while the file panel is in overlay mode", () => {
  assert.equal(getRightPanelMaxWidth({
    viewportWidth: 900,
    sidebarOpen: true,
    sidebarWidth: 480,
  }), 1200);
});

test("the terminal dock leaves the chat its minimum and keeps its own in a column too short for both", () => {
  const fit = (candidate, column) => clampPanelWidth(candidate, TERMINAL_DOCK_MIN_HEIGHT, getTerminalDockMaxHeight(column));
  assert.equal(fit(2000, 852), 852 - TERMINAL_DOCK_CHAT_MIN_HEIGHT);
  assert.equal(fit(300, 852), 300);
  assert.equal(fit(300, 300), TERMINAL_DOCK_MIN_HEIGHT);
  assert.equal(getDefaultTerminalDockHeight(852), 307);
  assert.equal(getDefaultTerminalDockHeight(400), 200);
  assert.equal(getDefaultTerminalDockHeight(2000), 400);
});

test("the terminal dock's CSS caps match the ones its resize handle uses", async () => {
  const css = await readFile(new URL("../app/native-theme.css", import.meta.url), "utf8");
  const rule = css.match(/\n\.terminal-dock \{[^}]*\}/)[0];
  assert.match(rule, new RegExp(`min-height: ${TERMINAL_DOCK_MIN_HEIGHT}px;`));
  assert.match(rule, new RegExp(`max-height: calc\\(100% - ${TERMINAL_DOCK_CHAT_MIN_HEIGHT}px\\);`));
});
