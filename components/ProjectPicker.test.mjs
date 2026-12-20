import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import React from "react";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { ProjectPicker, selectVisibleProjects, shouldShowProjectFilter } = await jiti.import("./ProjectPicker.tsx");

const many = Array.from({ length: 12 }, (_, i) => `/work/project-${i}`);

const renderPicker = (props) =>
  renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProjectPicker, {
        recentProjects: many,
        selectedCwd: null,
        selectedProject: null,
        homeDir: "/home/u",
        onSelectCwd: () => {},
        ...props,
      }),
    ),
  );

test("caps the unfiltered list but offers a filter once projects exceed the cap", () => {
  assert.equal(shouldShowProjectFilter(many.slice(0, 7)), false);
  assert.equal(shouldShowProjectFilter(many), true);
  assert.equal(selectVisibleProjects(many, null, "").length, 7);
});

test("filtering searches the whole list, not just the capped rows", () => {
  // project-9 sits past the cap, so this is the regression that made every
  // project beyond the 7th unreachable when the filter box was dropped.
  assert.deepEqual(selectVisibleProjects(many, null, "project-9"), ["/work/project-9"]);
  assert.ok(!selectVisibleProjects(many, null, "").includes("/work/project-9"));
});

test("filtering is case-insensitive, trimmed, and returns every match", () => {
  assert.deepEqual(selectVisibleProjects(["/work/Alpha", "/work/beta"], null, "  ALP "), ["/work/Alpha"]);
  // project-1, project-10 and project-11 all match, and all three are returned
  // even though only project-1 is inside the cap.
  assert.deepEqual(
    selectVisibleProjects(many, null, "project-1"),
    ["/work/project-1", "/work/project-10", "/work/project-11"],
  );
  assert.deepEqual(selectVisibleProjects(many, null, "nothing"), []);
});

test("the selected project stays visible even when it falls outside the cap", () => {
  const visible = selectVisibleProjects(many, "/work/project-11", "");
  assert.equal(visible.length, 7);
  assert.ok(visible.includes("/work/project-11"));
});

test("a selected project already inside the cap is not duplicated", () => {
  const visible = selectVisibleProjects(many, "/work/project-2", "");
  assert.equal(visible.filter((p) => p === "/work/project-2").length, 1);
  assert.equal(visible.length, 7);
});

test("panel variant renders rows and actions statically for modal hosts", () => {
  const html = renderPicker({ variant: "panel" });
  assert.match(html, /project-picker-panel/);
  assert.match(html, /app-menu/);
  assert.match(html, /Filter projects…/);
  assert.match(html, /project-0/);
  assert.match(html, /Use default directory/);
  assert.match(html, /Open Folder…/);
  assert.ok(!html.includes("Select project…"));
});

test("panel variant omits the filter box while the list fits under the cap", () => {
  const html = renderPicker({ recentProjects: many.slice(0, 3), variant: "panel" });
  assert.ok(!html.includes("Filter projects"));
  assert.match(html, /project-2/);
  assert.match(html, /Open Folder…/);
});

test("block variant keeps its popover closed until triggered", () => {
  const html = renderPicker({ variant: "block" });
  assert.match(html, /Select project…/);
  assert.ok(!html.includes("Open Folder…"));
  assert.ok(!html.includes("project-0"));
});

test("SessionSidebar modal hosts use the panel variant", async () => {
  const sidebar = await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");
  const matches = sidebar.match(/<ProjectPicker[\s\S]*?\/>/g) ?? [];
  assert.ok(matches.length >= 2, "expected both Add project and Continue in project modals");
  for (const snippet of matches) {
    assert.match(snippet, /variant="panel"/);
  }
});

test("the panel's frame reset outranks the shared .app-menu surface", async () => {
  // Both are !important and .app-menu comes later, so one class alone loses.
  const css = await readFile(new URL("../app/native-theme.css", import.meta.url), "utf8");
  assert.match(css, /\.app-menu\.project-picker-panel \{[^}]*border: 0 !important;[^}]*box-shadow: none !important;/);
});

test("both modal hosts use the shared frame, which can be closed and focused", async () => {
  const sidebar = await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");
  assert.equal((sidebar.match(/<ProjectPickerModal/g) ?? []).length, 2);
  // In the sidebar itself, the phone drawer's transform confines the fixed overlay.
  assert.equal((sidebar.match(/&& createPortal\(\s*<ProjectPickerModal/g) ?? []).length, 2);
  const { ProjectPickerModal } = await jiti.import("./ProjectPickerModal.tsx");
  const html = renderToStaticMarkup(React.createElement(I18nProvider, null,
    React.createElement(ProjectPickerModal, { title: "Add project", onClose() {} }, "list")));
  assert.match(html, /role="dialog" aria-modal="true" aria-label="Add project" tabindex="-1"/);
  assert.match(html, /<button type="button" class="config-close-button"[^>]*aria-label="Close"/);
});
