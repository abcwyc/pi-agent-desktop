import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const { createElement } = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { TasksSidebarRow } = await jiti.import("./TasksSidebarRow.tsx");

function render(waitingCount, runningCount) {
  return renderToStaticMarkup(createElement(I18nProvider, null,
    createElement(TasksSidebarRow, { waitingCount, runningCount, active: false, onOpen() {} })));
}

test("waiting text replaces the running tally; resolving restores the original badge", () => {
  const waiting = render(2, 8);
  assert.match(waiting, /sidebar-tasks-waiting">2 waiting</);
  assert.doesNotMatch(waiting, /8 running/);
  assert.match(render(1, 0), /1 waiting/);
  assert.match(render(0, 108), /aria-label="108 running">99\+</);
  assert.doesNotMatch(render(0, 0), /sidebar-scheduled-badge/);
});
