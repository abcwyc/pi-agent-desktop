// The packaged server runs pi's own single-file build of the SDK
// (`dist/bundle/`, built in pi's `bundled-node` mode: only Node built-ins stay
// external, and extensions reach the SDK, pi-ai and typebox through its virtual
// modules, as in the pi binary). Loading the unbundled `dist/` opened about two
// thousand module files at startup, and a Windows virus scanner checks each one
// it opens, which is most of the tens of seconds in #299.
//
// The staged package keeps only what still loads by file path:
//  - `bundle/`: the SDK itself, its chunks and its worker files, and the CLI
//    lib/session-export.ts runs to export a session as HTML.
//  - `modes/interactive/theme` and `core/export-html`: getThemesDir() and
//    getExportTemplateDir() read them from `dist/` even in the bundle, and
//    lib/extension-ui-theme.ts imports theme/system-theme.js.
//  - `modes/interactive/assets`: read through getPackageDir().
//  - `extensions/llama`: the bundle does not export createLlamaProvider, so
//    lib/pi-sdk-internals.ts loads provider.js from here.
// lib/pi-sdk-internals.ts finds the MCP internals in the bundle's chunks.
//
// PI_DESKTOP_UNBUNDLED_SDK=1 skips this and ships the unbundled SDK as before.

import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export const SDK_BUNDLE_ENTRY = "./dist/bundle/index.js";

/** `dist/` subpaths the bundled SDK, or pi-web, still loads by file path. */
export const SDK_BUNDLE_KEEP = [
  "bundle",
  "modes/interactive/theme",
  "modes/interactive/assets",
  "core/export-html",
  "extensions/llama",
];

/** Files pi-web imports or runs by path from a bundled SDK; their relative imports must survive the prune. */
export const SDK_BUNDLE_PATH_ENTRIES = [
  "bundle/cli.js",
  "extensions/llama/provider.js",
  "modes/interactive/theme/system-theme.js",
];

function countFiles(path) {
  if (!statSync(path).isDirectory()) return 1;
  return readdirSync(path).reduce((sum, name) => sum + countFiles(join(path, name)), 0);
}

/** Relative specifiers a module imports statically or dynamically with a literal. */
export function relativeImports(source) {
  const specifiers = new Set();
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g;
  for (const [, specifier] of source.matchAll(pattern)) specifiers.add(specifier);
  return [...specifiers];
}

/** Every relative import reachable from `entries` (under `distDir`) that is missing on disk. */
export function missingRelativeImports(distDir, entries) {
  const missing = [];
  const seen = new Set();
  const queue = entries.map((entry) => join(distDir, entry));
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!existsSync(file)) {
      missing.push(relative(distDir, file).split(sep).join("/"));
      continue;
    }
    for (const specifier of relativeImports(readFileSync(file, "utf8"))) {
      queue.push(resolve(dirname(file), specifier));
    }
  }
  return missing;
}

/**
 * Point a staged `@earendil-works/pi-coding-agent` at its bundle and delete the
 * unbundled `dist/` files nothing loads any more. Throws, before deleting
 * anything, when the bundle or a kept path is missing, and after pruning when a
 * kept entry's relative imports no longer resolve.
 */
export function switchSdkToBundle(packageDir) {
  const distDir = join(packageDir, "dist");
  const manifestPath = join(packageDir, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const root = manifest.exports?.["."];
  if (!root || typeof root !== "object" || typeof root.import !== "string") {
    throw new Error(`${manifestPath}: exports["."].import is not a path; cannot switch the SDK to its bundle`);
  }
  if (!existsSync(join(packageDir, SDK_BUNDLE_ENTRY))) {
    throw new Error(`${packageDir} has no ${SDK_BUNDLE_ENTRY}; pi stopped shipping its bundle`);
  }
  for (const kept of SDK_BUNDLE_KEEP) {
    if (!existsSync(join(distDir, kept))) throw new Error(`${packageDir} has no dist/${kept}`);
  }

  // `main` and the type declarations would name files the prune deletes: a CJS
  // require or a type lookup must reach the bundle or find nothing, never a
  // missing file. The staged server is plain JS, so it needs no types.
  manifest.exports["."] = { ...root, import: SDK_BUNDLE_ENTRY };
  delete manifest.exports["."].types;
  manifest.main = SDK_BUNDLE_ENTRY;
  delete manifest.types;
  delete manifest.typings;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  let removed = 0;
  const prune = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const rel = relative(distDir, path).split(sep).join("/");
      if (SDK_BUNDLE_KEEP.includes(rel)) continue;
      if (SDK_BUNDLE_KEEP.some((kept) => kept.startsWith(`${rel}/`))) {
        prune(path);
        continue;
      }
      removed += countFiles(path);
      rmSync(path, { recursive: true, force: true });
    }
  };
  prune(distDir);

  const missing = missingRelativeImports(distDir, SDK_BUNDLE_PATH_ENTRIES);
  if (missing.length > 0) {
    throw new Error(`the bundled SDK lost files pi-web loads by path: ${missing.join(", ")}`);
  }
  return { removed };
}
