// Aggregation behind `npm run telemetry:report` (scripts/telemetry-report.mjs):
// the receiver's JSONL lines (telemetry-server/) in, the report's numbers out.
// Pure functions, so scripts/telemetry-report.test.mjs can pin every figure.

/** A day counts an install as active when it opened the app or sent a prompt. */
export const ACTIVE_KEYS = ["ui.app.open", "cmd.prompt"];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseReportLines(text) {
  const reports = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const report = JSON.parse(line);
      if (report && typeof report.installId === "string" && Array.isArray(report.days)) reports.push(report);
    } catch {
      // A torn last line (the receiver was writing) is skipped, not fatal.
    }
  }
  return reports;
}

export function addDays(day, delta) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function topFrame(stack) {
  return typeof stack === "string" ? stack.split("\n", 1)[0] : "";
}

/**
 * One record per install and day. A day sent twice (the app retries when an
 * answer is lost) is the same data, so counters merge by max, not by sum.
 */
export function collectInstallDays(reports) {
  const byKey = new Map();
  for (const report of reports) {
    for (const entry of report.days) {
      if (!entry || typeof entry.day !== "string" || !DAY.test(entry.day)) continue;
      const key = `${report.installId}|${entry.day}`;
      let record = byKey.get(key);
      if (!record) {
        record = {
          installId: report.installId,
          day: entry.day,
          appVersion: report.appVersion ?? "",
          platform: report.platform ?? "",
          arch: report.arch ?? "",
          channel: report.channel ?? "",
          receivedAt: report.receivedAt ?? "",
          usage: {},
          errors: new Map(),
        };
        byKey.set(key, record);
      } else if ((report.receivedAt ?? "") > record.receivedAt) {
        Object.assign(record, {
          appVersion: report.appVersion ?? record.appVersion,
          platform: report.platform ?? record.platform,
          arch: report.arch ?? record.arch,
          channel: report.channel ?? record.channel,
          receivedAt: report.receivedAt,
        });
      }
      for (const [name, value] of Object.entries(entry.usage ?? {})) {
        if (typeof value === "number" && value > 0) record.usage[name] = Math.max(record.usage[name] ?? 0, value);
      }
      for (const error of Array.isArray(entry.errors) ? entry.errors : []) {
        if (!error || typeof error !== "object") continue;
        const errorKey = [error.source, error.kind, error.message, topFrame(error.stack), error.appVersion].join("\u0000");
        const previous = record.errors.get(errorKey);
        if (!previous || (error.count ?? 1) > (previous.count ?? 1)) record.errors.set(errorKey, error);
      }
    }
  }
  return [...byKey.values()];
}

function isActive(record) {
  return ACTIVE_KEYS.some((key) => (record.usage[key] ?? 0) > 0);
}

function share(part, whole) {
  return whole > 0 ? part / whole : 0;
}

