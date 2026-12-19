import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// The panels render inside .app-topbar, a window drag region whose text cannot
// be selected. Each of the three opt-outs is needed for their text to be copied (#332).
test("the topbar's dropdown panel opts out of window dragging on every platform", () => {
  const source = read("./AppShell.tsx");
  const wrapper = source.match(/\{activeTopPanel && topPanelPos && \([\s\S]*?(<div [^>]*?style=)/)?.[1];
  assert.ok(wrapper, "topbar panel wrapper not found");
  assert.match(wrapper, /className="app-topbar-panel"/);
  assert.match(wrapper, /\bdata-no-drag\b/, "useWindowDrag (Windows/Linux)");
  assert.match(wrapper, /data-tauri-drag-region="false"/, "Tauri's own listener (macOS)");
});

test("the topbar's dropdown panel restores text selection on desktop", () => {
  const css = read("../app/native-theme.css");
  const rule = css.match(/html\.native-desktop \.app-topbar-panel \{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /-webkit-user-select: text;/);
  assert.match(rule, /[^-]user-select: text;/);
});
