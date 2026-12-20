import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { computeProjectMenuLayout } = await jiti.import("./ComposerProjectChip.tsx");

test("clamps upward popover height to the space above the composer chip", () => {
  // Terminal dock pushes the chip up into the upper half of the viewport.
  const layout = computeProjectMenuLayout(
    { top: 280, right: 420, bottom: 308, left: 260, width: 160 },
    { width: 1440, height: 900 },
    false,
  );
  assert.equal(layout.openAbove, true);
  assert.equal(layout.maxHeight, 266);
  assert.equal(layout.style.position, "fixed");
  assert.equal(layout.style.bottom, 626);
});

test("flips below the chip when space above is too small and space below is larger", () => {
  const layout = computeProjectMenuLayout(
    { top: 140, right: 420, bottom: 168, left: 260, width: 160 },
    { width: 1440, height: 900 },
    false,
  );
  assert.equal(layout.openAbove, false);
  assert.equal(layout.maxHeight, 420);
  assert.equal(layout.style.top, 174);
});

test("never exceeds available viewport height when the window is compressed", () => {
  const layout = computeProjectMenuLayout(
    { top: 100, right: 320, bottom: 128, left: 160, width: 160 },
    { width: 1000, height: 220 },
    false,
  );
  assert.equal(layout.openAbove, true);
  assert.ok(layout.maxHeight <= 86, `expected maxHeight <= 86, got ${layout.maxHeight}`);
});

test("keeps the desktop menu inside the viewport's right edge", () => {
  const at = (left, width, viewportWidth) => computeProjectMenuLayout(
    { top: 600, right: left + width, bottom: 628, left, width },
    { width: viewportWidth, height: 900 },
    false,
  ).style;
  for (const [left, width, viewportWidth] of [[860, 130, 1000], [700, 160, 1000], [40, 120, 200]]) {
    const style = at(left, width, viewportWidth);
    assert.ok(style.left >= 8);
    assert.ok(style.minWidth <= style.maxWidth);
    assert.ok(style.left + style.maxWidth <= viewportWidth - 8, `menu at ${left} passes ${viewportWidth}`);
  }
  assert.equal(at(860, 130, 1000).minWidth, 220);
  const roomy = at(260, 160, 1440);
  assert.deepEqual([roomy.left, roomy.minWidth, roomy.maxWidth], [260, 220, 360]);
});

test("uses full-width margins on mobile", () => {
  const layout = computeProjectMenuLayout(
    { top: 520, right: 180, bottom: 548, left: 16, width: 164 },
    { width: 390, height: 700 },
    true,
  );
  assert.equal(layout.style.left, 8);
  assert.equal(layout.style.right, 8);
});

test("the tooltip offers switching only where the chip can switch", async () => {
  const React = await jiti.import("react");
  const { renderToStaticMarkup } = await jiti.import("react-dom/server");
  const { I18nProvider } = await jiti.import("@/hooks/useI18n");
  const { ComposerProjectChip } = await jiti.import("./ComposerProjectChip.tsx");
  const render = (props) => renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(ComposerProjectChip, {
      menuRef: { current: null }, open: false, onOpenChange() {}, label: "app", projectPath: "/work/app", maxWidth: 200, projectOptions: [], ...props,
    })));
  const openSession = render({});
  assert.match(openSession, /title="Current project: \/work\/app"/);
  assert.match(openSession, /disabled=""/);
  for (const props of [{ projectOptions: ["/work/app"], onProjectChange() {} }, { onSelectProject() {} }]) {
    assert.match(render(props), /title="Switch project · Current project: \/work\/app"/);
    assert.doesNotMatch(render(props), /disabled=""/);
  }
});