function countBy(records, pick) {
  const counts = new Map();
  for (const record of records) {
    const value = pick(record) || "unknown";
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const total = records.length;
  return [...counts.entries()]
    .map(([name, installs]) => ({ name, installs, share: share(installs, total) }))
    .sort((a, b) => b.installs - a.installs || a.name.localeCompare(b.name));
}

/**
 * Everything the report shows for the `windowDays` days ending at `endDay`
 * (default: the newest day in the data, since a day arrives after it ends).
 */
export function buildReportModel(reports, { windowDays = 30, endDay } = {}) {
  const records = collectInstallDays(reports);
  const allDays = records.map((record) => record.day).sort();
  const end = endDay ?? allDays.at(-1) ?? null;
  if (!end) {
    return { empty: true, windowDays, startDay: null, endDay: null, generatedAt: new Date().toISOString() };
  }
  const start = addDays(end, -(windowDays - 1));
  const inWindow = records.filter((record) => record.day >= start && record.day <= end);

  const firstSeen = new Map();
  for (const record of records) {
    const seen = firstSeen.get(record.installId);
    if (!seen || record.day < seen) firstSeen.set(record.installId, record.day);
  }

  const activeByDay = new Map();
  for (const record of inWindow) {
    if (!isActive(record)) continue;
    if (!activeByDay.has(record.day)) activeByDay.set(record.day, new Set());
    activeByDay.get(record.day).add(record.installId);
  }
  const newByDay = new Map();
  for (const day of firstSeen.values()) newByDay.set(day, (newByDay.get(day) ?? 0) + 1);

  const series = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    series.push({ day, dau: activeByDay.get(day)?.size ?? 0, newInstalls: newByDay.get(day) ?? 0 });
  }

  const activeIn = (from) => new Set(
    inWindow.filter((record) => record.day >= from && isActive(record)).map((record) => record.installId),
  );
  const last7 = activeIn(addDays(end, -6));
  const windowActive = activeIn(start);
  const last7Series = series.slice(-7);

  // Features over the window: how many active installs used each, and how often.
  const featureUses = new Map();
  const featureInstalls = new Map();
  for (const record of inWindow) {
    for (const [name, value] of Object.entries(record.usage)) {
      featureUses.set(name, (featureUses.get(name) ?? 0) + value);
      if (!featureInstalls.has(name)) featureInstalls.set(name, new Set());
      featureInstalls.get(name).add(record.installId);
    }
  }
  const features = [...featureUses.keys()]
    .map((name) => {
      const installs = featureInstalls.get(name).size;
      return {
        name,
        installs,
        uses: featureUses.get(name),
        share: share(installs, windowActive.size),
        usesPerInstall: share(featureUses.get(name), installs),
      };
    })
    .sort((a, b) => b.installs - a.installs || b.uses - a.uses || a.name.localeCompare(b.name));

  // What the installs active in the last 7 days run, from each one's newest day.
  const latestRecord = new Map();
  for (const record of inWindow) {
    if (!last7.has(record.installId)) continue;
    const previous = latestRecord.get(record.installId);
    if (!previous || record.day > previous.day) latestRecord.set(record.installId, record);
  }
  const current = [...latestRecord.values()];

  // Errors over the window, merged across installs.
  const errorGroups = new Map();
  for (const record of inWindow) {
    for (const error of record.errors.values()) {
      const key = [error.source, error.kind, error.message, topFrame(error.stack)].join("\u0000");
      let group = errorGroups.get(key);
      if (!group) {
        group = {
          source: error.source ?? "",
          kind: error.kind ?? "Error",
          message: error.message ?? "",
          where: error.where ?? "",
          stack: error.stack ?? "",
          times: 0,
          installs: new Set(),
          versions: new Set(),
          lastDay: record.day,
        };
        errorGroups.set(key, group);
      }
      group.times += typeof error.count === "number" && error.count > 0 ? error.count : 1;
      group.installs.add(record.installId);
      // Without its own version (apps up to 0.9.7), an error is only known to be
      // no newer than the version that sent it.
      if (error.appVersion) group.versions.add(error.appVersion);
      else if (record.appVersion) group.versions.add(`≤${record.appVersion}`);
      if (record.day > group.lastDay) group.lastDay = record.day;
    }
  }
  const errors = [...errorGroups.values()]
    .map((group) => ({
      ...group,
      installs: group.installs.size,
      versions: [...group.versions].sort(),
    }))
    .sort((a, b) => b.installs - a.installs || b.times - a.times || b.lastDay.localeCompare(a.lastDay));
  const errorInstalls7 = new Set(
    inWindow.filter((record) => record.day >= addDays(end, -6) && record.errors.size > 0).map((record) => record.installId),
  );

  return {
    empty: false,
    generatedAt: new Date().toISOString(),
    windowDays,
    startDay: start,
    endDay: end,
    kpis: {
      latestDau: series.at(-1).dau,
      avgDau7: last7Series.reduce((sum, point) => sum + point.dau, 0) / last7Series.length,
      wau: last7.size,
      windowActive: windowActive.size,
      totalInstalls: firstSeen.size,
      newInstalls7: last7Series.reduce((sum, point) => sum + point.newInstalls, 0),
      errorInstalls7: errorInstalls7.size,
    },
    series,
    features,
    versions: countBy(current, (record) => record.appVersion),
    platforms: countBy(current, (record) => [record.platform, record.arch].filter(Boolean).join(" ")),
    channels: countBy(current, (record) => record.channel),
    errors,
  };
}
