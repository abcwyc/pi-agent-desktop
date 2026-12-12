import { spawn } from "node:child_process"; import http from "node:http";
const [agentDir, ...dirs] = process.argv.slice(2);
const get = (port, path) => new Promise((res) => { const r = http.get({ host: "127.0.0.1", port, path }, (s) => { let b = ""; s.on("data", (d) => b += d); s.on("end", () => res({ status: s.statusCode, body: b })); }); r.on("error", () => res({ status: 0 })); });
const sse = (port, path, ms) => new Promise((res) => { let b = ""; const r = http.get({ host: "127.0.0.1", port, path }, (s) => { s.on("data", (d) => b += d); }); setTimeout(() => { r.destroy(); res(b); }, ms); r.on("error", () => {}); });
for (const [i, dir] of dirs.entries()) {
  const port = 40400 + i;
  const child = spawn(process.execPath, ["desktop-server.cjs"], { cwd: dir, stdio: "ignore", env: { PATH: process.env.PATH, HOME: agentDir + "/home", HOSTNAME: "127.0.0.1", PORT: String(port), NODE_ENV: "production", PI_CODING_AGENT_DIR: agentDir, PI_WEB_PARENT_PID: String(process.pid), PI_WEB_DISABLE_SCHEDULER: "1", PI_WEB_DISABLE_RELAY: "1", PI_WEB_PASSWORD: "" } });
  for (;;) { const r = await get(port, "/api/desktop/identity"); if (r.status) break; await new Promise((r) => setTimeout(r, 50)); }
  await get(port, "/api/agent/e2e-rich-session/lease");
  const body = await sse(port, "/api/agent/e2e-rich-session/events", 6000);
  const types = body.split("\n").filter((l) => l.startsWith("data:")).map((l) => { try { const j = JSON.parse(l.slice(5)); return j.type + (j.method ? ":" + j.method : "") + (j.statusKey ? ":" + j.statusKey : ""); } catch { return "?"; } });
  console.log(dir.padEnd(12), JSON.stringify(types));
  child.kill();
}
