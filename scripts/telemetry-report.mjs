#!/usr/bin/env node
// `npm run telemetry:report`: copy the receiver's reports (telemetry-server/)
// to this computer, sum them up and open one HTML page with daily actives,
// feature use, versions and the most widespread errors.
//
//   npm run telemetry:report                  sync, write, open
//   npm run telemetry:report -- --no-sync     use what was copied last time
//   npm run telemetry:report -- --days 90     a longer window (default 30)
//   npm run telemetry:report -- --no-open     only print the file path
//
// Where from: TELEMETRY_SSH_HOST (default "souer", an ~/.ssh/config alias) and
// TELEMETRY_REMOTE_DIR (default the pi-telemetry Docker volume). Where to:
// TELEMETRY_DATA_DIR (default ~/pi-telemetry-data); the page is report.html in it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReportModel, parseReportLines } from "./telemetry-report-data.mjs";
import { renderReportHtml } from "./telemetry-report-html.mjs";

const DEFAULT_REMOTE_DIR = "/var/lib/docker/volumes/pi-telemetry_telemetry-data/_data/";

export function parseArgs(argv) {
  const options = { sync: true, open: true, days: 30 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--no-sync") options.sync = false;
    else if (arg === "--no-open") options.open = false;
    else if (arg === "--days" || arg.startsWith("--days=")) {
      const value = Number(arg.includes("=") ? arg.split("=")[1] : argv[(i += 1)]);
      if (!Number.isInteger(value) || value < 1 || value > 3660) throw new Error("--days needs a whole number from 1 to 3660");
      options.days = value;
    } else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

/** Shell-quotes one argument for the remote POSIX shell. */
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

// ssh + tar, not rsync: the server need not have rsync, and the data is small.
function sync(host, remoteDir, dataDir) {
  console.log(`Copying reports from ${host}:${remoteDir} …`);
  const remote = `cd ${shellQuote(remoteDir)} && set -- *.jsonl && if [ -e "$1" ]; then tar -cf - -- "$@"; fi`;
  const ssh = spawnSync("ssh", ["-o", "BatchMode=yes", host, remote], { maxBuffer: 1024 * 1024 * 1024 });
  if (ssh.error) throw new Error(`ssh could not start: ${ssh.error.message}`);
  if (ssh.status !== 0) {
    throw new Error(`ssh ${host} exited with ${ssh.status}: ${String(ssh.stderr).trim()}\nRun with --no-sync to use the copy you already have.`);
  }
  if (ssh.stdout.length === 0) return;
  const tar = spawnSync("tar", ["-xf", "-", "-C", dataDir], { input: ssh.stdout });
  if (tar.status !== 0) throw new Error(`tar could not unpack the reports: ${String(tar.stderr).trim()}`);
}

function openFile(path) {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open";
  spawnSync(command, [path], { stdio: "ignore" });
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 13).map((line) => line.replace(/^\/\/ ?/, "")).join("\n"));
    return;
  }
  const dataDir = resolve(process.env.TELEMETRY_DATA_DIR || join(homedir(), "pi-telemetry-data"));
  mkdirSync(dataDir, { recursive: true });
  if (options.sync) {
    sync(process.env.TELEMETRY_SSH_HOST || "souer", process.env.TELEMETRY_REMOTE_DIR || DEFAULT_REMOTE_DIR, dataDir);
  }
  const files = existsSync(dataDir) ? readdirSync(dataDir).filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort() : [];
  const reports = files.flatMap((name) => parseReportLines(readFileSync(join(dataDir, name), "utf8")));
  const model = buildReportModel(reports, { windowDays: options.days });
  const out = join(dataDir, "report.html");
  writeFileSync(out, renderReportHtml(model, { source: dataDir }));
  console.log(`${files.length} files, ${reports.length} reports → ${out}`);
  if (!model.empty) {
    console.log(`Latest day ${model.endDay}: ${model.kpis.latestDau} active, ${model.kpis.wau} active in 7 days, ${model.kpis.totalInstalls} installs seen.`);
  }
  if (options.open) openFile(out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
