// Exercise the real settings component with a stand-in for the main Tauri window.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(), loader: "jsx",
    contents: `
      import {createRoot} from "react-dom/client";
      import {I18nProvider} from "./hooks/useI18n";
      import {RemoteWorkspaceSection} from "./components/RemoteWorkspaceSection";
      createRoot(document.getElementById("root")).render(<I18nProvider><RemoteWorkspaceSection /></I18nProvider>);
    `,
  },
  bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
});
const css = (await Promise.all(["globals", "settings", "native-theme"].map(name =>
  readFile("app/" + name + ".css", "utf8")))).join("\n").replace(/^@import[^;]*;/gm, "");
const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
try {
  for (const width of [1280, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 760 } });
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      window.calls = [];
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        if (command === "get_desktop_api_token") return "t".repeat(48);
        window.calls.push({ command, args });
      } };
    });
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/desktop/remote-probe") {
        assert.equal(route.request().headers()["x-pi-desktop-token"], "t".repeat(48));
        return route.fulfill({ json: { ok: true } });
      }
      if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: outputFiles[0].text });
      if (path !== "/") return route.abort();
      return route.fulfill({ contentType: "text/html", body: '<style>' + css + '</style><div id="root" class="settings-general-col"></div><script src="/app.js"></script>' });
    });
    await page.goto("https://desktop.test/");
    const button = name => page.getByRole("button", { name, exact: true });
    await page.getByLabel("Connection name").fill("Work");
    await page.getByLabel("Server address").fill("https://pi.example/?password=private");
    await button("Save connection").click();
    await page.getByRole("alert").waitFor();
    await page.getByLabel("Server address").fill("https://pi.example/");
    await button("Save connection").click();
    await page.reload();
    await button("Connect").click();
    await page.waitForFunction(() => window.calls.length === 1);
    const [{ command, args }] = await page.evaluate(() => window.calls);
    assert.equal(command, "open_remote_workspace");
    assert.equal(args.name, "Work");
    assert.equal(args.origin, "https://pi.example");
    assert.match(args.id, /^[a-f0-9]{32}$/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button("Remove").click();
    await button("Remove").click();
    assert.equal(await button("Connect").count(), 0);
    await page.close();
    console.log("Remote settings passed at", width);
  }
} finally {
  await browser.close();
}
