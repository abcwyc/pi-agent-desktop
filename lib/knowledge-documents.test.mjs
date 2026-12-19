import { test } from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import { utils, write, CFB } from "@e965/xlsx";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { converter, previewDocument, progress } = await jiti.import("./knowledge-vision.ts");
const { extractDocument } = await jiti.import("./knowledge-documents.ts");
const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "blue" } }).png().toBuffer();

test("Excel tables retain sheet names and escape Markdown", async t => {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([["名称", "总额"], ["甲|乙", 31]]), "清单");
  for (const bookType of ["xls", "xlsx"]) {
    const bytes = write(book, { type: "buffer", bookType });
    const text = await extractDocument("test." + bookType, bytes, t.signal);
    assert.match(text, /清单.*名称.*甲\\\|乙.*31/s);
  }
});

test("standalone images share cache, local mode never calls a model", async t => {
  const dir = await mkdtemp(join(tmpdir(), "kb-images-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let calls = 0;
  const read = async () => { calls++; return "蓝色"; };
  const render = converter(dir, "mock", read, progress(), t.signal);
  assert.match((await render("a.png", png)).toString(), /蓝色/);
  await render("b.png", png);
  assert.equal(calls, 1);
  await converter(dir, "local-text", read, progress(), t.signal)("test.pdf", pdf());
  assert.equal(calls, 1);
});

test("PPTX uses slide relationship order and embedded media", async t => {
  const zip = new JSZip();
  zip.file("ppt/presentation.xml", '<x xmlns:r="r"><sldId r:id="b"/><sldId r:id="a"/></x>');
  zip.file("ppt/_rels/presentation.xml.rels", '<x><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="slides/slide2.xml"/></x>');
  zip.file("ppt/slides/slide1.xml", "<x><t>最后</t></x>");
  zip.file("ppt/slides/slide2.xml", '<x xmlns:r="r"><t>开始</t><blip r:embed="pic"/></x>');
  zip.file("ppt/slides/_rels/slide2.xml.rels", '<x><Relationship Id="pic" Target="../media/a.png"/></x>');
  zip.file("ppt/media/a.png", png);
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  assert.match(await extractDocument("test.pptx", bytes, t.signal, async () => "蓝色"), /开始.*蓝色.*幻灯片 2.*最后/s);
  assert.doesNotMatch(await extractDocument("test.pptx", bytes, t.signal), /蓝色/);
});

test("Word 97 OLE document reads UTF-16 text from its piece table", async t => {
  const cfb = CFB.utils.cfb_new();
  const word = Buffer.alloc(4096);
  const table = Buffer.alloc(4096);
  const text = "手册测试\r";
  word.writeUInt16LE(0xa5ec);
  word.writeUInt32LE(1024, 0x18);
  word.writeUInt32LE(text.length, 0x4c);
  word.write(text, 1024, "utf16le");
  table[0] = 2;
  table.writeUInt32LE(16, 1);
  table.writeUInt32LE(text.length, 9);
  table.writeUInt32LE(1024, 15);
  CFB.utils.cfb_add(cfb, "WordDocument", word);
  CFB.utils.cfb_add(cfb, "0Table", table);
  const bytes = CFB.write(cfb, { type: "buffer" });
  assert.match(await extractDocument("test.doc", bytes, t.signal), /手册测试/);
});

test("binary PowerPoint text atoms", async t => {
  const cfb = CFB.utils.cfb_new();
  const text = Buffer.from("演示", "utf16le");
  const header = Buffer.alloc(8);
  header.writeUInt16LE(4000, 2);
  header.writeUInt32LE(text.length, 4);
  CFB.utils.cfb_add(cfb, "PowerPoint Document", Buffer.concat([header, text]));
  const bytes = CFB.write(cfb, { type: "buffer" });
  assert.match(await extractDocument("test.ppt", bytes, t.signal), /演示/);
});

function pdf() {
  const stream = s => "<< /Length " + s.length + " >>\nstream\n" + s + "\nendstream";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream("BT /F1 18 Tf 10 100 Td (Hello) Tj ET"),
    stream("q 100 0 0 100 0 0 cm BI /W 1 /H 1 /CS /RGB /BPC 8 /F /AHx ID 0000FF> EI Q"),
  ];
  let s = "%PDF-1.4\n";
  const offsets = [];
  for (const [i, obj] of objects.entries()) {
    offsets.push(s.length);
    s += (i + 1) + " 0 obj\n" + obj + "\nendobj\n";
  }
  const start = s.length;
  s += "xref\n0 8\n0000000000 65535 f \n" + offsets.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("");
  return Buffer.from(s + "trailer\n<< /Root 1 0 R /Size 8 >>\nstartxref\n" + start + "\n%%EOF");
}

test("mixed answers resolve only the indexed page, including on a description cache hit", async t => {
  const { matchingFigures, figureData } = await jiti.import("./knowledge-figures.ts");
  const root = await realpath(await mkdtemp(join(tmpdir(), "kb-pdf-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const content = join(root, "content");
  await mkdir(content);
  const mirror = { root, content, vision: "fixture" };
  const state = progress();
  const render = converter(root, "fixture", async () => "蓝色按钮", state, t.signal);
  await render("help.pdf", pdf());
  const output = await render("help.pdf", pdf());
  assert.equal(state.cached, 1);
  await writeFile(join(content, "help.pdf.md"), output);
  const hit = { file_path: "help.pdf.md", start_line: 1, end_line: 4, snippet: "Hello" };
  assert.deepEqual(await matchingFigures(mirror, hit, "Hello"), []);
  const [figure] = await matchingFigures(mirror, { ...hit, start_line: 6, end_line: 15, snippet: "蓝色按钮" }, "蓝色");
  assert.equal(figure.label, "第 2 页");
  assert.equal(figure.path, "help.pdf");
  assert.ok((await figureData(mirror, figure.path, figure.token)).startsWith("/9j/"));
  await assert.rejects(figureData({ ...mirror, vision: "local-text" }, figure.path, figure.token), /gone/);
});

test("PDF extracts text and renders only the scanned page, with single preview", async t => {
  let called = 0;
  const read = async bytes => { assert.equal((await sharp(bytes).metadata()).format, "jpeg"); called++; return "扫描"; };
  const text = await extractDocument("test.pdf", pdf(), t.signal, read);
  assert.match(text, /第 1 页.*Hello.*第 2 页.*扫描/s);
  assert.equal(called, 1);
  assert.equal(await previewDocument("test.pdf", pdf(), read, t.signal), "扫描");
  assert.equal(called, 2);
});
