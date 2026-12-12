import { spawn } from "node:child_process"; import http from "node:http";
const [agentDir, ...dirs] = process.argv.slice(2);
const get = (port, path) => new Promise((res) => { const r = http.get({ host: "127.0.0.1", port, path }, (s) => { let b = ""; s.on("data", (d) => b += d); s.on("end", () => res({ status: s.statusCode, body: b })); }); r.on("error", () => res({ status: 0 })); });
const out = {};
for (const [i, dir] of dirs.entries()) {
  const port = 40200 + i;
  const child = spawn(process.execPath, ["desktop-server.cjs"], { cwd: dir, stdio: "ignore", env: { PATH: process.env.PATH, HOME: agentDir + "/home", HOSTNAME: "127.0.0.1", PORT: String(port), NODE_ENV: "production", PI_CODING_AGENT_DIR: agentDir, PI_WEB_PARENT_PID: String(process.pid), PI_WEB_DISABLE_SCHEDULER: "1", PI_WEB_DISABLE_RELAY: "1", PI_WEB_PASSWORD: "" } });
  for (;;) { const r = await get(port, "/api/desktop/identity"); if (r.status) break; await new Promise((r) => setTimeout(r, 50)); }
  out[dir] = {};
  for (const p of ["/api/sessions/e2e-rich-session?deferThinking=1&deferMedia=1&tree=summary&wholeTurns=1&force=1", "/api/sessions/e2e-rich-session/state", "/api/agent/e2e-rich-session", "/api/sessions/e2e-long-session/state", "/api/agent/e2e-long-session", "/api/sessions?force=1"]) out[dir][p] = await get(port, p);
  child.kill();
}
const [a, b] = Object.values(out);
for (const p of Object.keys(a)) { const same = a[p].body === b[p].body; console.log(p, a[p].status, b[p].status, same ? "SAME" : `DIFF len ${a[p].body.length} vs ${b[p].body.length}`); if (!same) { const x = a[p].body, y = b[p].body; let k = 0; while (x[k] === y[k]) k++; console.log("  base:", x.slice(k - 80, k + 160)); console.log("  exp :", y.slice(k - 80, k + 160)); } }
