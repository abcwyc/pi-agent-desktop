import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { CJK_PDF_SAMPLES, sampleDocx, samplePdf, sampleXlsx } from "./__fixtures__/document-samples.mjs";

const jiti = createJiti(import.meta.url);
const { extractDocumentText } = await jiti.import("./document-text.ts");
const packageRoot = path.dirname(import.meta.dirname);

async function extract(data, kind, { name = `file.${kind}`, ...options } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "pi-document-"));
  const input = path.join(directory, "input");
  await writeFile(input, data);
  const result = await extractDocumentText(input, directory, name, kind, { packageRoot, ...options });
  const texts = result.ok ? await Promise.all(result.files.map((file) => readFile(path.join(directory, file.name), "utf8"))) : [];
  return { result, texts, directory };
}

test("PDF text in fonts that are not embedded is read through the character maps", async () => {
  const read = await Promise.all(CJK_PDF_SAMPLES.map((sample) => extract(samplePdf(sample), "pdf")));
  for (const [index, sample] of CJK_PDF_SAMPLES.entries()) {
    assert.equal(read[index].texts[0].trim(), `--- page 1 ---\n${sample.text}`, sample.name);
    assert.equal(read[index].result.pages, 1);
  }
});

test("a PDF without text, a damaged file and an encrypted workbook say why", async () => {
  const blank = samplePdf({ name: "UniGB-UCS2-H", ordering: "GB1", hex: "" });
  const [scan, broken, notZip, ole] = await Promise.all([
    extract(blank, "pdf"),
    extract("%PDF-1.5 nothing", "pdf"),
    extract("nope", "xlsx"),
    extract(Buffer.from("d0cf11e0a1b11ae1", "hex"), "xlsx"),
  ]);
  assert.deepEqual([scan, broken, notZip, ole].map((item) => item.result.reason), ["no-text", "damaged", "damaged", "password"]);
});

test("a workbook becomes one CSV per sheet, with dates, formulas and hidden sheets", async () => {
  const rows = [
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>a &amp; b</t></is></c></row>',
    '<row r="2"><c r="A2" s="1"><v>46053</v></c><c r="B2" s="2"><v>46053.5</v></c><c r="C2" s="3"><v>1.25</v></c><c r="D2" s="4"><v>0.25</v></c></row>',
    '<row r="3"/><row r="4"><c r="A4"/></row>',
    '<row r="5"><c r="A5"><f>SUM(B1:B2)</f><v>7</v></c><c r="B5"><f>NOW()</f></c><c r="C5" t="b"><v>1</v></c><c r="D5" t="e"><v>#DIV/0!</v></c></row>',
  ].join("");
  const { result, texts } = await extract(await sampleXlsx(
    [{ name: "收入/2026", xml: rows }, { name: "Notes", state: "hidden", xml: "<row><c><v>1</v></c><c><v>2</v></c></row>" }],
    {
      sharedStrings: '<si><r><t>say "</t></r><r><t>hi"</t></r><rPh><t>phonetic</t></rPh></si><si><t>two\nlines</t></si>',
      cellFormats: [14, 164, 165, 166],
      numFmts: '<numFmt numFmtId="164" formatCode="yyyy&quot;年&quot;m&quot;月&quot; hh:mm"/><numFmt numFmtId="165" formatCode="[h]:mm"/><numFmt numFmtId="166" formatCode="&quot;days&quot; 0.00"/>',
    },
  ), "xlsx");
  assert.equal(texts[0], [
    '"say ""hi""","two\nlines",,a & b',
    "2026-01-31,2026-01-31 12:00:00,30:00:00,0.25",
    "7,=NOW(),TRUE,#DIV/0!",
    "",
  ].join("\n"));
  assert.equal(texts[1], "1,2\n");
  assert.deepEqual(result.files.map((file) => [file.name, file.sheet, file.hidden]), [
    ["file.xlsx.1-收入_2026.csv", "收入/2026", undefined],
    ["file.xlsx.2-Notes.csv", "Notes", true],
  ]);
  assert.equal(result.missingFormulas, 1);
});

test("dates follow the workbook's 1904 setting, and prefixed XML is read", async () => {
  const [mac, prefixed] = await Promise.all([
    extract(await sampleXlsx([{ name: "A", xml: '<row><c s="1"><v>0</v></c></row>' }], { cellFormats: [14], workbookPr: 'date1904="1"' }), "xlsx"),
    extract(await sampleXlsx([{ name: "A", xml: '<x:row r="1"><x:c r="B1"><x:v>5</x:v></x:c></x:row>' }]), "xlsx"),
  ]);
  assert.equal(mac.texts[0], "1904-01-01\n");
  assert.equal(prefixed.texts[0], ",5\n");
});

test("a sheet of blank formatted rows costs no output", async () => {
  const blank = Array.from({ length: 200_000 }, (_, index) => `<row r="${index + 2}" s="1"/>`).join("");
  const { texts } = await extract(await sampleXlsx([{ name: "A", xml: `<row r="1"><c><v>1</v></c></row>${blank}` }]), "xlsx");
  assert.equal(texts[0], "1\n");
});

test("a zip bomb is refused by what it inflates to", async () => {
  const bomb = await sampleXlsx([{ name: "A", xml: " ".repeat(210 * 1024 * 1024) }]);
  assert.ok(bomb.length < 1024 * 1024);
  assert.equal((await extract(bomb, "xlsx")).result.reason, "too-large");
});

test("XML with a document type is refused", async () => {
  const data = await sampleXlsx([{ name: "A", xml: "" }], { extra: { "xl/sharedStrings.xml": '<!DOCTYPE x [<!ENTITY a "b">]><sst/>' } });
  assert.equal((await extract(data, "xlsx")).result.reason, "damaged");
});

test("Word text is read, and search-breaking radicals become plain characters", async () => {
  const { texts } = await extract(await sampleDocx(["本季度⽀出最⾼", `１２${"长".repeat(2500)}`]), "docx");
  const lines = texts[0].trim().split("\n").filter(Boolean);
  assert.equal(lines[0], "本季度支出最高");
  assert.ok(lines[1].startsWith("１２"), "full-width digits stay");
  assert.ok(lines.every((line) => line.length <= 2000), "long lines are folded");
});

test("a slow document is stopped", async () => {
  assert.equal((await extract(await sampleDocx(["x"]), "docx", { timeoutMs: 1 })).result.reason, "timeout");
});

test("the child cannot write outside its output directory", async (t) => {
  t.mock.method(console, "error", () => {});
  const { result, directory } = await extract(await sampleDocx(["x"]), "docx", { name: "../escaped" });
  assert.equal(result.ok, false);
  assert.equal((await readdir(path.dirname(directory))).includes("escaped.txt"), false);
});
