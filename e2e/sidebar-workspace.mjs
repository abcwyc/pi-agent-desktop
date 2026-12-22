// Render the actual sidebar with a synthetic catalogue. No Pi process or user data.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

const out = "test-results/sidebar-workspace";
await mkdir(out, { recursive: true });
const css = (await Promise.all(["globals", "settings", "native-theme"].map(name =>
  readFile(`app/${name}.css`, "utf8")))).map(text => text.replace(/^@import[^;]*;/gm, "")).join("\n");
const { outputFiles } = await build({
  bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
    import { createRoot } from 'react-dom/client';
    import { I18nProvider } from './hooks/useI18n';
    import { SessionSidebar } from './components/SessionSidebar';
    import { THEME_INIT_SCRIPT } from './lib/theme';
    window.eval(THEME_INIT_SCRIPT);
    createRoot(document.getElementById('root')).render(<I18nProvider>
      <SessionSidebar selectedSessionId="login" selectedCwd="/dev/Orbit Web" onSelectSession={() => {}}
        onOpenTasks={() => {}} onOpenScheduled={() => {}} onOpenArtifacts={() => {}} />
    </I18nProvider>);` },
});
const sessions = [
  ["login", "登录模块重构"], ["order", "订单接口迁移与订单数据兼容性检查和回归测试"],
  ["notes", "项目架构分析"], ["build", "运行集成测试"], ["docs", "更新项目文档", "Design System"],
  ["review", "整理产品评审记录", "Chats"],
].map(([id, name, project = "Orbit Web"], i) => {
  const modified = new Date(Date.now() - (i + 1) * 3600000).toISOString();
  return { id, name, modified, created: modified, cwd: `/dev/${project}`, projectRoot: `/dev/${project}`,
    workspaceKind: project === "Chats" ? "chat" : "project", firstMessage: name, messageCount: 2 };
});
const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL });
try {
  for (const [width, touch, theme] of [[260,false,"light"], [180,false,"dark"], [300,true,"dark"]]) {
    const page = await browser.newPage({viewport: {width: touch ? 320 : 1000, height: 800}, hasTouch: touch, reducedMotion: "reduce"});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({contentType: "text/html; charset=utf-8", body: `<!doctype html>
        <style>${css}</style><div class="app-sidebar" id="root" style="width:${width}px;height:100vh"></div>`});
      const json = path === "/api/sessions" ? { sessions, sessionListVersion: 1, runningSessionIds: ["order","build"], waitingTaskSessionIds: ["order"] }
        : path === "/api/worktrees" ? {worktrees: []} : path === "/api/scheduled-tasks" ? {tasks: []} : {};
      return route.fulfill({json});
    });
    await page.goto("http://localhost/");
    await page.evaluate(theme => {
      localStorage.setItem("pi-theme", theme);
      localStorage.setItem("pi-locale", "zh-CN");
      localStorage.setItem("pi-web:unread-session-ids", '["notes"]');
      window.EventSource = class extends EventTarget {
        constructor(url) { super(); if (url === "/api/agent/running/events") window.runningStream = this; }
        close() {}
      };
    }, theme);
    await page.addScriptTag({content: outputFiles[0].text});
    const project = page.locator(".sidebar-project-tree-row-main").filter({hasText:"Orbit Web"});
    const row = page.locator(".session-item").filter({hasText:"订单接口"});
    await row.locator(".is-waiting").waitFor({timeout:5000});
    assert.equal(await row.locator(".session-running-spinner").count(), 0);
    assert.equal(await page.locator(".session-item.is-selected").count(), 1);
    assert.equal(await page.locator(".session-status.is-running").count(), 1);
    const search = page.getByRole("searchbox");
    const actions = page.locator(".sidebar-workspace-links");
    assert.ok((await search.boundingBox()).y < (await actions.boundingBox()).y);
    assert.equal(await row.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    if (touch) assert.ok((await search.boundingBox()).height >= 44);
    await page.locator("#root").screenshot({path:`${out}/${theme}-${width}.png`});
    const projects = page.locator('.sidebar-project-tree-header:not(.sidebar-chats-header) .sidebar-chats-title');
    await projects.click();
    await projects.locator('.is-waiting').waitFor({timeout:3000});
    await projects.click();
    await project.press("ArrowLeft");
    await project.locator(".is-waiting").waitFor({timeout:3000});
    await search.fill("订单接口");
    await row.waitFor();
    await search.press("Escape");
    await project.locator(".is-waiting").waitFor();
    await project.press("ArrowRight");
    await row.waitFor();
    const start = await row.locator(".session-item-title").boundingBox();
    await page.evaluate(() => window.runningStream.onmessage({data:JSON.stringify({type:"running",runningSessionIds:["order","build"],waitingTaskSessionIds:[]})}));
    await row.locator(".session-running-spinner").waitFor({timeout:3000});
    const end = await row.locator(".session-item-title").boundingBox();
    assert.equal(start.x, end.x);
    assert.equal(start.width, end.width);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS ${theme}, sidebar ${width}px: search, folded waiting state, live resume and title alignment`);
  }
} finally {
  await browser.close();
}
