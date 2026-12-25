import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

// Next skips proxy.ts (password gate, Host/Origin checks) for requests whose
// `x-prerender-revalidate` header equals the build's previewModeId, and the
// packaged app ships that id in `.next-desktop/prerender-manifest.json`. The
// launcher strips the header and gives Next fresh secrets on every start, without
// touching the installed files.

const SHIPPED = {
  previewModeId: "0".repeat(32),
  previewModeSigningKey: "1".repeat(64),
  previewModeEncryptionKey: "2".repeat(64),
};

async function stageLauncher(t, serverSource, manifest) {
  const dir = await mkdtemp(join(os.tmpdir(), "pi-launcher-preview-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyFile(join(rootDir, "desktop", "server-launcher.cjs"), join(dir, "desktop-server.cjs"));
  await writeFile(join(dir, "server.js"), serverSource);
  if (manifest !== undefined) {
    await mkdir(join(dir, ".next-desktop", "server"), { recursive: true });
    await writeFile(join(dir, ".next-desktop", "server", "preview-props.json"), JSON.stringify(SHIPPED));
    await writeFile(
      join(dir, ".next-desktop", "prerender-manifest.json"),
      typeof manifest === "string" ? manifest : JSON.stringify(manifest),
    );
  }
  return dir;
}

function runLauncher(dir) {
  return spawnSync(process.execPath, [join(dir, "desktop-server.cjs")], {
    env: { ...process.env, PI_WEB_PARENT_PID: String(process.pid) },
    encoding: "utf8",
    timeout: 15_000,
  });
}

// Next's own readers, on the paths Next uses: loadManifest() and fs/promises.
const readingServer = `
const path = require("node:path");
const { loadManifest } = require(${JSON.stringify(join(rootDir, "node_modules/next/dist/server/load-manifest.external.js"))});
const promises = require("fs/promises");
const manifestPath = path.join(__dirname, ".next-desktop", "prerender-manifest.json");
const propsPath = path.join(__dirname, ".next-desktop", "server", "preview-props.json");
(async () => {
  const esm = await import("node:fs");
  process.stdout.write(JSON.stringify({
    manifest: loadManifest(manifestPath),
    props: [
      loadManifest(propsPath),
      JSON.parse(await promises.readFile(propsPath, "utf8")),
      JSON.parse(await promises.readFile(propsPath)),
      JSON.parse(esm.readFileSync(propsPath, { encoding: "utf8" })),
    ],
    other: require("node:fs").readFileSync(path.join(__dirname, "other.txt"), "utf8"),
  }));
  process.exit(0);
})();
`;

test("Next reads fresh preview secrets on every start and the installed files stay as shipped", async (t) => {
  const manifest = { version: 4, routes: { "/": {} }, preview: { ...SHIPPED } };
  const dir = await stageLauncher(t, readingServer, manifest);
  await writeFile(join(dir, "other.txt"), "kept");
  const files = [join(dir, ".next-desktop", "prerender-manifest.json"), join(dir, ".next-desktop", "server", "preview-props.json")];
  const shipped = await Promise.all(files.map((file) => readFile(file, "utf8")));

  const seen = [];
  for (let run = 0; run < 2; run += 1) {
    const result = runLauncher(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /could not rotate/);
    // The launcher stamps each line with the time.
    const read = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
    assert.deepEqual(read.manifest.routes, manifest.routes, "the rest of the manifest is kept");
    assert.equal(read.manifest.version, 4);
    assert.equal(read.other, "kept", "other files are read from disk");
    const { preview } = read.manifest;
    assert.match(preview.previewModeId, /^[0-9a-f]{32}$/);
    assert.match(preview.previewModeSigningKey, /^[0-9a-f]{64}$/);
    assert.match(preview.previewModeEncryptionKey, /^[0-9a-f]{64}$/);
    for (const [key, value] of Object.entries(SHIPPED)) {
      assert.notEqual(preview[key], value, `${key} is no longer the shipped value`);
    }
    // The copy the running server reads (Next 16.4+), whichever way it reads it.
    for (const props of read.props) assert.deepEqual(props, preview);
    seen.push(preview.previewModeId);
  }
  assert.notEqual(seen[0], seen[1], "each start gets its own id");
  assert.deepEqual(await Promise.all(files.map((file) => readFile(file, "utf8"))), shipped);
});

test("the launcher strips the revalidate headers from every request, after the timing hook unwraps too", async (t) => {
  const server = `
const http = require("node:http");
const server = http.createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(request.headers));
});
server.listen(0, "127.0.0.1", async () => {
  const { port } = server.address();
  const get = () => new Promise((resolve, reject) => {
    http.get({
      host: "127.0.0.1",
      port,
      path: "/",
      headers: {
        "x-prerender-revalidate": ${JSON.stringify(SHIPPED.previewModeId)},
        "x-prerender-revalidate-if-generated": "1",
        "x-kept": "yes",
      },
    }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve(JSON.parse(body)));
    }).on("error", reject);
  });
  // The first request is also the one the startup-timing hook unwraps on.
  const results = [await get(), await get(), await get()];
  process.stdout.write(JSON.stringify(results));
  process.exit(0);
});
`;
  const dir = await stageLauncher(t, server, { preview: { ...SHIPPED } });
  const result = runLauncher(dir);
  assert.equal(result.status, 0, result.stderr);
  const jsonStart = result.stdout.indexOf("[");
  const results = JSON.parse(result.stdout.slice(jsonStart));
  assert.equal(results.length, 3);
  for (const headers of results) {
    assert.equal(headers["x-prerender-revalidate"], undefined);
    assert.equal(headers["x-prerender-revalidate-if-generated"], undefined);
    assert.equal(headers["x-kept"], "yes", "other headers are left alone");
  }
});

test("a manifest the launcher cannot rotate is reported and the server still starts", async (t) => {
  const dir = await stageLauncher(t, `console.log("server started"); process.exit(0);\n`, "{ not json");
  const result = runLauncher(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /\[Pi Agent\] could not rotate preview-mode secrets/);
  assert.match(result.stdout, /server started/);
});

test("a build without a prerender manifest starts quietly", async (t) => {
  const dir = await stageLauncher(t, `console.log("server started"); process.exit(0);\n`);
  const result = runLauncher(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /could not rotate/);
  assert.match(result.stdout, /server started/);
});
