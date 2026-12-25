import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { switchSdkToBundle } from "../scripts/sdk-bundle.mjs";
import { exportSessionHtml, findPiCli } from "./session-export.ts";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const installedSdk = join(rootDir, "node_modules", "@earendil-works", "pi-coding-agent");

function scratchDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-session-export-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // The CLI reads its agent dir at startup; keep it off the user's own.
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(dir, "agent");
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  });
  return dir;
}

function writeSession(dir) {
  const timestamp = "2026-01-01T00:00:00.000Z";
  const entries = [
    { type: "session", version: 3, id: "export-test-session", timestamp, cwd: dir },
    { type: "message", id: "aaaaaaaa", parentId: null, timestamp, message: { role: "user", content: "hello export", timestamp: 0 } },
  ];
  const path = join(dir, "session.jsonl");
  writeFileSync(path, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  return path;
}

async function assertExports(dir, packageDirs) {
  const outputPath = join(dir, "out.html");
  await exportSessionHtml(writeSession(dir), outputPath, packageDirs);
  const html = readFileSync(outputPath, "utf8");
  assert.match(html, /^<!DOCTYPE html>/i);
  // The template embeds the session as base64 JSON.
  const data = html.match(/<script id="session-data"[^>]*>([^<]+)<\/script>/)?.[1];
  assert.ok(data, "the page embeds its session data");
  const session = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
  assert.equal(session.header.id, "export-test-session");
  assert.equal(session.entries[0].message.content, "hello export");
}

test("exports a session with the installed SDK", async (t) => {
  await assertExports(scratchDir(t));
});

// 0.9.4 to 0.9.6 answered "Cannot find module .../dist/config.js" here: the
// export still looked for files the desktop payload no longer ships.
test("exports a session with the pruned SDK the desktop app ships", async (t) => {
  const dir = scratchDir(t);
  const packageDir = join(dir, "pi-coding-agent");
  cpSync(join(installedSdk, "dist"), join(packageDir, "dist"), { recursive: true });
  cpSync(join(installedSdk, "package.json"), join(packageDir, "package.json"));
  switchSdkToBundle(packageDir);
  await assertExports(dir, [packageDir]);
});

test("prefers the bundled CLI, falls back to the unbundled one, and reports none", async (t) => {
  const dir = scratchDir(t);
  assert.equal(findPiCli([dir]), null);
  await assert.rejects(exportSessionHtml("in.jsonl", "out.html", [dir]), /pi CLI not found/);

  const unbundled = join(dir, "dist", "cli.js");
  mkdirSync(join(dir, "dist", "bundle"), { recursive: true });
  writeFileSync(unbundled, "");
  assert.equal(findPiCli([join(dir, "missing"), dir]), unbundled);

  const bundled = join(dir, "dist", "bundle", "cli.js");
  writeFileSync(bundled, "");
  assert.equal(findPiCli([dir]), bundled);
});
