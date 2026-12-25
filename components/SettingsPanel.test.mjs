import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const panelSource = (await readFile(new URL("./SettingsPanel.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const appearanceSource = (await readFile(new URL("./AppearanceSettings.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const cssSource = (await readFile(new URL("../app/settings.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const nativeThemeSource = (await readFile(new URL("../app/native-theme.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const globalCssSource = (await readFile(new URL("../app/globals.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const shellSource = (await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const sidebarSource = (await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const themeSource = (await readFile(new URL("../hooks/useTheme.ts", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const themeOptionsSource = (await readFile(new URL("../lib/theme.ts", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const { createJiti } = await import("jiti");
const jiti = createJiti(import.meta.url);
const { englishMessages: enMessages, forkLocalePlugins } = await jiti.import("../lib/i18n/locale-plugins.ts");
const zhMessages = Object.fromEntries(forkLocalePlugins.map(({ id, messages }) => [id, messages]))["zh-CN"];
const loginSource = (await readFile(new URL("../app/login/page.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const stackedDialogSource = (await readFile(new URL("../lib/stacked-dialog.ts", import.meta.url), "utf8")).replace(/\r\n/g, "\n");

test("opens one settings panel from a single sidebar settings entry", () => {
  assert.match(shellSource, /<SettingsPanel/);
  assert.match(shellSource, /initialSection=\{settingsSection\}/);
  assert.match(shellSource, /translate\("common\.settings"\)/);
  assert.match(shellSource, /onClick=\{openSettingsAtLastSection\}/);
  assert.match(shellSource, /aria-haspopup="dialog"/);
  assert.doesNotMatch(shellSource, /SettingsEntryMenu|toggleSettingsMenu/);
  assert.doesNotMatch(shellSource, /\["models", translate\("common\.models"\)\]/);
  assert.doesNotMatch(shellSource, /\["plugins", translate\("common\.plugins"\)\]/);
  assert.doesNotMatch(shellSource, /setModelsConfigOpen|setSkillsConfigOpen|setAgentsConfigOpen|setPluginsConfigOpen/);
});

test("keeps every requested configuration surface inside the settings panel", () => {
  for (const section of ["general", "appearance", "models", "skills", "agents", "plugins", "mcp"]) {
    assert.match(panelSource, new RegExp(`id: "${section}"`));
  }
  for (const component of ["ModelsConfig", "SkillsConfig", "AgentsConfig", "PluginsConfig", "McpConfig"]) {
    assert.match(panelSource, new RegExp(`<${component} embedded`));
  }
});

test("keeps one settings surface per concern — no desktop tab duplicating General", () => {
  // The old Desktop tab repeated General's language and theme pickers; its app
  // info moved to the top of General and its desktop-only switches ride along
  // in a self-hiding section, so the tab itself must stay gone.
  assert.doesNotMatch(panelSource, /id: "desktop"/);
  assert.match(panelSource, /<AppUpdatesSection onBusyChange=/);
  assert.match(panelSource, /<DesktopAppSection \/>/);
  assert.match(panelSource, /settings-general-about/);
  assert.match(panelSource, /PRODUCT_NAME/);
});

test("uses a browser-appropriate tagline outside the Tauri desktop shell", () => {
  assert.match(panelSource, /isTauriDesktop\(\) \? "appSettings\.tagline" : "appSettings\.webTagline"/);
  assert.ok(enMessages["appSettings.webTagline"]);
  assert.doesNotMatch(enMessages["appSettings.webTagline"], /desktop app/i);
  assert.ok(zhMessages["appSettings.webTagline"]);
  assert.doesNotMatch(zhMessages["appSettings.webTagline"], /桌面\s*App/i);
});

test("Settings › MCP works without a project, and only project sections fall back to General", () => {
  // Mounted with or without a cwd, and remounted when the project changes.
  assert.match(panelSource, /\{sectionHost\("mcp", <McpConfig embedded key=\{cwd \?\? ""\} cwd=\{cwd\} [^\n]*onClose=\{onClose\} \/>\)\}/);
  assert.doesNotMatch(panelSource, /cwd && sectionHost\("mcp"/);
  // Which sections need a project is decided once, in settings-navigation.
  assert.match(panelSource, /requiresProject: settingsSectionRequiresProject\(item\.id\)/);
  assert.match(panelSource, /const sectionRequiresProject = settingsSectionRequiresProject\(section\);/);
  assert.match(panelSource, /if \(cwd \|\| !sectionRequiresProject\) return;/);
  assert.doesNotMatch(panelSource, /section !== "skills" && section !== "agents"/);
  assert.doesNotMatch(shellSource, /section !== "models"/);
  // Its own glyph, not the Plugins fallback.
  assert.match(panelSource, /if \(section === "mcp"\) return <svg \{\.\.\.common\}>/);
  for (const messages of [enMessages, zhMessages]) {
    assert.equal(messages["settings.mcp"], "MCP");
  }
});

test("restores the settings section and each list detail selection", async () => {
  assert.match(panelSource, /setLastSettingsSection\(initialSection\)/);
  assert.match(panelSource, /setLastSettingsSection\(nextSection\)/);
  for (const name of ["ModelsConfig", "SkillsConfig", "AgentsConfig", "PluginsConfig", "McpConfig"]) {
    assert.match(
      ((await readFile(new URL(`./${name}.tsx`, import.meta.url), "utf8")).replace(/\r\n/g, "\n")).replace(/\r\n/g, "\n"),
      /getLastSettingsSelection/,
    );
  }
});

test("keeps visited settings sections mounted and contains nested Escape handling", async () => {
  const modelsSource = ((await readFile(new URL("./ModelsConfig.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n")).replace(/\r\n/g, "\n");
  assert.match(panelSource, /mountedSections\.has\(id\)/);
  // A phone hides every section on its list of sections (P1).
  assert.match(panelSource, /hidden=\{section !== id \|\| phone\.level === "home"\}/);
  // Settings closes on an Escape nothing nearer handled (lib/stacked-dialog.test.mjs pins the phases).
  assert.match(panelSource, /useEffect\(\(\) => listenForPanelEscape\(document, \(\) => \{ if \(!busy\) onClose\(\); \}\), \[onClose, busy\]\);/);
  assert.doesNotMatch(panelSource, /addEventListener\("keydown"/);
  // An Escape that cancels an IME composition is the input method's, not a request to close.
  assert.match(stackedDialogSource, /if \(event\.key !== "Escape" \|\| event\.defaultPrevented \|\| cancelsComposition\(event\)\) return;/);
  assert.match(modelsSource, /e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*onClose\(\);/);
});

test("focus moves into Settings as it opens and back to its opener as it closes", () => {
  // Left on the composer a bare /mcp opened Settings from, Escape stopped a running agent
  // and Settings stayed open (lib/stacked-dialog.test.mjs runs focusModalPanel()).
  assert.match(panelSource, /const dialogRef = useRef<HTMLDivElement>\(null\);\n\s*useLayoutEffect\(\(\) => focusModalPanel\(document, dialogRef\.current, \{\n\s*restoreTextEntry: !window\.matchMedia\?\.\("\(pointer: coarse\)"\)\.matches,\n\s*\}\), \[\]\);/);
  assert.match(panelSource, /<div\n\s*ref=\{dialogRef\}\n\s*role="dialog"\n\s*aria-modal="true"\n\s*aria-label=\{t\("settings\.title"\)\}\n\s*tabIndex=\{-1\}/);
  // The dialog element is not a control: no focus ring around the whole page.
  assert.match(cssSource, /\.settings-dialog-backdrop:focus \{\n\s*outline: none;\n\}/);
});

test("Settings › MCP offers Trust through the page's trust dialog, which opens above Settings", () => {
  // AppShell owns trust: its status and its dialog opener go through SettingsPanel to McpConfig.
  assert.match(shellSource, /<SettingsPanel[\s\S]*?projectTrust=\{projectTrust\}\n\s*onOpenTrustDialog=\{openProjectTrustDialog\}[\s\S]*?\/>/);
  assert.match(panelSource, /<McpConfig embedded key=\{cwd \?\? ""\} cwd=\{cwd\} trust=\{projectTrust\} onTrustProject=\{onOpenTrustDialog\} onProjectTrustChanged=\{onProjectTrustChanged\} onClose=\{onClose\} \/>/);
  // The banner and Settings open the same dialog, for the same folder Settings shows.
  assert.match(shellSource, /const openProjectTrustDialog = useCallback\(\(\) => \{\n\s*setProjectTrustError\(null\);\n\s*setProjectTrustDialogOpen\(true\);\n\s*\}, \[\]\);/);
  assert.match(shellSource, /onClick=\{openProjectTrustDialog\}/);
  assert.match(shellSource, /<SettingsPanel\n\s*cwd=\{projectTrustCwd\}/);
  assert.match(shellSource, /<ProjectTrustDialog\n\s*cwd=\{projectTrustCwd\}/);
  // Rendered after Settings and stacked above it.
  assert.ok(shellSource.indexOf("<ProjectTrustDialog") > shellSource.indexOf("<SettingsPanel"));
  const zIndex = (selector) => Number(cssSource.match(new RegExp(`\\${selector} \\{[^}]*z-index: (\\d+);`))?.[1]);
  assert.ok(zIndex(".project-trust-backdrop") > zIndex(".settings-dialog-backdrop"));
  // Escape there closes only the dialog: ProjectTrustDialog.test.mjs and lib/stacked-dialog.test.mjs.
});

test("an Add in Settings › MCP hands the folder's new trust to the page, which every section reloads on", () => {
  // Adding a project server writes .pi/mcp.json (the folder now requires trust) and may trust a
  // fresh folder in the same step; the page takes that status only for the folder Settings shows.
  assert.match(shellSource, /<SettingsPanel[\s\S]*?onProjectTrustChanged=\{handleProjectTrustChanged\}[\s\S]*?\/>/);
  assert.match(shellSource, /const handleProjectTrustChanged = useCallback\(\(cwd: string, status: ProjectTrustStatus\) => \{\n\s*if \(cwd === projectTrustCwd\) setProjectTrust\(status\);\n\s*\}, \[projectTrustCwd\]\);/);
  // Nothing was rebuilt on the server, so the chat keeps its session key.
  const handler = shellSource.slice(shellSource.indexOf("const handleProjectTrustChanged"), shellSource.indexOf("}, [projectTrustCwd]);", shellSource.indexOf("const handleProjectTrustChanged")));
  assert.doesNotMatch(handler, /setSessionKey|setModelsRefreshKey/);
});

test("trusting from Settings › MCP reloads, in place, the other mounted sections whose answer depends on trust", async () => {
  // Visited sections stay mounted (hidden), so each one that reads trust takes the page's
  // status. Still keyed by cwd alone: a remount would drop an install under way or a draft.
  for (const name of ["SkillsConfig", "AgentsConfig", "PluginsConfig"]) {
    assert.match(panelSource, new RegExp(`<${name} embedded key=\\{cwd\\} cwd=\\{cwd\\}[^\\n]*? trust=\\{projectTrust\\} `), name);
  }
  const read = async (name) => ((await readFile(new URL(`./${name}.tsx`, import.meta.url), "utf8")).replace(/\r\n/g, "\n")).replace(/\r\n/g, "\n");
  const [skills, plugins, agents] = await Promise.all(["SkillsConfig", "PluginsConfig", "AgentsConfig"].map(read));
  // Skills and Plugins report "not loaded" and disable the Project scope from the trust at load
  // time: a new decision loads the list again, keeping the selection and update checks; the
  // first load stays the cwd effect's.
  for (const [src, load] of [[skills, "loadSkills"], [plugins, "loadPlugins"]]) {
    assert.match(src, new RegExp(
      "const trustKey = projectTrustReloadKey\\(trust\\);\\n\\s*const loadedTrustKeyRef = useRef\\(trustKey\\);\\n\\s*useEffect\\(\\(\\) => \\{\\n"
      + "\\s*if \\(loadedTrustKeyRef\\.current === trustKey\\) return;\\n\\s*loadedTrustKeyRef\\.current = trustKey;\\n"
      + `\\s*void ${load}\\(\\);\\n\\s*\\}, \\[trustKey, ${load}\\]\\);`,
    ), load);
  }
  // Agents: only the model list (GET /api/models leaves out an untrusted project's extensions).
  assert.match(agents, /const response = await fetch\(`\/api\/models\?cwd=\$\{encodeURIComponent\(cwd\)\}`[\s\S]*?\}, \[cwd, trustKey\]\);/);
  // Models reads models.json, auth and enabledModels, none of which follows trust.
  // Its other props open the provider picker from the composer and link the Code mode note of "Classifier & image models" to Settings › MCP.
  assert.match(panelSource, /sectionHost\("models", <ModelsConfig embedded cwd=\{cwd\} addProviderOnOpen=\{addProviderOnOpen\} onClose=\{onClose\} onOpenMcp=\{\(\) => activateSection\("mcp"\)\} \/>\)/);
});

test("offers light, dark and system theme selection with native radios", () => {
  for (const preference of ["light", "dark", "auto"]) {
    assert.match(themeOptionsSource, new RegExp(`id: "${preference}"`));
  }
  // The tinted palettes were removed; a stored one must fall back to system.
  for (const removed of ["mist", "rose", "pine"]) {
    assert.doesNotMatch(themeOptionsSource, new RegExp(`id: "${removed}"`));
  }
  assert.match(panelSource, /sectionHost\("appearance", <AppearanceSettings \/>\)/);
  assert.doesNotMatch(panelSource, /THEME_OPTIONS\.map/);
  assert.match(appearanceSource, /THEME_OPTIONS\.map/);
  assert.match(appearanceSource, /type="radio"/);
  assert.match(appearanceSource, /setThemePreference\(option\.id\)/);
  assert.match(themeSource, /const setThemePreference = useCallback/);
});

test("keeps language selection in General settings", () => {
  assert.match(panelSource, /t\("common\.language"\)/);
  assert.match(panelSource, /className="settings-language-options"/);
  assert.match(panelSource, /setLocale\(plugin\.id/);
});

test("groups chat display controls together without row backgrounds", () => {
  const chatSection = panelSource.slice(
    panelSource.indexOf('{t("settings.chat")}'),
    panelSource.indexOf("{shellSettings?.isWindows"),
  );

  assert.doesNotMatch(appearanceSource, /settings-chat-content/);
  assert.match(chatSection, /className="settings-chat-options"/);
  // The fork's diffViewMode and process-thinking choices ride in the same
  // group after the merged send-mode radio (thinking, width, font, quote,
  // completion sound, send mode, diff view, thinking in working steps). The
  // sound switch moved here from the composer row.
  assert.equal((chatSection.match(/className="settings-chat-option(?: |")/g) ?? []).length, 8);
  assert.equal((chatSection.match(/<ConfigSwitch/g) ?? []).length, 3);
  for (const key of ["thinkingExpandedDefault", "chatContentWidth", "chatContentFontSize", "quoteSelection", "completionSound", "enterSendMode", "enterSendModeEnter", "enterSendModeCtrlEnter"]) {
    assert.match(chatSection, new RegExp(`t\\("settings\\.${key}"\\)`));
  }
  assert.doesNotMatch(panelSource, /ThinkingIcon|settings-thinking-/);
  const chatOptionStyles = cssSource.match(/\.settings-chat-option \{[\s\S]*?\}/)?.[0] ?? "";
  assert.match(chatOptionStyles, /font-size: 12px/);
  assert.doesNotMatch(chatOptionStyles, /background/);
});

test("keeps General free of divider rows", () => {
  assert.match(panelSource, /className="settings-dialog-header"/);
  assert.match(cssSource, /\.settings-dialog-header \{[\s\S]*?display: flex[\s\S]*?align-items: center[\s\S]*?min-height: 50px/);
  assert.doesNotMatch(panelSource, /<section style=\{\{[^}]*borderBottom/);
  assert.doesNotMatch(panelSource, /borderLeft: index > 0/);
});

test("uses top navigation on desktop and a drill-down of full-screen levels on a phone (P1)", () => {
  assert.doesNotMatch(panelSource, /settings-mobile-section-picker/);
  assert.match(panelSource, /className="settings-phone-home"/);
  assert.match(panelSource, /className="settings-phone-back"/);
  assert.match(panelSource, /className="settings-section-tabs"/);
  assert.match(panelSource, /className="settings-section-tab"/);
  assert.match(cssSource, /\.settings-section-tab \{[\s\S]*?width: 96px/);
  assert.match(cssSource, /\.settings-section-icon \{[\s\S]*?flex-shrink: 0/);
  assert.match(cssSource, /\.settings-section-tab::after \{[\s\S]*?width: 24px/);
  assert.match(cssSource, /\.settings-section-tab\[aria-current="page"\]::after/);
  assert.match(cssSource, /\.settings-section-tab:focus-visible:not\(\[aria-current="page"\]\)/);
  assert.match(cssSource, /\.settings-section-tab:focus-visible\[aria-current="page"\][\s\S]*?outline: none/);
  assert.match(cssSource, /@media \(max-width: 640px\)[\s\S]*?\.settings-section-tabs \{[\s\S]*?display: none/);
  // The phone header is upstream's Back | title | close grid; the picker's overrides are gone.
  assert.doesNotMatch(nativeThemeSource, /settings-mobile-section-picker/);
  assert.doesNotMatch(panelSource, /width: isMobile \? "100%" : 188/);
  assert.match(panelSource, /<div ref=\{mainRef\} className="settings-dialog-main">/);
  assert.doesNotMatch(panelSource, /<style>/);
  assert.doesNotMatch(panelSource, /style=\{\{/);
});

test("labels agent profiles as sub-agents", () => {
  assert.equal(enMessages["common.agents"], "Sub-agents");
  assert.equal(enMessages["agents.new"], "New sub-agent");
  assert.equal(zhMessages["common.agents"], "子代理");
  assert.equal(zhMessages["agents.new"], "新建子代理");
});

test("uses the child-session robot glyph for the sub-agents tab", () => {
  const robotGlyph = /<rect x="5" y="7" width="14" height="11" rx="2" \/>\s*<path d="M9 11h\.01M15 11h\.01M9 15h6M12 7V4M10 4h4" \/>/;
  assert.match(panelSource, robotGlyph);
  assert.match(sidebarSource, robotGlyph);
  assert.match(panelSource, /section === "agents"[\s\S]*?className="settings-section-icon is-agent"/);
  assert.match(cssSource, /\.settings-section-icon\.is-agent \{[\s\S]*?transform: scale\(1\.25\)/);
});

test("uses the compact controls glyph for General", () => {
  assert.match(panelSource, /section === "general"[\s\S]*?<path d="M20 7h-9M14 17H5" \/>[\s\S]*?<circle cx="7" cy="7" r="3" \/>[\s\S]*?<circle cx="17" cy="17" r="3" \/>/);
});

test("keeps password authentication to one login field and one settings action", () => {
  assert.equal((loginSource.match(/type="password"/g) ?? []).length, 1);
  assert.doesNotMatch(loginSource, /type="(?:text|email)"/);
  assert.match(loginSource, /autoComplete="current-password"/);
  assert.match(loginSource, /safeLoginDestination\(destination, window\.location\.origin\)/);
  assert.match(panelSource, /fetch\("\/api\/web-auth", \{ method: "DELETE" \}\)/);
  assert.match(panelSource, /t\("auth\.logOut"\)/);
  assert.match(loginSource, /className="web-login-composer"[\s\S]*?type="password"[\s\S]*?<button type="submit"/);
  assert.match(globalCssSource, /\.web-login-composer \{[\s\S]*?display: flex;[\s\S]*?border-radius: 14px/);
});

test("a phone's Settings is full screen: the fork's card sizing stops at the phone breakpoint (P1)", () => {
  assert.match(nativeThemeSource, /@media \(max-width: 640px\) \{\s*\.settings-dialog-backdrop \{\s*background: var\(--bg\);[\s\S]*?\.settings-dialog-surface \{\s*width: 100%;\s*height: 100%;\s*border-radius: 0;/);
});

test("lists the sections in a left pane on every desktop platform, icons only in a narrow window (#227)", () => {
  const pane = nativeThemeSource.match(/@media \(min-width: 641px\) \{\n  \.settings-dialog-surface \{[\s\S]*?\n\}\n/)?.[0] ?? "";
  assert.match(pane, /grid-template-columns: 208px minmax\(0, 1fr\)/);
  assert.match(pane, /\.settings-dialog-header \{\s*display: contents;/);
  assert.match(pane, /\.settings-section-tabs \{[\s\S]*?flex-direction: column;[\s\S]*?overflow-y: auto;/);
  // The layout is no longer keyed to one platform: macOS's header toolbar is gone.
  assert.doesNotMatch(nativeThemeSource, /:root\[data-platform="macos"\] \.settings-section-tabs/);
  assert.match(nativeThemeSource, /@media \(min-width: 641px\) and \(max-width: 899px\) \{\s*\.settings-dialog-surface \{\s*grid-template-columns: 56px minmax\(0, 1fr\);/);
  assert.match(panelSource, /<span className="settings-section-tab-label">\{item\.label\}<\/span>/);
  // General's two columns follow the section's own width, not the viewport's.
  assert.match(nativeThemeSource, /\.settings-section-host \{\s*container: settings-section \/ inline-size;/);
  assert.match(nativeThemeSource, /@container settings-section \(min-width: 760px\) \{\s*\.settings-general \{/);
  assert.doesNotMatch(nativeThemeSource, /@media \(min-width: 880px\) \{\s*\.settings-general \{/);
  // One tab stop; arrow keys, Home and End move within the list.
  assert.match(panelSource, /tabIndex=\{selected \? 0 : -1\}/);
  assert.match(panelSource, /onKeyDown=\{moveSectionFocus\}/);
});

test("no way out of Settings dismisses it while a desktop update installs", () => {
  // The update relaunches the app; closing Settings mid-install left the user with
  // no progress and no error. The guard sits in onClose itself, so the × button,
  // Escape, the backdrop and every embedded panel's Close all go through it.
  const panel = panelSource.slice(panelSource.indexOf("export function SettingsPanel("));
  assert.match(panel, /const onClose = useCallback\(\(\) => \{\s*if \(busy\) return;\s*dropHistory\(\);\s*closeSettings\(\);\s*\}, \[busy, closeSettings, dropHistory\]\);/);
  assert.equal(panel.match(/closeSettings\(/g).length, 1, "close Settings only through onClose");
  assert.match(panel, /onBusyChange=\{setBusy\}/);
  assert.match(panelSource, /<AppUpdatesSection onBusyChange=\{onBusyChange\} \/>/);
});
