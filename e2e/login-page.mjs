import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** Signed out, the login page must not set off the browser's own Basic password dialog. */
export async function checkLoginPage(browser, { root, env }) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  const base = `http://127.0.0.1:${port}`;
  const password = "e2e-login-password";
  const server = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: root, env: { ...env, PI_WEB_PASSWORD: password }, stdio: "ignore",
  });
  const exited = once(server, "exit");
  const context = await browser.newContext();
  try {
    const deadline = Date.now() + 60_000;
    while (!(await fetch(`${base}/login`).then((response) => response.ok, () => false))) {
      assert.ok(server.exitCode === null && Date.now() < deadline, "the password-protected server did not start");
      await delay(100);
    }
    const page = await context.newPage();
    const refused = [];
    page.on("response", (response) => { if (response.status() === 401) refused.push(new URL(response.url()).pathname); });
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    assert.equal(new URL(page.url()).pathname, "/login");
    assert.equal(await page.locator("h1").innerText(), "Pi Agent");
    assert.deepEqual(refused, [], "the login page makes no request that needs a session");
    await page.locator("#web-login-password").fill(password);
    await page.keyboard.press("Enter");
    await page.waitForURL(`${base}/`);
    await page.locator("#session-sidebar").waitFor({ state: "attached" });
    assert.deepEqual(refused, [], "signed in, nothing is refused");
    console.log("PASS: login page sets off no Basic password dialog");
  } finally {
    await context.close();
    server.kill("SIGTERM");
    await exited;
  }
}
