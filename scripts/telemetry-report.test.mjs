import assert from "node:assert/strict";
import test from "node:test";
import { addDays, buildReportModel, collectInstallDays, parseReportLines } from "./telemetry-report-data.mjs";
import { escapeHtml, featureLabel, niceMax, renderReportHtml } from "./telemetry-report-html.mjs";
import { parseArgs } from "./telemetry-report.mjs";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";

function report(installId, day, usage, { errors = [], appVersion = "0.9.1", receivedAt = `${addDays(day, 1)}T01:00:00Z`, channel = "desktop" } = {}) {
  return { receivedAt, installId, appVersion, platform: "darwin", arch: "arm64", channel, days: [{ day, usage, errors }] };
}

test("lines are parsed leniently: a torn line is skipped", () => {
  const text = `${JSON.stringify(report(A, "2026-12-01", { "cmd.prompt": 1 }))}\n{"torn":\n\n`;
  assert.equal(parseReportLines(text).length, 1);
});

test("a day sent twice is counted once", () => {
  const first = report(A, "2026-12-01", { "cmd.prompt": 3 }, { errors: [{ source: "server", kind: "E", message: "m", count: 2 }] });
  const again = report(A, "2026-12-01", { "cmd.prompt": 3 }, { errors: [{ source: "server", kind: "E", message: "m", count: 2 }], receivedAt: "2026-12-03T00:00:00Z" });
  const records = collectInstallDays([first, again]);
  assert.equal(records.length, 1);
  assert.equal(records[0].usage["cmd.prompt"], 3);
  assert.equal([...records[0].errors.values()][0].count, 2);
});

test("daily actives, new installs, features, versions and errors", () => {
  const reports = [
    report(A, "2026-12-01", { "ui.app.open": 1, "cmd.prompt": 5, "cmd.fork": 1 }, { appVersion: "0.9.0" }),
    report(A, "2026-12-03", { "ui.app.open": 2 }, { appVersion: "0.9.1" }),
    report(B, "2026-12-02", { "cmd.prompt": 2 }, { errors: [{ source: "client", kind: "TypeError", message: "x", stack: "at a (<app>/a.ts:1:1)", count: 3 }] }),
    report(B, "2026-12-03", { "cmd.prompt": 1 }, { errors: [{ source: "client", kind: "TypeError", message: "x", stack: "at a (<app>/a.ts:1:1)", count: 1 }], channel: "web" }),
    // Only a server start: seen (an install) but not active.
    report(C, "2026-12-03", { "app.start": 1 }),
  ];
  const model = buildReportModel(reports, { windowDays: 3 });
  assert.equal(model.endDay, "2026-12-03");
  assert.equal(model.startDay, "2026-12-01");
  assert.deepEqual(model.series, [
    { day: "2026-12-01", dau: 1, newInstalls: 1 },
    { day: "2026-12-02", dau: 1, newInstalls: 1 },
    { day: "2026-12-03", dau: 2, newInstalls: 1 },
  ]);
  assert.equal(model.kpis.latestDau, 2);
  assert.equal(model.kpis.wau, 2);
  assert.equal(model.kpis.totalInstalls, 3);
  assert.equal(model.kpis.errorInstalls7, 1);

  const prompt = model.features.find((feature) => feature.name === "cmd.prompt");
  assert.deepEqual({ installs: prompt.installs, uses: prompt.uses, share: prompt.share }, { installs: 2, uses: 8, share: 1 });
  assert.equal(model.features.find((feature) => feature.name === "cmd.fork").share, 0.5);

  // Each active install counted once, with its newest version and channel.
  assert.deepEqual(model.versions.map(({ name, installs }) => [name, installs]), [["0.9.1", 2]]);
  assert.deepEqual(model.channels.map(({ name, installs }) => [name, installs]).sort(), [["desktop", 1], ["web", 1]]);

  assert.equal(model.errors.length, 1);
  assert.deepEqual({ installs: model.errors[0].installs, times: model.errors[0].times, lastDay: model.errors[0].lastDay }, { installs: 1, times: 4, lastDay: "2026-12-03" });
});

test("an error is shown under the version it happened in, or as no newer than the sender", () => {
  const error = { source: "server", kind: "Error", message: "x", count: 1 };
  const model = buildReportModel([
    report(A, "2026-12-01", {}, { appVersion: "0.9.9", errors: [{ ...error, appVersion: "0.9.8" }, { ...error, appVersion: "0.9.9", count: 2 }] }),
    report(B, "2026-12-01", {}, { appVersion: "0.9.7", errors: [error] }),
  ]);
  assert.equal(model.errors.length, 1);
  assert.equal(model.errors[0].times, 4);
  assert.deepEqual(model.errors[0].versions, ["0.9.8", "0.9.9", "≤0.9.7"]);
});

test("the window fills days without data with zeros", () => {
  const model = buildReportModel([report(A, "2026-12-05", { "cmd.prompt": 1 })], { windowDays: 4 });
  assert.deepEqual(model.series.map((point) => [point.day, point.dau]), [["2026-12-02", 0], ["2026-12-03", 0], ["2026-12-04", 0], ["2026-12-05", 1]]);
});

test("no data renders the empty page", () => {
  const model = buildReportModel([]);
  assert.equal(model.empty, true);
  assert.match(renderReportHtml(model), /还没有收到任何上报数据/);
});

test("report text is escaped, including inside the embedded data", () => {
  const evil = "</script><img src=x onerror=alert(1)>";
  const model = buildReportModel([report(A, "2026-12-01", { "cmd.prompt": 1 }, {
    errors: [{ source: "server", kind: "Error", message: evil, stack: `at ${evil}`, where: evil }],
    appVersion: evil,
  })]);
  const html = renderReportHtml(model);
  assert.ok(!html.includes("<img src=x"), "no raw markup from report text");
  assert.equal(html.match(/<\/script>/g).length, 2, "only the page's own two script tags close");
  assert.equal(escapeHtml(`a"b'<>&`), "a&quot;b&#39;&lt;&gt;&amp;");
});

test("axis tops are round, feature names readable, options strict", () => {
  for (const [value, top] of [[0, 4], [3, 4], [5, 8], [38, 40], [120, 200], [999, 1000]]) assert.equal(niceMax(value), top);
  assert.equal(featureLabel("cmd.prompt"), "发送提示词");
  assert.equal(featureLabel("ui.settings.mcp"), "设置 › mcp");
  assert.equal(featureLabel("something.new"), "something.new");
  assert.deepEqual(parseArgs(["--no-sync", "--days", "90"]), { sync: false, open: true, days: 90 });
  assert.equal(parseArgs(["--days=7", "--no-open"]).days, 7);
  assert.throws(() => parseArgs(["--days", "0"]));
  assert.throws(() => parseArgs(["--bogus"]));
});
