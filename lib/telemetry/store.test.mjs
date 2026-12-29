import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const store = await jiti.import("./store.ts");
const settings = await jiti.import("./settings.ts");
const branding = await jiti.import("../branding.ts");
const uploader = await jiti.import("./uploader.ts");

// The runner marks its children with NODE_TEST_CONTEXT, which turns telemetry
// off so other tests never write to the real agent directory. These tests use
// their own files, so they turn it back on.
delete process.env.NODE_TEST_CONTEXT;
delete process.env.CI;
delete process.env.DO_NOT_TRACK;
delete process.env.PI_WEB_TELEMETRY;

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "pi-telemetry-"));
  const paths = { path: join(dir, "pi-web", "telemetry.json"), settingsPath: join(dir, "pi-web", "settings.json") };
  store.resetTelemetryRuntime(paths);
  return paths;
}

test("the environment turns it off and wins over the switch", () => {
  assert.equal(settings.telemetryForcedOffReason({}), null);
  assert.equal(settings.telemetryForcedOffReason({ DO_NOT_TRACK: "1" }), "do-not-track");
  assert.equal(settings.telemetryForcedOffReason({ DO_NOT_TRACK: "0" }), null);
  assert.equal(settings.telemetryForcedOffReason({ PI_WEB_TELEMETRY: "0" }), "env");
  assert.equal(settings.telemetryForcedOffReason({ CI: "true" }), "ci");
  assert.equal(settings.telemetryForcedOffReason({ NODE_TEST_CONTEXT: "child-v8" }), "test");
  const { settingsPath } = fresh();
  assert.equal(settings.isTelemetryEnabled(settingsPath, {}), true, "on by default");
  assert.equal(settings.isTelemetryEnabled(settingsPath, { DO_NOT_TRACK: "1" }), false);
  mkdirSync(join(settingsPath, ".."), { recursive: true });
  writeFileSync(settingsPath, "{not json");
  assert.equal(settings.readTelemetrySwitch(settingsPath), true, "an unreadable file keeps the default");
  writeFileSync(settingsPath, JSON.stringify({ artifactsPrompt: false }));
  assert.equal(settings.writeTelemetrySwitch(false, settingsPath), false);
  assert.equal(settings.isTelemetryEnabled(settingsPath, {}), false);
});

test("counts per day, caps keys, and merges repeated errors", () => {
  const file = store.emptyTelemetryFile();
  assert.equal(store.addUsage(file, "2026-12-01", "cmd.prompt"), true);
  store.addUsage(file, "2026-12-01", "cmd.prompt", 2);
  assert.equal(store.addUsage(file, "2026-12-01", "Not A Name"), false);
  assert.deepEqual(file.days["2026-12-01"].usage, { "cmd.prompt": 3 });
  for (let i = 0; i < store.MAX_USAGE_KEYS_PER_DAY + 5; i += 1) store.addUsage(file, "2026-12-02", `k${i}`);
  assert.equal(Object.keys(file.days["2026-12-02"].usage).length, store.MAX_USAGE_KEYS_PER_DAY);

  const error = { source: "server", kind: "TypeError", message: "x is undefined", stack: "at a (<app>/lib/a.ts:1:1)" };
  store.addSanitizedError(file, "2026-12-01", error);
  store.addSanitizedError(file, "2026-12-01", error);
  store.addSanitizedError(file, "2026-12-01", { ...error, stack: "at b (<app>/lib/b.ts:2:2)" });
  assert.equal(file.days["2026-12-01"].errors.length, 2);
  assert.equal(file.days["2026-12-01"].errors[0].count, 2);
  // An update during the day: the new version's errors are counted apart.
  store.addSanitizedError(file, "2026-12-01", { ...error, appVersion: "9.9.9" });
  assert.deepEqual(file.days["2026-12-01"].errors.map((item) => [item.appVersion, item.count]), [[undefined, 2], [undefined, 1], ["9.9.9", 1]]);
});

