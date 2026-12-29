import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const store = await jiti.import("./store.ts");
const uploader = await jiti.import("./uploader.ts");

// The report is what leaves the computer. Its shape is pinned here so a new
// field cannot be added without this test (and README's "What is sent" list)
// changing with it.
const REPORT_KEYS = ["appVersion", "arch", "channel", "days", "installId", "platform", "schema"];
const DAY_KEYS = ["day", "errors", "usage"];
const ERROR_KEYS = ["appVersion", "count", "firstAt", "kind", "lastAt", "message", "source", "stack", "where"];

function seed() {
  const dir = mkdtempSync(join(tmpdir(), "pi-telemetry-report-"));
  const paths = { path: join(dir, "pi-web", "telemetry.json"), settingsPath: join(dir, "pi-web", "settings.json") };
  const file = store.emptyTelemetryFile();
  store.addUsage(file, "2026-12-01", "cmd.prompt", 3);
  store.addSanitizedError(file, "2026-12-01", {
    source: "server",
    kind: "TypeError",
    message: "x is undefined",
    stack: "at a (<app>/lib/a.ts:1:1)",
    where: "/api/agent/[id]",
    appVersion: "0.9.6",
  });
  store.addUsage(file, "2026-12-02", "page.tasks");
  mkdirSync(dirname(paths.path), { recursive: true });
  writeFileSync(paths.path, JSON.stringify(file));
  store.resetTelemetryRuntime(paths);
  return file;
}

test("the report carries exactly the documented fields", () => {
  const file = seed();
  const report = uploader.buildTelemetryReport("2026-12-03", {});
  assert.ok(report);
  assert.deepEqual(Object.keys(report).sort(), REPORT_KEYS);
  assert.equal(report.schema, uploader.TELEMETRY_SCHEMA_VERSION);
  assert.equal(report.installId, file.installId);
  assert.equal(report.channel, "web");
  assert.equal(report.days.length, 2);
  for (const day of report.days) {
    assert.deepEqual(Object.keys(day).sort(), DAY_KEYS);
    for (const error of day.errors) {
      for (const key of Object.keys(error)) {
        assert.ok(ERROR_KEYS.includes(key), `unexpected error field ${key}`);
      }
    }
  }
  assert.deepEqual(Object.keys(report.days[0].errors[0]).sort(), ERROR_KEYS);
  assert.equal(report.days[0].errors[0].appVersion, "0.9.6", "the version it happened in, not the one sending it");
  assert.deepEqual(report.days[0].usage, { "cmd.prompt": 3 });
});

test("today is never in the report, and nothing finished means no report", () => {
  seed();
  const report = uploader.buildTelemetryReport("2026-12-02", {});
  assert.deepEqual(report?.days.map((day) => day.day), ["2026-12-01"]);
  assert.equal(uploader.buildTelemetryReport("2026-12-01", {}), null);
});
