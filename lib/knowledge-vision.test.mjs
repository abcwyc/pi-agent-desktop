import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { converter, progress, previewImage } = await jiti.import("./knowledge-vision.ts");
const { startVision, visionStatus } = await jiti.import("./knowledge-jobs.ts");

async function fixture() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/></Types>');
  zip.file("word/_rels/document.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="pic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.png"/></Relationships>');
  zip.file("word/media/a.png", await sharp({ create: { width: 12, height: 8, channels: 3, background: "blue" } }).png().toBuffer());
  const pic = '<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="pic"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
    xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>用户管理</w:t></w:r></w:p>
    ${pic}<w:tbl><w:tr><w:tc><w:p><w:r><w:t>说明</w:t></w:r></w:p></w:tc></w:tr></w:tbl>${pic}
    </w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer" });
}

test("DOCX retains order, reuses screenshots and retries only uncached descriptions", async t => {
  const root = await mkdtemp(join(tmpdir(), "vision-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = progress();
  let calls = 0;
  const describe = async () => { calls++; return "新增按钮"; };
  const document = await fixture();
  let previews = 0;
  assert.equal(await previewImage(document, async () => { previews++; return "demo"; }, t.signal), "demo");
  assert.equal(previews, 1);
  const render = (key, read = describe) => converter(root, key, read, state, t.signal)("manual.docx", document);
  const text = (await render("model")).toString();
  assert.match(text, /用户管理.*截图 1 · manual.docx · 用户管理.*新增按钮.*说明.*截图 2/s);
  assert.equal(calls, 1);
  await render("model");
  assert.equal(state.cached, 3);
  await render("other", async () => { throw new Error("offline"); });
  assert.equal(state.failed, 2);
  await render("other");
  assert.equal(calls, 2);
});

test("private sync publishes only markdown and chat cites the original DOCX", async t => {
  const { createMirror, saveOrigin, synchronize } = await jiti.import("./knowledge-copy.ts");
  const { runKnowledgeAction } = await jiti.import("./knowledge.ts");
  const root = await realpath(await mkdtemp(join(tmpdir(), "vision-mirror-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const storageDir = join(root, "storage");
  await mkdir(source);
  const path = join(source, "manual.docx");
  const original = await fixture();
  await writeFile(path, original);
  const { dev, ino, size, ctimeMs } = await stat(path);
  const mirror = await createMirror(storageDir, source);
  mirror.vision = "test/image";
  const render = converter(mirror.root, mirror.vision, async () => "按钮", progress(), t.signal);
  await synchronize(mirror, [{ path, device: dev, inode: ino, size, ctimeMs }], t.signal, async () => {
    assert.match(await readFile(join(mirror.content, "manual.docx.md"), "utf8"), /按钮/);
    await assert.rejects(stat(join(mirror.content, "manual.docx")), { code: "ENOENT" });
  }, render);
  assert.deepEqual(await readFile(path), original);
  await saveOrigin(mirror, "base");
  const client = {
    profile: { storageDir },
    list: async () => [{ name: "Manual", id: "base", source_path: mirror.content, status: "ready" }],
    search: async () => ({ results: [{ kb_name: "Manual", file_path: "manual.docx.md", snippet: "截图 1", start_line: 1, end_line: 30 }] }),
  };
  const result = await runKnowledgeAction(client, { action: "reference", id: "base", query: "button" }, t.signal);
  assert.equal(result.results[0].path, "manual.docx");
  assert.equal(result.figures.length, 1);
  const figure = result.figures[0];
  assert.equal(figure.label, "截图 1");
  const load = fields => runKnowledgeAction(client, { action: "figure", id: "base", ...figure, ...fields }, t.signal);
  const image = await load({});
  assert.ok(image.data.startsWith("/9j/"));
  await assert.rejects(load({ path: "../manual.docx" }), /gone/);
  await assert.rejects(load({ token: "0".repeat(64) }), /gone/);
  await writeFile(join(mirror.content, "manual.docx.md"), "updated");
  await assert.rejects(load({}), /gone/);
  await assert.rejects(runKnowledgeAction(client, { action: "update", id: "base", vision: "test/image" }, t.signal), /preview/);
  await assert.rejects(runKnowledgeAction(client, { action: "visionPreview", id: "base", vision: "test/image" }, t.signal), /preview/);
});

test("background job excludes overlapping jobs and accepts cancellation", async () => {
  const job = startVision(async (_, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  assert.throws(() => startVision(async () => {}), /busy/);
  assert.throws(() => visionStatus("wrong", true), /gone/);
  visionStatus(job.id, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(job.running, false);
  assert.equal(job.error, "cancelled");
});