test("a stored file is read back defensively", () => {
  const parsed = store.parseTelemetryFile({
    installId: "not-a-uuid",
    days: { "2026-12-01": { usage: { "cmd.prompt": 2, "bad name": 1, "cmd.fork": -1 }, errors: [{ nope: true }] }, junk: {} },
  });
  assert.match(parsed.installId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(parsed.days, { "2026-12-01": { usage: { "cmd.prompt": 2 }, errors: [] } });
  const days = {};
  for (let i = 1; i <= 20; i += 1) days[`2026-11-${String(i).padStart(2, "0")}`] = { usage: { a: 1 }, errors: [] };
  const many = store.parseTelemetryFile({ days });
  store.pruneDays(many);
  assert.equal(Object.keys(many.days).length, store.MAX_KEPT_DAYS);
  assert.equal(Object.keys(many.days).sort()[0], "2026-11-07");
});

test("a stored error keeps only the fields a record has", () => {
  const parsed = store.parseTelemetryFile({
    days: {
      "2026-12-01": {
        usage: {},
        errors: [{
          source: "server", kind: "TypeError", message: "boom", count: 2,
          firstAt: "2026-12-01T00:00:00.000Z", lastAt: "2026-12-01T01:00:00.000Z",
          prompt: "the user's prompt", cwd: "/Users/me/secret-project",
        }],
      },
    },
  });
  assert.deepEqual(Object.keys(parsed.days["2026-12-01"].errors[0]).sort(),
    ["count", "firstAt", "kind", "lastAt", "message", "source"]);
});

test("a stored error keeps its own version, and only a well-formed one", () => {
  const error = { source: "server", kind: "Error", message: "m", count: 1, firstAt: "", lastAt: "" };
  const parsed = store.parseTelemetryFile({
    days: { "2026-12-01": { usage: {}, errors: [{ ...error, appVersion: "0.9.6" }, { ...error, appVersion: "/Users/me/x" }] } },
  });
  assert.deepEqual(parsed.days["2026-12-01"].errors.map((item) => item.appVersion), ["0.9.6", undefined]);
});

test("recordError scrubs before keeping, and nothing is kept while off", () => {
  const paths = fresh();
  store.recordError({ source: "client", kind: "Error", message: `open ${process.env.HOME}/private/diary.txt failed\nsecond line` });
  store.recordUsage("cmd.prompt");
  store.flushTelemetry();
  const saved = JSON.parse(readFileSync(paths.path, "utf8"));
  const day = saved.days[store.localDayKey()];
  assert.equal(day.usage["cmd.prompt"], 1);
  assert.equal(day.errors[0].message, "open <path> failed");
  assert.equal(day.errors[0].appVersion, branding.APP_VERSION);

  settings.writeTelemetrySwitch(false, paths.settingsPath);
  store.forgetTelemetryEnabledCache();
  store.clearPendingTelemetry();
  store.recordUsage("cmd.prompt");
  store.flushTelemetry();
  const after = JSON.parse(readFileSync(paths.path, "utf8"));
  assert.deepEqual(after.days, {});
  assert.equal(after.installId, saved.installId, "the install id stays");
});

test("the uploader sends finished days only, and forgets them once accepted", async () => {
  const paths = fresh();
  mkdirSync(join(paths.path, ".."), { recursive: true });
  const installId = "3b241101-e2bb-4255-8caf-4136c566a962";
  writeFileSync(paths.path, JSON.stringify({
    version: 1,
    installId,
    days: {
      "2020-01-01": { usage: { "cmd.prompt": 4 }, errors: [] },
      "2020-01-02": { usage: {}, errors: [] },
      [store.localDayKey()]: { usage: { "cmd.prompt": 1 }, errors: [] },
    },
  }));
  const sent = [];
  const fail = async () => new Response(null, { status: 503 });
  const ok = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  const env = { PI_WEB_TELEMETRY_URL: "http://127.0.0.1:9/v1/report" };

  assert.equal(await uploader.sendPendingTelemetry(fail, env), false);
  assert.ok(store.loadTelemetryFile().days["2020-01-01"], "kept after a failed send");

  assert.equal(await uploader.sendPendingTelemetry(ok, env), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "http://127.0.0.1:9/v1/report");
  assert.equal(sent[0].body.installId, installId);
  assert.deepEqual(sent[0].body.days.map((day) => day.day), ["2020-01-01"], "today and empty days are not sent");
  assert.equal(sent[0].body.channel, "web");
  const left = store.loadTelemetryFile().days;
  assert.deepEqual(Object.keys(left), [store.localDayKey()]);
  assert.ok(existsSync(paths.path));
});

test("only https receivers, or plain http on this computer", () => {
  assert.equal(uploader.telemetryUrl({}), uploader.DEFAULT_TELEMETRY_URL);
  assert.equal(uploader.telemetryUrl({ PI_WEB_TELEMETRY_URL: "http://example.com/x" }), null);
  assert.equal(uploader.telemetryUrl({ PI_WEB_TELEMETRY_URL: "http://localhost:8788/v1/report" }), "http://localhost:8788/v1/report");
  assert.equal(uploader.telemetryUrl({ PI_WEB_TELEMETRY_URL: "not a url" }), null);
});
