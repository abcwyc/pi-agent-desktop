import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { LOCALE_OPTIONS, loadLocale, loadedMessages } = await jiti.import("./lazy-locales.ts");

test("a language loads when asked for, with the messages the checks run on", async () => {
  assert.deepEqual(Object.keys(loadedMessages), ["en"]);
  const { getLocalePlugin, getSupportedLocales } = await jiti.import("./registry.ts");
  assert.deepEqual(LOCALE_OPTIONS.map((option) => option.id), getSupportedLocales());
  for (const { id, label } of LOCALE_OPTIONS) {
    await Promise.all([loadLocale(id), loadLocale(id)]);
    assert.equal(label, getLocalePlugin(id).label);
    assert.deepEqual(loadedMessages[id], getLocalePlugin(id).messages);
  }
});

test("nothing in the page pulls every language into the first load", () => {
  const root = new URL("../../", import.meta.url);
  const importers = [];
  for (const dir of ["app", "components", "hooks", "lib"]) {
    for (const entry of readdirSync(new URL(`${dir}/`, root), { recursive: true })) {
      const file = `${dir}/${entry.replaceAll("\\", "/")}`;
      if (!/\.tsx?$/.test(file)) continue;
      const source = readFileSync(new URL(file, root), "utf8");
      if (/from "[^"]*(?:i18n\/registry|\.\/registry|locale-plugins|fork-messages\/zh-)/.test(source)) importers.push(file);
    }
  }
  assert.deepEqual(importers.sort(), ["lib/i18n/locale-plugins.ts", "lib/i18n/registry.ts"]);
});

test("Settings and the Artifacts page stay out of the first load", () => {
  const shell = readFileSync(new URL("../../components/AppShell.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(shell, /^import .*from "\.\/(?:SettingsPanel|artifacts\/ArtifactsView)";/m);
  assert.match(shell, /dynamic\(\(\) => import\("\.\/artifacts\/ArtifactsView"\)/);
  const lazy = readFileSync(new URL("../../components/LazySettingsPanel.tsx", import.meta.url), "utf8");
  assert.match(lazy, /^import type \{ SettingsPanel as SettingsComponent \} from "\.\/SettingsPanel";/m);
});
