import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  SDK_BUNDLE_ENTRY,
  SDK_BUNDLE_KEEP,
  SDK_BUNDLE_PATH_ENTRIES,
  missingRelativeImports,
  relativeImports,
  switchSdkToBundle,
} from "./sdk-bundle.mjs";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const installedSdk = join(rootDir, "node_modules", "@earendil-works", "pi-coding-agent");

function stagedCopy(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-sdk-bundle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const packageDir = join(dir, "pi-coding-agent");
  cpSync(join(installedSdk, "dist"), join(packageDir, "dist"), { recursive: true });
  cpSync(join(installedSdk, "package.json"), join(packageDir, "package.json"));
  return packageDir;
}

test("the installed SDK ships the bundle and every path the packaged server keeps", () => {
  assert.ok(existsSync(join(installedSdk, SDK_BUNDLE_ENTRY)), `${SDK_BUNDLE_ENTRY} is missing`);
  for (const kept of SDK_BUNDLE_KEEP) assert.ok(existsSync(join(installedSdk, "dist", kept)), `dist/${kept} is missing`);
  // pi-web loads provider.js because the bundle does not export it; once it
  // does, load it from the bundle and drop extensions/llama from the keep list.
  const bundleIndex = readFileSync(join(installedSdk, SDK_BUNDLE_ENTRY), "utf8");
  assert.doesNotMatch(bundleIndex, /\bcreateLlamaProvider\b/, "the bundle now exports createLlamaProvider: stop keeping dist/extensions/llama");
});

test("switches the staged SDK to its bundle and keeps what loads by path", (t) => {
  const packageDir = stagedCopy(t);
  const { removed } = switchSdkToBundle(packageDir);
  assert.ok(removed > 500, `only ${removed} unbundled files were dropped`);

  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  assert.equal(manifest.exports["."].import, SDK_BUNDLE_ENTRY);
  assert.equal(manifest.main, SDK_BUNDLE_ENTRY, "a CJS require reaches the bundle (#299)");
  assert.equal(manifest.types, undefined, "no declaration path to a pruned file");
  assert.equal(manifest.exports["."].types, undefined, "no declaration path to a pruned file");
  assert.equal(manifest.exports["./rpc-entry"]?.import, "./dist/bundle/rpc-entry.js", "other subpaths are kept");
  // Every path the manifest still names must survive the prune.
  for (const target of [manifest.main, ...Object.values(manifest.exports).flatMap((entry) => Object.values(entry))]) {
    assert.ok(existsSync(join(packageDir, target)), `package.json names missing ${target}`);
  }

  for (const kept of SDK_BUNDLE_KEEP) assert.ok(existsSync(join(packageDir, "dist", kept)), `dist/${kept} was pruned`);
  assert.ok(existsSync(join(packageDir, "dist", "bundle", "chunks", "codemode-worker.js")), "the codemode worker ships");
  assert.equal(existsSync(join(packageDir, "dist", "index.js")), false, "the unbundled entry is gone");
  assert.equal(existsSync(join(packageDir, "dist", "extensions", "mcp")), false, "unbundled MCP files are gone");
  assert.deepEqual(missingRelativeImports(join(packageDir, "dist"), SDK_BUNDLE_PATH_ENTRIES), []);
});

test("refuses before touching anything when the bundle is missing", (t) => {
  const packageDir = stagedCopy(t);
  rmSync(join(packageDir, "dist", "bundle"), { recursive: true });
  const before = readFileSync(join(packageDir, "package.json"), "utf8");
  assert.throws(() => switchSdkToBundle(packageDir), /no \.\/dist\/bundle\/index\.js/);
  assert.equal(readFileSync(join(packageDir, "package.json"), "utf8"), before);
  assert.ok(existsSync(join(packageDir, "dist", "index.js")));
});

test("fails when a kept entry imports a file the prune removed", (t) => {
  const packageDir = stagedCopy(t);
  const provider = join(packageDir, "dist", "extensions", "llama", "provider.js");
  writeFileSync(provider, `import "../../core/sdk.js";\n${readFileSync(provider, "utf8")}`);
  assert.throws(() => switchSdkToBundle(packageDir), /lost files pi-web loads by path: core\/sdk\.js/);
});

test("finds static, side-effect and literal dynamic relative imports", () => {
  const source = [
    'import { a } from "./a.js";',
    'import "../b.js";',
    'export { c } from "./c.js";',
    'const d = await import("./d.js");',
    'import e from "pkg";',
  ].join("\n");
  assert.deepEqual(relativeImports(source).sort(), ["../b.js", "./a.js", "./c.js", "./d.js"]);
});
