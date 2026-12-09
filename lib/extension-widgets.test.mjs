import assert from "node:assert/strict";
import test from "node:test";

import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { updateExtensionWidgets, visibleExtensionWidgets } = await jiti.import("./extension-widgets.ts");

const agents = { key: "agents", lines: ["Agents: idle"], placement: "belowEditor" };
const fleet = { key: "fleet", lines: ["Fleet: idle"], placement: "belowEditor" };

test("updates competing widgets without changing their order", () => {
  const afterAgentsUpdate = updateExtensionWidgets(
    [agents, fleet],
    "agents",
    ["Agents: running"],
    "belowEditor",
  );
  const afterFleetUpdate = updateExtensionWidgets(
    afterAgentsUpdate,
    "fleet",
    ["Fleet: running"],
    "belowEditor",
  );

  assert.deepEqual(afterFleetUpdate.map((widget) => widget.key), ["agents", "fleet"]);
  assert.deepEqual(afterFleetUpdate.map((widget) => widget.lines), [
    ["Agents: running"],
    ["Fleet: running"],
  ]);
});

test("appends new widgets and removes cleared widgets", () => {
  const withFleet = updateExtensionWidgets([agents], "fleet", fleet.lines, fleet.placement);
  assert.deepEqual(withFleet.map((widget) => widget.key), ["agents", "fleet"]);

  const withoutAgents = updateExtensionWidgets(withFleet, "agents", undefined);
  assert.deepEqual(withoutAgents, [fleet]);
});

test("drops widgets that render no lines and keeps the rest in order", () => {
  const renderHook = { key: "compact-thinking-render-loop", lines: [], placement: "aboveEditor" };
  assert.deepEqual(visibleExtensionWidgets([agents, renderHook, fleet]), [agents, fleet]);
});

test("treats whitespace- and ANSI-only lines as blank", () => {
  const spacer = { key: "spacer", lines: ["", "   ", "\x1b[31m\x1b[0m"], placement: "aboveEditor" };
  const padded = { key: "padded", lines: ["", "\x1b[32mready\x1b[0m", ""], placement: "aboveEditor" };
  assert.deepEqual(visibleExtensionWidgets([spacer, padded]), [padded]);
});
