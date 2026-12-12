# Spike: desktop server on pi's bundled SDK (#299)

Not for merge. Measures whether shipping `@earendil-works/pi-coding-agent/dist/bundle/`
in the desktop payload cuts the files opened at startup (Windows antivirus scans each).

- `to-bundle.mjs` rewrites a staged server (`npm run desktop:prepare` output) so the SDK
  resolves to `dist/bundle/index.js`; a real change belongs in `scripts/prepare-desktop.mjs`.
- `startup-bench.mjs` + `count-hook.cjs` time identity/page/sessions and count loaded modules;
  `analyze-mods.mjs` groups them by package. `bench-final.txt` holds the macOS numbers.
- `compare.mjs` / `sse.mjs` diff API responses and SSE events between two staged servers.

Result (macOS, pi 1.9.1): modules loaded at startup 2154 -> 842, no wall-time change on Mac;
e2e 19/19 with the bundle lookup in `lib/pi-sdk-internals.ts`. Open: llama's
`createLlamaProvider` is not exported by the bundle, Windows unmeasured, desktop:verify not run.
`E2E_SERVER_DIR=<staged server dir>` makes `e2e/run.mjs` run a staged desktop server.
