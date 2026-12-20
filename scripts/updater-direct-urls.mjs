#!/usr/bin/env node
// Points a release's latest.json at the plain download links.
//   node scripts/updater-direct-urls.mjs <latest.json> <assets.json> <owner/repo> <tag>
// assets.json is `gh release view <tag> --json assets`.
//
// tauri-action writes api.github.com asset URLs, which count against GitHub's
// anonymous limit of 60 requests an hour per IP, so an update behind a shared
// proxy fails with 403 (#358). Release download links have no such limit. They
// are built from the tag, because a draft's own links change once it is published.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export function withDirectUrls(manifest, assets, repository, tag) {
  const base = `https://github.com/${repository}/releases/download/${tag}/`;
  const names = new Map(assets.map((asset) => [asset.apiUrl, asset.name]));
  const published = new Set(assets.map((asset) => base + encodeURIComponent(asset.name)));
  const entries = Object.entries(manifest.platforms ?? {});
  if (entries.length === 0) throw new Error("latest.json lists no platforms");
  const platforms = Object.fromEntries(entries.map(([platform, entry]) => {
    const name = names.get(entry.url);
    const url = name ? base + encodeURIComponent(name) : entry.url;
    if (!published.has(url)) throw new Error(`${platform}: ${entry.url} is not an asset of ${tag}`);
    return [platform, { ...entry, url }];
  }));
  return { ...manifest, platforms };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [manifestPath, assetsPath, repository, tag] = process.argv.slice(2);
  if (!manifestPath || !assetsPath || !repository || !tag) {
    console.error("usage: updater-direct-urls.mjs <latest.json> <assets.json> <owner/repo> <tag>");
    process.exit(2);
  }
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const { assets } = JSON.parse(await readFile(assetsPath, "utf8"));
  const updated = withDirectUrls(manifest, assets, repository, tag);
  await writeFile(manifestPath, `${JSON.stringify(updated, null, 2)}\n`);
  for (const [platform, { url }] of Object.entries(updated.platforms)) console.log(`${platform} -> ${url}`);
}
