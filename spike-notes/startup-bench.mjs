// Usage: node startup-bench.mjs <serverDir> <nodeBin> <runs>
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
const [serverDir, nodeBin, runsArg] = process.argv.slice(2);
const get = (port, path) => new Promise((res) => {
  const req = http.get({ host: "127.0.0.1", port, path, timeout: 120000 }, (r) => { r.resume(); r.on("end", () => res(r.statusCode)); });
  req.on("error", () => res(0)); req.on("timeout", () => { req.destroy(); res(0); });
});
for (let run = 0; run < Number(runsArg || 3); run++) {
  const agentDir = mkdtempSync(join(tmpdir(), "pi-bench-")); mkdirSync(join(agentDir, "sessions"));
  const port = 40100 + run;
  const t0 = performance.now();
  const hook = process.env.BENCH_HOOK; const modOut = join(agentDir, "modules.txt");
  const child = spawn(nodeBin, [...(hook ? ["--require", hook] : []), "desktop-server.cjs"], { cwd: serverDir, stdio: ["ignore", "ignore", "pipe"], env: {
    PATH: process.env.PATH, HOME: process.env.HOME, HOSTNAME: "127.0.0.1", PORT: String(port), NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1", PI_DESKTOP_INSTANCE_ID: "bench", PI_CODING_AGENT_DIR: agentDir,
    PI_WEB_DISABLE_SCHEDULER: "1", PI_WEB_DISABLE_RELAY: "1", PI_BENCH_MODULES_OUT: modOut, PI_WEB_PARENT_PID: String(process.pid) } });
  let stderr = ""; child.stderr.on("data", (d) => { stderr += d; });
  let identity;
  for (;;) { const s = await get(port, "/api/desktop/identity"); if (s === 204) { identity = performance.now() - t0; break; } if (s === 0) await new Promise((r) => setTimeout(r, 25)); else { console.log("identity status", s); break; } }
  const s1 = performance.now(); const pageStatus = await get(port, "/"); const page = performance.now() - t0;
  const sessStatus = await get(port, "/api/sessions"); const sessions = performance.now() - t0;
  const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r)); child.kill("SIGTERM"); await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  let modules = 0; try { const txt = (await import("node:fs")).readFileSync(modOut, "utf8"); modules = txt.split("\n").filter(Boolean).length; if (process.env.BENCH_KEEP) (await import("node:fs")).writeFileSync(process.env.BENCH_KEEP, txt); } catch {}
  const blocked = [...stderr.matchAll(/event loop blocked for (\d+) ms/g)].map((m) => m[1]).join(",");
  console.log(JSON.stringify({ run, identityMs: Math.round(identity), pageMs: Math.round(page), pageStatus, sessionsMs: Math.round(sessions), sessStatus, blocked, modules }));
  await new Promise((r) => setTimeout(r, 500));
}
