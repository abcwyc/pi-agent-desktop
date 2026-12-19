// Render real controls without installing a package or modifying a user's indexes.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";

const dir = "test-results/knowledge";
await mkdir(dir, { recursive: true });
const bundle = await build({
  stdin: { loader: "jsx", resolveDir: process.cwd(), contents: `
    import { createRoot } from "react-dom/client";
    import { I18nProvider } from "./hooks/useI18n";
    import { KnowledgeView } from "./components/knowledge/KnowledgeView";
    createRoot(document.getElementById("root")).render(<I18nProvider>
      <KnowledgeView defaultCwd="/project" onOpenPlugins={() => document.title = "plugins"} />
    </I18nProvider>);
  ` },
  define: { "process.env.NODE_ENV": '"production"' }, jsx: "automatic", bundle: true, write: false,
});
const css = (await Promise.all(["globals", "settings", "native-theme"].map(name =>
  readFile(`app/${name}.css`, "utf8")))).join("\n").replace(/^@import[^;]*;/gm, "");
const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL });
try {
  for (const width of [1100, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    const bases = [];
    let missing = true;
    const actions = [];
    await page.route("http://localhost/**", async route => {
      const req = route.request();
      if (!req.url().endsWith("/api/knowledge")) {
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' });
      }
      if (missing) return route.fulfill({ status: 400, json: { error: "missing" } });
      if (req.method() === "GET") return route.fulfill({ json: { version: "0.16.4", profile: "default", bases } });
      const body = req.postDataJSON();
      actions.push(body);
      if (body.action === "visionModels") return route.fulfill({ json: { models: ["fixture/vision"] } });
      if (body.action === "visionPreview") return route.fulfill({ json: { text: "One sample" } });
      if (body.action === "update" && body.vision) {
        bases[0].vision = body.vision;
        return route.fulfill({ json: { id: "job", running: true, documents: 0, total: 2, images: 0, cached: 0, failed: 0 } });
      }
      if (body.action === "visionStatus") return route.fulfill({ json: {
        id: "job", running: false, documents: 2, total: 2, images: 3, cached: 1, failed: 0,
      } });
      if (body.action === "plan") return route.fulfill({ json: {
        source_type: "directory", scannable_files: 8, scannable_bytes: 4096,
        ...(body.source === "/project" ? {} : {
          issues: [{ path: "/project", account: "Other user" }], oversized: 1, samples: ["large.docx"],
        }),
      } });
      if (body.action === "add") bases.push({
        name: body.name, id: "kb-1", status: "ready", source_type: "directory",
        source_path: body.source, mirrored: body.mirrored, file_count: 8, chunk_count: 36, embedding_model: "multilingual-e5-small",
        indexed_at: 1789527000000,
      });
      if (body.action === "remove") bases.pop();
      if (body.action === "doctor") return route.fulfill({ json: { health_score: 95, issues: [] } });
      if (body.action === "search") return route.fulfill({ json: { results: [{
        kb_name: "Project notes", file_path: "docs/guide.md", start_line: 1, end_line: 5,
        snippet: "<script>alert(1)</script> A long result " + "x".repeat(200),
      }] } });
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto("http://localhost/");
    await page.evaluate(() => localStorage.setItem("pi-locale", "en"));
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const click = name => page.getByRole("button", { name, exact: true }).click();
    await page.getByText(/install npm:pi-knowledge/).waitFor();
    await click("Manage plugin");
    assert.equal(await page.title(), "plugins");
    missing = false;
    await click("Refresh");
    await click("+ New knowledge base");
    await page.getByLabel("Name", { exact: true }).fill("Project notes");
    const source = page.getByLabel("Source", { exact: true });
    await click("Preview scope");
    await page.getByText(/8 sources/).waitFor();
    await source.fill("/project/" + "docs/".repeat(20));
    await click("Preview scope");
    await page.getByText("Permission details (1)").click();
    await page.getByText("Other user · /project").waitFor();
    await page.getByText("large.docx").waitFor();
    await page.screenshot({ path: `${dir}/preview-${width}.png` });
    await click("Copy and index");
    await page.getByText(/Private copy · Original folder/).waitFor();
    assert.equal(actions.at(-1).mirrored, true);
    await click("Sync and update index");
    await click("Document processing");
    await page.getByRole("combobox", { name: "Document processing" }).click();
    await page.getByRole("option", { name: "Local text extraction only" }).click();
    assert.equal(await page.getByRole("button", { name: "Analyze one image only" }).count(), 0);
    await click("Process files and index");
    await page.getByText(/Document processing · Local text extraction only/).waitFor();
    assert.ok(actions.some(a => a.action === "update" && a.vision === "local-text"));
    assert.ok(!actions.some(a => a.action === "visionPreview"));
    await click("Sync and update index");
    await page.getByRole("combobox", { name: "Document processing" }).click();
    await page.getByRole("option", { name: "fixture/vision" }).click();
    await click("Analyze one image only");
    await page.getByText("One sample").waitFor();
    await page.screenshot({ path: dir + "/vision-" + width + ".png" });
    await click("Process files and index");
    await page.getByText(/Document processing · fixture\/vision/).waitFor();
    await page.getByText(/Images 3/).waitFor();
    assert.ok(actions.some(a => a.action === "update" && a.confirmVision && a.vision === "fixture/vision"));
    await click("Run diagnostics");
    await page.getByText(/95\/100/).waitFor();
    await click("Hide diagnostics");
    await click("Search here");
    await page.getByRole("searchbox").fill("example");
    await click("Search");
    await page.getByText(/<script>alert/).waitFor();
    assert.equal(actions.at(-1).id, "kb-1");
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => document.documentElement.classList.toggle("dark", theme === "dark"), theme);
      await page.screenshot({ path: `${dir}/${theme}-${width}.png` });
      assert.equal(await page.locator(".knowledge-view").evaluate(el => el.scrollWidth > el.clientWidth), false);
    }
    await click("Delete");
    await click("Cancel");
    assert.equal(bases.length, 1);
    await click("Delete");
    await click("Confirm deletion");
    await page.getByText("No knowledge bases yet").waitFor();
    assert.deepEqual(actions.at(-1), { action: "remove", id: "kb-1", confirm: true });
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
