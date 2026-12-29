import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTelemetryServer, normalizeReport, MAX_BODY_BYTES } from "./server.mjs";

const report = {
  schema: 1,
  installId: "3B241101-E2BB-4255-8CAF-4136C566A962",
  appVersion: "0.9.1",
  platform: "darwin",
  arch: "arm64",
  channel: "desktop",
  extra: "dropped",
  days: [{
    day: "2026-12-11",
    usage: { "cmd.prompt": 3, "Bad Name": 1, "cmd.fork": -2 },
    errors: [{ source: "server", kind: "TypeError", message: "m", appVersion: "0.9.0", count: 2, ip: "1.2.3.4" }, { source: "other" }],
  }],
};

test("normalizeReport keeps the known shape and drops the rest", () => {
  const normalized = normalizeReport(report);
  assert.equal(normalized.installId, "3b241101-e2bb-4255-8caf-4136c566a962");
  assert.equal("extra" in normalized, false);
  assert.deepEqual(normalized.days[0].usage, { "cmd.prompt": 3 });
  assert.equal(normalized.days[0].errors.length, 1);
  assert.equal(normalized.days[0].errors[0].appVersion, "0.9.0");
  assert.equal("ip" in normalized.days[0].errors[0], false);
  assert.equal(normalizeReport({ ...report, schema: 2 }), null);
  assert.equal(normalizeReport({ ...report, installId: "x" }), null);
  assert.equal(normalizeReport({ ...report, days: [] }), null);
  assert.equal(normalizeReport({ ...report, days: [{ day: "yesterday" }] }), null);
});

test("stores one line per report, without the client address", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "pi-telemetry-server-"));
  const server = createTelemetryServer({ dataDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 200);

  const post = (body, type = "application/json") => fetch(`${base}/v1/report`, {
    method: "POST",
    headers: { "Content-Type": type, "X-Forwarded-For": "203.0.113.9" },
    body,
  });
  assert.equal((await post(JSON.stringify(report))).status, 204);
  assert.equal((await post(JSON.stringify({ nope: 1 }))).status, 400);
  assert.equal((await post("{", "application/json")).status, 400);
  assert.equal((await post(JSON.stringify(report), "text/plain")).status, 415);
  assert.equal((await post("x".repeat(MAX_BODY_BYTES + 10))).status, 413);
  assert.equal((await fetch(`${base}/v1/report`)).status, 405);

  const files = readdirSync(dataDir);
  assert.equal(files.length, 1);
  const lines = readFileSync(join(dataDir, files[0]), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes("203.0.113.9"));
  assert.ok(!lines[0].includes("127.0.0.1"));
  assert.equal(JSON.parse(lines[0]).days[0].usage["cmd.prompt"], 3);
});
