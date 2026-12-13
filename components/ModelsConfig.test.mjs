import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  collectModelRenames,
  hasModelCostDraftValue,
  listModelOverrides,
  modelCostToDraft,
  modelOverrideSpecs,
  parseCompleteModelCost,
  providerRuntimeName,
  providerSidebarLabel,
  renameProviderEntry,
  resolveModelSpecHint,
  savedModelIds,
  savedProviderNames,
  serializeHeaderRows,
  setCompatBool,
  setProviderDisplayName,
  trackAddedModels,
  updateHeaderRow,
} = await jiti.import("./models-config-helpers.ts");

const source = (await readFile(new URL("./ModelsConfig.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const cssSource = (await readFile(new URL("../app/settings.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");

test("uses shared sidebar sizing for providers and matching indented model rows", () => {
  const sidebar = source.slice(source.indexOf("<ConfigSidebar>"), source.indexOf("</ConfigSidebar>"));

  assert.match(sidebar, /<ConfigSidebarItem[\s\S]*?active=\{isSelected\}/);
  assert.match(sidebar, /<ConfigSidebarItem[\s\S]*?active=\{isProviderSelected\}/);
  assert.match(sidebar, /className="models-sidebar-indented-item"/);
  assert.match(sidebar, /className="models-sidebar-indented-item models-sidebar-add-item"/);
  assert.match(cssSource, /\.models-sidebar-indented-item \{[\s\S]*?padding-left: 26px/);
});

test("ignores malformed auth provider responses", () => {
  assert.match(
    source,
    /if \(Array\.isArray\(d\.oauthProviders\)\) setOauthProviders\(d\.oauthProviders\)/,
  );
  assert.match(
    source,
    /if \(Array\.isArray\(d\.apiKeyProviders\)\) setApiKeyProviders\(d\.apiKeyProviders\)/,
  );
});

test("custom model config exposes provider-level request headers", () => {
  const providerDetail = source.slice(
    source.indexOf("function ProviderDetail"),
    source.indexOf("// ── ThinkingLevelMap editor"),
  );
  assert.match(providerDetail, /<HeaderListEditor/);
  assert.match(providerDetail, /headers=\{provider\.headers\}/);
  assert.match(providerDetail, /set\("headers", headers\)/);
});

test("custom model config exposes model headers and supportsDeveloperRole compat flag", () => {
  // Model-level headers editor, wired to the model entry.
  assert.match(source, /headers=\{model\.headers\}/);
  assert.match(source, /set\("headers", headers\)/);

  // Model-level compat toggle reads the effective (provider+model) value so
  // hand-edited models.json settings are reflected, while writes stay on the
  // model entry as an explicit per-model override.
  assert.match(source, /effectiveCompat\(provider, model\)\["supportsDeveloperRole"\] !== false/);
  assert.match(source, /setCompatBool\(model, "supportsDeveloperRole", v\)/);
});

test("disabling the developer role writes an explicit false override", () => {
  assert.deepEqual(
    setCompatBool({ compat: { supportsStore: true } }, "supportsDeveloperRole", false),
    { compat: { supportsStore: true, supportsDeveloperRole: false } },
  );
});

test("editing a header preserves row order and stable identities", () => {
  const rows = [
    { id: 10, name: "X-First", value: "one" },
    { id: 11, name: "X-Second", value: "two" },
  ];
  const updated = updateHeaderRow(rows, 10, { name: "X-First-Edited" });

  assert.deepEqual(updated.map(({ id, name }) => ({ id, name })), [
    { id: 10, name: "X-First-Edited" },
    { id: 11, name: "X-Second" },
  ]);
  assert.deepEqual(serializeHeaderRows(updated), {
    "X-First-Edited": "one",
    "X-Second": "two",
  });
});

test("blank header drafts are omitted until they have a name", () => {
  const rows = [
    { id: 1, name: "X-Existing", value: "kept" },
    { id: 2, name: "", value: "draft value" },
  ];

  assert.deepEqual(serializeHeaderRows(rows), { "X-Existing": "kept" });
  assert.deepEqual(
    serializeHeaderRows(updateHeaderRow(rows, 2, { name: "X-Draft" })),
    { "X-Existing": "kept", "X-Draft": "draft value" },
  );
});

test("model cost drafts default blank prices to zero unless all are blank", () => {
  const complete = {
    input: "1.25",
    output: "10",
    cacheRead: "0.125",
    cacheWrite: "0",
  };
  assert.deepEqual(parseCompleteModelCost(complete), {
    input: 1.25,
    output: 10,
    cacheRead: 0.125,
    cacheWrite: 0,
  });
  assert.deepEqual(parseCompleteModelCost({ ...complete, input: "", cacheWrite: "" }), {
    input: 0,
    output: 10,
    cacheRead: 0.125,
    cacheWrite: 0,
  });
  assert.deepEqual(parseCompleteModelCost({ input: "1.25", output: "", cacheRead: "", cacheWrite: "" }), {
    input: 1.25,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  });
  assert.equal(parseCompleteModelCost(modelCostToDraft()), undefined);
  assert.equal(parseCompleteModelCost({ ...complete, output: "not-a-price" }), undefined);
  assert.equal(parseCompleteModelCost({ ...complete, output: "-1" }), undefined);
  assert.equal(hasModelCostDraftValue(modelCostToDraft()), false);
  assert.equal(hasModelCostDraftValue({ ...complete, cacheWrite: "" }), true);
});

test("manual price editing commits completed costs and removes only an all-blank group", () => {
  const modelDetail = source.slice(
    source.indexOf("function ModelDetail"),
    source.indexOf("// ── OAuth detail"),
  );

  assert.match(modelDetail, /const completeCost = parseCompleteModelCost\(nextDraft\)/);
  assert.match(modelDetail, /if \(completeCost\)/);
  assert.match(modelDetail, /delete nextModel\.cost/);
  assert.match(modelDetail, /const nextDraft = \{ \.\.\.costDraftRef\.current, \[key\]: value \}/);
  assert.match(modelDetail, /costDraftRef\.current = nextDraft/);
  assert.match(modelDetail, /costTemplateRef\.current/);
  assert.match(modelDetail, /value=\{costDraft\[key\]\}/);
});

test("model specs keep catalog-filled prices visible outside advanced settings", () => {
  const modelDetail = source.slice(
    source.indexOf("function ModelDetail"),
    source.indexOf("// ── OAuth detail"),
  );
  const specsIndex = modelDetail.indexOf('t("models.modelSpecs")');
  const costIndex = modelDetail.indexOf('t("models.costPerMillion")');
  const advancedIndex = modelDetail.indexOf('t("models.advancedSettings")');

  assert.ok(specsIndex >= 0);
  assert.ok(costIndex > specsIndex);
  assert.ok(advancedIndex > costIndex);
  assert.match(modelDetail, /setCostEditing\(false\)/);
  assert.match(modelDetail, /formatCost\(key\)/);
});

test("per-model settings use one primary divider before advanced settings", () => {
  const modelDetail = source.slice(
    source.indexOf("function ModelDetail"),
    source.indexOf("// ── OAuth detail"),
  );

  assert.equal(
    (modelDetail.match(/borderTop: "var\(--hairline\) solid var\(--border\)"/g) ?? []).length,
    1,
  );
  assert.doesNotMatch(modelDetail, /borderBottom: "var\(--hairline\) solid var\(--border\)"/);
});

test("thinking level overrides keep explicit default, disabled, and custom controls", () => {
  const editor = source.slice(
    source.indexOf("function ThinkingLevelMapEditor"),
    source.indexOf("// ── Model detail"),
  );

  assert.match(editor, /THINKING_LEVELS\.map/);
  assert.match(editor, />\s*Default\s*</);
  assert.match(editor, />\s*Disabled\s*</);
  assert.match(editor, />\s*Custom\s*</);
  assert.match(editor, /state === "omit"/);
  assert.match(editor, /state === "null"/);
  assert.match(editor, /state === "string"/);
});

const draft = (models) => ({ providers: { stepfun: { models: models.map((id) => ({ id })) } } });

test("a model renamed in place is reported with its saved reference", () => {
  const slots = savedModelIds(draft(["aaa", "ddd"]));
  assert.deepEqual(
    collectModelRenames(draft(["aaa", "ddd1"]), slots, new Map()),
    [{ from: "stepfun/ddd", to: "stepfun/ddd1" }],
  );
});

test("a model rename keeps the provider id the settings file still spells", () => {
  const slots = savedModelIds(draft(["aaa", "ddd"]));
  // The panel renamed the provider too, so the slots moved with it.
  const moved = new Map([["house", slots.get("stepfun")]]);
  assert.deepEqual(
    collectModelRenames(
      { providers: { house: { models: [{ id: "aaa" }, { id: "ddd1" }] } } },
      moved,
      new Map([["stepfun", "house"]]),
    ),
    [{ from: "stepfun/ddd", to: "house/ddd1" }],
  );
});

test("added and removed models never look like a rename", () => {
  const slots = savedModelIds(draft(["aaa", "ddd"]));
  trackAddedModels(slots, "stepfun", 1);
  assert.deepEqual(collectModelRenames(draft(["aaa", "ddd", "new"]), slots, new Map()), []);

  const spliced = savedModelIds(draft(["aaa", "ddd"]));
  spliced.get("stepfun").splice(0, 1);
  assert.deepEqual(collectModelRenames(draft(["ddd"]), spliced, new Map()), []);
});

test("a blank id in a half-typed row is not a rename yet", () => {
  const slots = savedModelIds(draft(["aaa", "ddd"]));
  assert.deepEqual(collectModelRenames(draft(["aaa", ""]), slots, new Map()), []);
});

test("a provider added since the last save has no saved slots to compare", () => {
  assert.deepEqual(collectModelRenames(draft(["aaa"]), new Map(), new Map()), []);
});

const tracking = (config) => ({
  savedProviders: new Set(Object.keys(config.providers)),
  renames: new Map(),
  slots: savedModelIds(config),
});

test("renaming a provider keeps its place and moves its rename tracking", () => {
  const config = {
    providers: {
      first: { models: [{ id: "a" }] },
      stepfun: { baseUrl: "https://x", models: [{ id: "aaa" }, { id: "ddd" }] },
      last: {},
    },
  };
  const state = tracking(config);
  const renamed = renameProviderEntry(config, state, "stepfun", "house");

  assert.deepEqual(Object.keys(renamed.providers), ["first", "house", "last"]);
  assert.equal(renamed.providers.house, config.providers.stepfun);
  assert.deepEqual([...state.renames], [["stepfun", "house"]]);
  assert.deepEqual(state.slots.get("house"), ["aaa", "ddd"]);
  assert.equal(state.slots.has("stepfun"), false);
  // Renaming it back cancels the move instead of recording stepfun -> stepfun.
  renameProviderEntry(renamed, state, "house", "stepfun");
  assert.deepEqual([...state.renames], []);
});

test("renaming a provider onto another provider's id changes nothing", () => {
  const config = { providers: { one: { models: [{ id: "a" }] }, two: { models: [{ id: "b" }] } } };
  const state = tracking(config);
  assert.equal(renameProviderEntry(config, state, "one", "two"), null);
  assert.equal(renameProviderEntry(config, state, "gone", "three"), null);
  assert.deepEqual([...state.renames], []);
  assert.deepEqual([...state.slots.keys()], ["one", "two"]);
});

test("a provider added since the last save is renamed without a settings rewrite", () => {
  const config = { providers: { "new-provider": {} } };
  const state = { savedProviders: new Set(), renames: new Map(), slots: new Map() };
  const renamed = renameProviderEntry(config, state, "new-provider", "house");
  assert.deepEqual(Object.keys(renamed.providers), ["house"]);
  assert.deepEqual([...state.renames], []);
});

test("Save applies a provider name typed without pressing Rename", () => {
  const providerDetail = source.slice(
    source.indexOf("function ProviderDetail"),
    source.indexOf("// ── ThinkingLevelMap editor"),
  );
  // The field edits the panel's draft, not state the Save button cannot see.
  assert.doesNotMatch(providerDetail, /useState\(name\)/);
  assert.match(providerDetail, /onChange=\{onEditingNameChange\}/);

  const save = source.slice(
    source.indexOf("const handleSave = useCallback"),
    source.indexOf("const providers = Object.entries(config.providers"),
  );
  assert.match(save, /applyProviderRename\(config, providerNameDraft\.provider, pendingName\)/);
  assert.match(save, /body: JSON\.stringify\(draft\)/);
  assert.match(save, /collectModelRenames\(draft,/);
});

test("model discovery is not gated on a configured base URL", () => {
  const providerDetail = source.slice(
    source.indexOf("function ProviderDetail"),
    source.indexOf("// ── ThinkingLevelMap editor"),
  );
  // pi resolves the endpoint for a provider that only lists models, so an empty
  // Base URL must still let the user fetch the upstream list.
  assert.match(providerDetail, /if \(discoveryState\.phase === "loading"\) return;/);
  assert.match(providerDetail, /disabled=\{discoveryState\.phase === "loading"\}/);
  assert.doesNotMatch(providerDetail, /!provider\.baseUrl\?\.trim\(\)/);
  assert.match(providerDetail, /Leave empty for a built-in provider to use the endpoint pi ships/);
});

test("reads modelOverrides spec values for a model id (#131)", () => {
  const overrides = {
    "gpt-6-astra": { contextWindow: 500000, maxTokens: -1, name: "Astra" },
    broken: "not an object",
  };
  assert.deepEqual(modelOverrideSpecs(overrides, " gpt-6-astra "), { contextWindow: 500000 });
  assert.deepEqual(modelOverrideSpecs(overrides, "other"), {});
  assert.deepEqual(modelOverrideSpecs(undefined, "gpt-6-astra"), {});
  assert.deepEqual(listModelOverrides(overrides).map((entry) => entry.modelId), ["gpt-6-astra"]);
});

test("an override wins over the form value and an empty field names pi's fallback (#131)", () => {
  assert.deepEqual(resolveModelSpecHint("contextWindow", undefined, 500000), { kind: "override", value: 500000, replacesDraft: false });
  assert.deepEqual(resolveModelSpecHint("contextWindow", 200000, 500000), { kind: "override", value: 500000, replacesDraft: true });
  assert.deepEqual(resolveModelSpecHint("contextWindow", undefined, undefined), { kind: "fallback", value: 128000 });
  assert.deepEqual(resolveModelSpecHint("maxTokens", undefined, undefined), { kind: "fallback", value: 16384 });
  assert.deepEqual(resolveModelSpecHint("maxTokens", 8000, undefined), { kind: "own" });
});

test("spec inputs never use a bare number as placeholder (#131)", () => {
  assert.doesNotMatch(source, /placeholder="128000"|placeholder="16384"/);
  assert.match(source, /t\("models\.specNotSet"\)/);
});

test("the provider's Display name sets or removes its models.json name and keeps the rest of the entry", () => {
  const models = [{ id: "m1" }];
  const entry = { baseUrl: "https://api.example.com/v1", api: "openai-completions", apiKey: "KEY", models };

  const named = setProviderDisplayName(entry, "Example API");
  assert.deepEqual(named, { name: "Example API", ...entry });
  assert.deepEqual(Object.keys(named), ["name", "baseUrl", "api", "apiKey", "models"]);
  assert.equal(named.models, models);
  assert.deepEqual(entry, { baseUrl: "https://api.example.com/v1", api: "openai-completions", apiKey: "KEY", models });

  // An existing name keeps its place; typed spaces stay while editing.
  const renamed = setProviderDisplayName({ baseUrl: "u", name: "Old" }, "New ");
  assert.deepEqual(Object.entries(renamed), [["baseUrl", "u"], ["name", "New "]]);

  // Blank input removes the key, so the label falls back to the id.
  for (const blank of ["", "   "]) {
    const cleared = setProviderDisplayName({ name: "5-IKUN-Codex-025", baseUrl: "u", models }, blank);
    assert.deepEqual(cleared, { baseUrl: "u", models });
    assert.equal("name" in cleared, false);
    assert.equal(providerSidebarLabel("3-ikun-plus", cleared), "3-ikun-plus");
  }
  assert.deepEqual(setProviderDisplayName({ baseUrl: "u" }, ""), { baseUrl: "u" });
});

test("a cleared provider name is not brought back by the runtime name pi read from it", () => {
  const saved = savedProviderNames({ providers: {
    "3-ikun-plus": { name: "5-IKUN-Codex-025", baseUrl: "u" },
    plain: { baseUrl: "u" },
    openai: { name: "My OpenAI", baseUrl: "u" },
  } });
  assert.deepEqual([...saved], [["3-ikun-plus", "5-IKUN-Codex-025"], ["openai", "My OpenAI"]]);
  assert.deepEqual([...savedProviderNames({})], []);

  // pi reports the saved name as the runtime name: clearing it falls back to the id.
  const runtime = providerRuntimeName("5-IKUN-Codex-025", saved.get("3-ikun-plus"));
  assert.equal(runtime, undefined);
  assert.equal(providerSidebarLabel("3-ikun-plus", {}, runtime), "3-ikun-plus");
  // A name of the runtime's own (a built-in's, an extension's) still applies.
  assert.equal(providerRuntimeName("OpenAI", saved.get("openai")), "OpenAI");
  assert.equal(providerRuntimeName("TypeSafe", saved.get("typesafe")), "TypeSafe");
  assert.equal(providerRuntimeName(undefined, undefined), undefined);
});

test("every auth change refreshes the OAuth and API-key lists together", () => {
  // A dual-auth provider (anthropic, github-copilot) moves between the lists when
  // its credential changes; refreshing one list alone rendered it twice. Both come
  // from one response, and nothing else writes either list.
  const refresh = source.slice(source.indexOf("const refreshAuthProviders = useCallback"), source.indexOf("useEffect(() => {\n    fetch(\"/api/models-config\")"));
  assert.match(refresh, /fetch\("\/api\/auth\/providers"\)/);
  assert.match(refresh, /setOauthProviders\(d\.oauthProviders\)/);
  assert.match(refresh, /setApiKeyProviders\(d\.apiKeyProviders\)/);
  assert.equal(source.match(/setOauthProviders\(/g).length, 1, "set the OAuth list only inside refreshAuthProviders");
  assert.equal(source.match(/setApiKeyProviders\(/g).length, 1, "set the API-key list only inside refreshAuthProviders");
  // Both detail panes report their sign-in, key save and delete through it.
  assert.match(source, /<OAuthDetail [^>]*onRefresh=\{refreshAuthProviders\}/);
  assert.match(source, /<ApiKeyDetail [^>]*onRefresh=\{refreshAuthProviders\}/);
});
