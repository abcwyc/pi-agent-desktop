/**
 * Measure how far this fork has drifted from the pi-web baseline, split by the
 * distinction that actually matters for merge safety:
 *
 *   cosmetic   — inline style objects swapped for classNames, colour tokens.
 *                Produces big diffs, but an upstream edit to the same line
 *                conflicts textually and fails the sync loudly. Safe.
 *   structural — rewritten JSX, new components, logic moved across files.
 *                Merges cleanly while being wrong. This is the real risk.
 *
 * Feeds the `risk` and `structuralDrift` fields in scripts/fork-ownership.json.
 * Re-run it after any significant change to a shared file:
 *
 *   node scripts/measure-fork-drift.mjs [baseline-ref] [--unregistered | --all] [--committed] [--json]
 *
 *   (default)       every fork-modified upstream source file (app/, components/,
 *                   hooks/, lib/, bin/ and root-level *.ts / *.mjs / *.js, tests
 *                   excluded), flagging a recorded risk that no longer matches
 *                   and any file missing from `driftedUpstreamFiles`. Exits 1 on
 *                   either.
 *   --unregistered  only the fork-modified upstream files (any kind, ignored
 *                   ones excluded) that `driftedUpstreamFiles` does not list —
 *                   exactly what the sync gate would report as unregistered
 *                   `medium` overlaps. Exits 1 if a source file is among them.
 *   --all           every fork-modified upstream file, source or not, with its
 *                   registration status. Never fails; it is an inventory.
 *   --committed     diff the baseline against HEAD instead of the working tree.
 *   --json          print the rows as JSON instead of a table.
 *
 * "Fork-modified upstream file" means a path that exists both at the baseline
 * and in the tree and differs between them (`git diff --name-status`, status M)
 * — the same set the sync workflow passes to the classifier as --fork-touched,
 * minus files the fork added (upstream has no copy to change) or deleted
 * (scripts/deleted-upstream-files.test.mjs keeps those out).
 *
 * The baseline defaults to the merge base of HEAD with pi-web-upstream/main,
 * falling back to the commit named in the manifest's `upstreamBaseline`.
 */

