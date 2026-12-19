// Render real controls without installing a package or modifying a user's indexes.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";
import sharp from "sharp";

const jpeg = (await sharp({ create: { width: 330, height: 160, channels: 3, background: "#406ba1" } }).jpeg().toBuffer()).toString("base64");

const dir = "test-results/knowledge";
await mkdir(dir, { recursive: true });
const bundle = await build({
  stdin: { loader: "jsx", resolveDir: process.cwd(), contents: `
    import { createRoot } from "react-dom/client";
    import { I18nProvider } from "./hooks/useI18n";
    import { ChatInput } from "./components/ChatInput";
    import { KnowledgeFigures } from "./components/knowledge/KnowledgeFigures";
    import { userImagesOnly } from "./lib/knowledge-reference";
    window.sent = [];
    window.attachments = [];
    window.send = (text, images = []) => {
      window.sent.push(text);
      window.attachments.push(images);
      window.restored = userImagesOnly(text, images);
      window.showSession("session");
    };
    import { promoteKnowledgeChoice } from "./components/knowledge/KnowledgePicker";
    const root = createRoot(document.getElementById("root"));
    window.promote = promoteKnowledgeChoice;
    window.showSession = (key, vision = true) => root.render(<I18nProvider>
      {window.sent.length > 0 && <KnowledgeFigures text={window.sent.at(-1)}
        message={{role:"user",content:window.attachments.at(-1).map(img=>({type:"image",data:img.data,mimeType:img.mimeType}))}} />}
      <div style={{position:"fixed",bottom:20,width:"100%"}}>
        <ChatInput knowledgeEnabled draftKey={key} isStreaming={false} onSend={window.send}
          onAbort={()=>{}} model={{provider:"fixture",modelId:"first"}}
          modelList={[{id:"first",name:"First model",provider:"fixture",input:vision?["text","image"]:["text"]}]} onModelChange={()=>{}} />
      </div>
    </I18nProvider>);
    window.showSession("draft");
  ` },
  define: { "process.env.NODE_ENV": '"production"' }, jsx: "automatic", bundle: true, write: false,
});
const css = (await Promise.all(["globals", "settings", "native-theme"].map(name =>
  readFile(`app/${name}.css`, "utf8")))).join("\n").replace(/^@import[^;]*;/gm, "");
const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL });
try {
  for (const width of [1100, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.on("pageerror", console.error);
    page.setDefaultTimeout(3500);
    const actions = [];
    const base = { name: "Manual", id: "123", status: "ready", vision: "fixture/first" };
    await page.route("http://localhost/**", async route => {
      const req = route.request();
      if (!req.url().endsWith("/api/knowledge")) return route.fulfill({
        contentType: "text/html", body: '<!doctype html><div id="root"></div>',
      });
      if (req.method() === "GET") return route.fulfill({ json: { bases: [base] } });
      if (req.postDataJSON().action === "figure") return route.fulfill({ json: { data: jpeg } });
      actions.push(req.postDataJSON());
      if (actions.length > 2) return route.fulfill({ status: 400, json: { error: "gone" } });
      return route.fulfill({ json: { ...base, figures: [{ token: "a".repeat(64), label: "Page 1", path: "guide.pdf" }], results: [{ path: "manual.md", excerpt: "example" }] } });
    });
    await page.goto("http://localhost/");
    await page.evaluate(() => localStorage.setItem("pi-locale", "en"));
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const picker = page.locator(".knowledge-picker");
    await picker.click();
    const option = page.getByRole("option", { name: "Manual" });
    await option.waitFor();
    await page.screenshot({ path: dir + "/picker-" + width + ".png" });
    await option.click();
    await page.evaluate(() => {
      window.promote("draft", "session");
      window.showSession("other");
    });
    await picker.filter({ hasText: "No knowledge base" }).waitFor();
    await page.evaluate(() => window.showSession("session"));
    await picker.filter({ hasText: "Manual" }).waitFor();
    const input = page.locator("textarea:visible").first();
    await input.fill("question");
    await page.locator(".composer-send-button").click();
    await page.waitForFunction(() => window.sent.length === 1);
    assert.match(await page.evaluate(() => window.sent[0]), /manual\.md/);
    assert.deepEqual(actions, [{ action: "reference", id: "123", query: "question" }]);
    assert.equal(await page.evaluate(() => window.attachments[0].length), 0);
    await page.getByText(/Not sent to model/).waitFor();
    await page.locator(".knowledge-figures img").click();
    await page.locator("dialog[open]").waitFor();
    await page.keyboard.press("Escape");
    const consent = page.getByRole("checkbox", { name: /Send up to 2/ });
    await consent.check();
    await input.fill("show the screenshot");
    await page.locator(".composer-send-button").click();
    await page.getByText(/Sent to model/).waitFor();
    assert.equal(await page.evaluate(() => window.attachments[1][0].data), jpeg);
    assert.equal(await page.evaluate(() => window.restored.length), 0);
    await page.screenshot({ path: dir + "/figures-" + width + ".png" });
    await page.evaluate(() => window.showSession("session", false));
    assert.equal(await page.getByRole("checkbox", { name: /Show source images/ }).isDisabled(), true);
    await input.fill("second");
    const failed = page.waitForResponse(response => response.status() === 400 && response.url().endsWith("/api/knowledge"));
    await page.locator(".composer-send-button").click();
    await failed;
    await picker.click();
    assert.equal(await input.inputValue(), "second");
    await page.getByRole("option", { name: "No knowledge base" }).click();
    await page.locator(".composer-send-button").click();
    await page.waitForFunction(() => window.sent.length === 3);
    assert.equal(await page.evaluate(() => window.sent[2]), "second");
    assert.equal(actions.length, 3);
    await page.close();
  }
} finally {
  await browser.close();
}
