// Receiver for the app's "Send error reports and usage data" (lib/telemetry/).
// One POST /v1/report per install per day; each accepted report becomes one
// line of data/YYYY-MM-DD.jsonl (by the day it arrived). The client address is
// never written anywhere: not to the data files and not to the log.
// No dependencies; Node 20+.
import { createServer } from "node:http";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_BODY_BYTES = 256 * 1024;
const MAX_DAYS = 31;
const MAX_USAGE_KEYS = 300;
const MAX_ERRORS = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const USAGE_NAME = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

function str(value, max) {
  return typeof value === "string" ? value.slice(0, max) : undefined;
}

function count(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 1_000_000) : 0;
}

/** The accepted shape of a report, or null. Unknown fields are dropped. */
export function normalizeReport(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (body.schema !== 1 || typeof body.installId !== "string" || !UUID.test(body.installId)) return null;
  if (!Array.isArray(body.days) || body.days.length === 0 || body.days.length > MAX_DAYS) return null;
  const days = [];
  for (const day of body.days) {
    if (!day || typeof day !== "object" || typeof day.day !== "string" || !DAY.test(day.day)) return null;
    const usage = {};
    if (day.usage && typeof day.usage === "object" && !Array.isArray(day.usage)) {
      for (const [name, value] of Object.entries(day.usage).slice(0, MAX_USAGE_KEYS)) {
        const n = count(value);
        if (n && name.length <= 64 && USAGE_NAME.test(name)) usage[name] = n;
      }
    }
    const errors = (Array.isArray(day.errors) ? day.errors : []).slice(0, MAX_ERRORS).flatMap((error) => {
      if (!error || typeof error !== "object") return [];
      const source = error.source === "client" ? "client" : error.source === "server" ? "server" : null;
      if (!source) return [];
      return [{
        source,
        kind: str(error.kind, 80) ?? "Error",
        message: str(error.message, 500) ?? "",
        stack: str(error.stack, 4000),
        where: str(error.where, 120),
        appVersion: str(error.appVersion, 40),
        count: count(error.count) || 1,
        firstAt: str(error.firstAt, 40),
        lastAt: str(error.lastAt, 40),
      }];
    });
    days.push({ day: day.day, usage, errors });
  }
  return {
    installId: body.installId.toLowerCase(),
    appVersion: str(body.appVersion, 40) ?? "",
    platform: str(body.platform, 20) ?? "",
    arch: str(body.arch, 20) ?? "",
    channel: body.channel === "desktop" ? "desktop" : "web",
    days,
  };
}

function utcDay(at = new Date()) {
  return at.toISOString().slice(0, 10);
}

export function createTelemetryServer({ dataDir }) {
  return createServer((req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/healthz") return reply(200, { ok: true });
    if (req.url !== "/v1/report") return reply(404, { error: "not found" });
    if (req.method !== "POST") return reply(405, { error: "method not allowed" });
    if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return reply(415, { error: "expected application/json" });
    }
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (tooLarge) return;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        res.setHeader("Connection", "close");
        reply(413, { error: "too large" });
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", () => {});
    req.on("end", async () => {
      if (tooLarge) return;
      let report;
      try {
        report = normalizeReport(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        report = null;
      }
      if (!report) return reply(400, { error: "invalid report" });
      try {
        await mkdir(dataDir, { recursive: true });
        const line = JSON.stringify({ receivedAt: new Date().toISOString(), ...report });
        await appendFile(join(dataDir, `${utcDay()}.jsonl`), `${line}\n`, { mode: 0o600 });
        reply(204);
      } catch (error) {
        console.error("[telemetry] could not store a report:", error instanceof Error ? error.message : error);
        reply(500, { error: "could not store" });
      }
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 8788);
  const host = process.env.HOST ?? "0.0.0.0";
  const dataDir = process.env.TELEMETRY_DATA_DIR ?? join(process.cwd(), "data");
  createTelemetryServer({ dataDir }).listen(port, host, () => {
    console.log(`[telemetry] listening on ${host}:${port}, writing to ${dataDir}`);
  });
}