import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { readForkOwnership } from "./fork-ownership.mjs";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const git = (...args) =>
  execFileSync("git", args, { cwd: rootDir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

// CSS-ish property names that appear in inline style objects.
const STYLE_PROPS = [
  "display", "flex", "flexDirection", "flexShrink", "gap", "padding", "margin",
  "font", "fontSize", "fontWeight", "fontFamily", "color", "background",
  "backgroundColor", "border", "borderRadius", "width", "height", "minWidth",
  "maxWidth", "minHeight", "maxHeight", "alignItems", "alignSelf", "justifyContent",
  "cursor", "opacity", "position", "top", "left", "right", "bottom", "overflow",
  "overflowX", "overflowY", "transition", "transform", "boxShadow", "lineHeight",
  "letterSpacing", "textAlign", "whiteSpace", "zIndex", "accentColor", "objectFit",
  "pointerEvents", "userSelect", "textOverflow", "borderColor", "borderBottom",
  "borderTop", "borderLeft", "borderRight", "outline", "visibility", "content",
].join("|");

// Each entry is a top-level alternative — keep the `|` joins explicit, since a
// bare concatenation silently turns the alternation into a sequence.
const COSMETIC = new RegExp(
  [
    "className=",
    "style=\\{",
    `^\\s*(?:${STYLE_PROPS})\\s*:`,
    "^\\s*[\"']?#[0-9a-fA-F]{3,8}",
    "var\\(--",
  ].join("|"),
);

/**
 * Source files whose drift is measured and compared with the manifest: code in
 * the upstream source trees and at the repository root (proxy.ts,
 * instrumentation*.ts, next.config.ts, eslint.config.mjs). Tests and fixtures
 * are not: an upstream edit to a test cannot ship a silent behaviour change.
 */
export function isMeasuredPath(path) {
  if (/(?:^|\/)__fixtures__\//.test(path) || /\.test\.[cm]?[jt]sx?$/.test(path)) return false;
  if (/^[^/]+\.(?:[cm]?ts|[cm]?js)$/.test(path)) return true;
  return /^(?:app|components|hooks|lib|bin)\/.*\.(?:tsx?|[cm]?jsx?)$/.test(path);
}

/** Count cosmetic and structural changed lines in a `git diff -U0` text. */
export function classifyDiff(diff) {
  let cosmetic = 0;
  let structural = 0;
  for (const line of diff.split("\n")) {
    if (!/^[+-]/.test(line) || /^(?:\+\+\+|---)/.test(line)) continue;
    const body = line.slice(1);
    if (!body.trim()) continue;
    if (COSMETIC.test(body)) cosmetic += 1;
    else structural += 1;
  }
  return { cosmetic, structural, total: cosmetic + structural };
}

/** True when `path` falls under one of the manifest's security-boundary patterns. */
export function isSecurityBoundary(path, manifest) {
  return (manifest.riskModel?.securityBoundary?.paths ?? []).some((pattern) =>
    pattern.endsWith("/") ? path.startsWith(pattern) : path === pattern,
  );
}

/**
 * The risk a file must carry: from its structural drift and the manifest's
 * thresholds, except that files on the security boundary are always high —
 * there a one-line upstream change merged cleanly can open the server.
 */
export function expectedRisk(path, structural, manifest) {
  if (isSecurityBoundary(path, manifest)) return "high";
  const { high, medium } = manifest.riskModel.thresholds;
  return structural >= high ? "high" : structural >= medium ? "medium" : "low";
}

function resolveBaseline(explicit, manifest) {
  if (explicit) return explicit;
  try {
    return git("merge-base", "HEAD", "pi-web-upstream/main").trim();
  } catch {
    // The manifest also carries a human label, e.g. "v0.15.0@f130910 (...)".
    // Resolve its commit rather than passing that whole label to git as a ref.
    const fallback =
      manifest.upstreamBaseline.match(/@([0-9a-f]{7,40})(?:\s|$)/)?.[1] ?? manifest.upstreamBaseline;
    console.error(`No pi-web-upstream remote; falling back to ${fallback}.`);
    return fallback;
  }
}

function parseArgs(argv) {
  const options = { mode: "default", committed: false, json: false, baseline: undefined };
  for (const arg of argv) {
    if (arg === "--all") options.mode = "all";
    else if (arg === "--unregistered") options.mode = "unregistered";
    else if (arg === "--committed") options.committed = true;
    else if (arg === "--json") options.json = true;
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else options.baseline = arg;
  }
  return options;
}

export function measure(manifest, { baseline, committed = false, mode = "default" } = {}) {
  const target = committed ? ["HEAD"] : [];
  // Diffed against the working tree by default, so the effect of an
  // in-progress revert is visible before it is committed.
  const modified = git("diff", "--no-renames", "--name-status", baseline, ...target)
    .split("\n")
    .filter((line) => line.startsWith("M\t"))
    .map((line) => line.split("\t")[1]);

  const ignored = new Set(manifest.ignored ?? []);
  const registered = manifest.driftedUpstreamFiles;
  const rows = [];
  for (const file of modified) {
    const measured = isMeasuredPath(file);
    const entry = Object.hasOwn(registered, file) ? registered[file] : undefined;
    if (mode === "default" && !measured) continue;
    if (mode === "unregistered" && (entry || ignored.has(file))) continue;
    const counts = classifyDiff(git("diff", "-U0", baseline, ...target, "--", file));
    const risk = measured ? expectedRisk(file, counts.structural, manifest) : undefined;
    rows.push({
      file,
      ...counts,
      measured,
      risk,
      securityBoundary: isSecurityBoundary(file, manifest),
      status: ignored.has(file) ? "ignored" : entry ? "registered" : "unregistered",
      recordedRisk: entry?.risk,
      stale: Boolean(measured && entry && entry.risk !== risk),
    });
  }
  rows.sort((a, b) => b.structural - a.structural || a.file.localeCompare(b.file));
  return rows;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\nusage: node scripts/measure-fork-drift.mjs [baseline-ref] [--unregistered | --all] [--committed] [--json]`);
    process.exitCode = 2;
    return;
  }
  const manifest = await readForkOwnership();
  const baseline = resolveBaseline(options.baseline, manifest);
  const rows = measure(manifest, { ...options, baseline });

  const stale = rows.filter((row) => row.stale);
  const unregisteredSource = rows.filter((row) => row.measured && row.status === "unregistered");

  if (options.json) {
    console.log(JSON.stringify({ baseline, rows }, null, 2));
  } else {
    console.log(`baseline: ${baseline}${options.committed ? " (vs HEAD)" : ""}\n`);
    const width = Math.max(34, ...rows.map((row) => row.file.length + 1));
    console.log(
      "file".padEnd(width),
      "total".padStart(6),
      "cosmetic".padStart(9),
      "structural".padStart(11),
      "  risk",
    );
    for (const row of rows) {
      let note = "";
      if (row.stale) note = `  <- manifest says ${row.recordedRisk}`;
      else if (row.status !== "registered") note = `  <- ${row.status}`;
      console.log(
        row.file.padEnd(width),
        String(row.total).padStart(6),
        String(row.cosmetic).padStart(9),
        String(row.structural).padStart(11),
        `  ${row.risk ?? (row.recordedRisk ? `(${row.recordedRisk})` : "-")}${note}`,
      );
    }
    const totals = rows.reduce(
      (acc, row) => ({ c: acc.c + row.cosmetic, s: acc.s + row.structural }),
      { c: 0, s: 0 },
    );
    const structuralShare = Math.round((totals.s / Math.max(1, totals.c + totals.s)) * 100);
    console.log(
      `\n${rows.length} file(s)   cosmetic: ${totals.c}   structural: ${totals.s}   (${structuralShare}% structural)`,
    );
  }

  if (options.mode === "all") return;
  const problems = [];
  if (stale.length > 0) problems.push(`${stale.length} file(s) disagree with scripts/fork-ownership.json`);
  if (unregisteredSource.length > 0) {
    problems.push(`${unregisteredSource.length} fork-modified upstream source file(s) are not registered in driftedUpstreamFiles`);
  }
  if (problems.length > 0) {
    console.error(`\n${problems.join("; ")} — update it.`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
