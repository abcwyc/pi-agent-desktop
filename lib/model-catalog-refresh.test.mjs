import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const {
  isModelNetworkDisabled,
  modelCatalogSignature,
  refreshModelCatalogs,
} = await jiti.import("./model-catalog-refresh.ts");

function model(provider, id, name = id) {
  return { provider, id, name };
}

test("catalog signature ignores the order models are listed in", () => {
  const first = modelCatalogSignature([
    model("kimi-coding", "k3"),
    model("kimi-coding", "K2.8-preview"),
  ]);
  const second = modelCatalogSignature([
    model("kimi-coding", "K2.8-preview"),
    model("kimi-coding", "k3"),
  ]);

  assert.equal(first, second);
});

test("catalog signature moves when a model is added, renamed, or changes provider", () => {
  const baseline = modelCatalogSignature([model("kimi-coding", "k3")]);

  assert.notEqual(
    modelCatalogSignature([model("kimi-coding", "k3"), model("kimi-coding", "K2.8-preview")]),
    baseline,
  );
  assert.notEqual(modelCatalogSignature([model("kimi-coding", "k3", "Kimi K3")]), baseline);
  assert.notEqual(modelCatalogSignature([model("moonshotai", "k3")]), baseline);
});

test("catalog signature does not confuse a provider/id split with a model id", () => {
  assert.notEqual(
    modelCatalogSignature([model("stepfun", "Step-5-Preview")]),
    modelCatalogSignature([model("commandcode", "stepfun/Step-5-Preview")]),
  );
});

test("PI_OFFLINE keeps its pi meaning: any value, empty included, disables the network", () => {
  const previous = process.env.PI_OFFLINE;
  try {
    delete process.env.PI_OFFLINE;
    assert.equal(isModelNetworkDisabled(), false);
    process.env.PI_OFFLINE = "";
    assert.equal(isModelNetworkDisabled(), true);
    process.env.PI_OFFLINE = "0";
    assert.equal(isModelNetworkDisabled(), true);
  } finally {
    if (previous === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = previous;
  }
});

test("an offline refresh says so instead of building a runtime", async () => {
  const previous = process.env.PI_OFFLINE;
  process.env.PI_OFFLINE = "1";
  try {
    assert.deepEqual(await refreshModelCatalogs(), {
      completed: false,
      changed: false,
      reason: "offline",
    });
  } finally {
    if (previous === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = previous;
  }
});

// The network pass runs only when the user presses "Refresh catalog" (and when
// they save a llama.cpp router, whose catalog is the router itself): a save or a
// list must never wait on a slow provider catalog.
const { readdirSync, readFileSync } = await import("node:fs");
const { join } = await import("node:path");

function appSources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : appSources(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.") ? [path] : [];
  });
}

/** Every `.refresh({ ... })` call whose options do not keep the network off. */
function networkRefreshCalls(source) {
  const calls = [];
  for (const match of source.matchAll(/\.refresh\(\{/g)) {
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < source.length; end += 1) {
      if (source[end] === "{") depth += 1;
      else if (source[end] === "}" && --depth === 0) break;
    }
    const options = source.slice(match.index, end + 1);
    if (!/allowNetwork:\s*false/.test(options)) calls.push(options);
  }
  // A bare refresh() on a model runtime takes the SDK's default, which is the network.
  for (const match of source.matchAll(/\b\w*[Rr]untime\w*(?:\.\w+)*\.refresh\(\s*\)/g)) calls.push(match[0]);
  return calls;
}

test("only the Refresh catalog route and the llama.cpp save start a network catalog pass", () => {
  const files = ["app", "lib", "components", "hooks"].flatMap(appSources);
  const importers = files.filter((path) => /refreshModelCatalogs|shareModelCatalogRefresh/.test(readFileSync(path, "utf8")))
    .filter((path) => path !== join("lib", "model-catalog-refresh.ts"))
    .sort();
  assert.deepEqual(importers, [
    join("app", "api", "auth", "api-key", "[provider]", "route.ts"),
    join("app", "api", "models", "refresh", "route.ts"),
  ], "start a network catalog refresh only from the Refresh catalog button's route");
  const apiKeyRoute = readFileSync(join("app", "api", "auth", "api-key", "[provider]", "route.ts"), "utf8");
  assert.match(apiKeyRoute, /if \(llama\) \{\s*const catalog = await refreshModelCatalogs\(/);

  const offenders = files
    .filter((path) => path !== join("lib", "model-catalog-refresh.ts"))
    .flatMap((path) => networkRefreshCalls(readFileSync(path, "utf8")).map((call) => `${path}: ${call}`));
  assert.deepEqual(offenders, [], "pass allowNetwork: false; only lib/model-catalog-refresh.ts may reach the network");
});

test("the refresh-call scanner sees a refresh that would reach the network", () => {
  assert.equal(networkRefreshCalls("await runtime.refresh({ providers: [id] });").length, 1);
  assert.equal(networkRefreshCalls("await this.inner.modelRuntime.refresh();").length, 1);
  assert.equal(networkRefreshCalls("await runtime.refresh({ allowNetwork: false, signal: { a: 1 } });").length, 0);
  assert.equal(networkRefreshCalls("enabledModels.refresh();").length, 0);
});
