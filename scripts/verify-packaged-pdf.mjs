#!/usr/bin/env node
/**
 * Verifies that the *packaged* server `npm run desktop:prepare` stages can read
 * the text of a CJK PDF, using the Node runtime bundled with it.
 *
 * pdfjs-dist is staged as a hand-picked subset (stagePdfjs in
 * prepare-desktop.mjs), and most CJK PDFs name a predefined character map
 * instead of carrying one. Without `cmaps/` pdf.js does not fail: it returns an
 * empty page, which would look like a scan. So the samples here use the
 * predefined maps and the check is on the text itself.
 *
 *   npm run desktop:prepare && node scripts/verify-packaged-pdf.mjs
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const resourcesDir = join(dirname(dirname(scriptPath)), "src-tauri", "resources");
const pdfjsDir = join(resourcesDir, "server", "node_modules", "pdfjs-dist");

const NODE_CANDIDATES = [
  join(resourcesDir, "Pi Agent Server.app", "Contents", "MacOS", "node"),
  join(resourcesDir, "node", "node"),
  join(resourcesDir, "node", "node.exe"),
];

/** Text drawn with a font that is not embedded; `hex` is the text in the map's own encoding. */
const SAMPLES = [
  { name: "UniGB-UCS2-H", ordering: "GB1", hex: "7b2c4e097ae07ed38bbaff1a652f51fa67009ad8", text: "第三章结论：支出最高" },
  { name: "GBK-EUC-H", ordering: "GB1", hex: "b5dac8fdd5c2bde1c2dba3bad6a7b3f6d7eeb8df", text: "第三章结论：支出最高" },
  // Glyph numbers only: readable only through Adobe-GB1-UCS2.
  { name: "Identity-H", ordering: "GB1", hex: "11cf", text: "中" },
  { name: "ETen-B5-H", ordering: "CNS1", hex: "b5b2bdd7a4e4a558b3ccb0aa", text: "結論支出最高" },
];

function samplePdf({ name, ordering, hex }) {
  const content = `BT /F1 20 Tf 60 760 Td <${hex}> Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /Font /Subtype /Type0 /BaseFont /Sample /Encoding /${name} /DescendantFonts [6 0 R] >>`,
    `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Sample /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 4 >> /DW 1000 /FontDescriptor 7 0 R >>`,
    "<< /Type /FontDescriptor /FontName /Sample /Flags 6 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>",
  ];
  let pdf = "%PDF-1.5\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

function sizeOf(path) {
  const stat = statSync(path);
  return stat.isDirectory() ? readdirSync(path).reduce((sum, name) => sum + sizeOf(join(path, name)), 0) : stat.size;
}

/** Runs under the bundled Node. */
async function readSamples() {
  const build = join(pdfjsDir, "legacy", "build");
  const { getDocument, GlobalWorkerOptions } = await import(pathToFileURL(join(build, "pdf.min.mjs")).href);
  GlobalWorkerOptions.workerSrc = pathToFileURL(join(build, "pdf.worker.min.mjs")).href;
  // pdf.js requires the trailing slash and accepts "/" on Windows too.
  const cMapUrl = `${join(pdfjsDir, "cmaps").replaceAll("\\", "/")}/`;
  let failed = false;
  for (const sample of SAMPLES) {
    const task = getDocument({ data: samplePdf(sample), cMapUrl, cMapPacked: true, useSystemFonts: false, verbosity: 0 });
    const page = await (await task.promise).getPage(1);
    const text = (await page.getTextContent()).items.map((item) => item.str).join("");
    await task.destroy();
    const ok = text === sample.text;
    failed ||= !ok;
    console.log(`${ok ? "ok  " : "FAIL"} ${sample.name}: ${JSON.stringify(text)}`);
  }
  if (failed) process.exitCode = 1;
}

if (process.argv.includes("--child")) {
  await readSamples();
} else {
  const node = NODE_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!node || !existsSync(pdfjsDir)) {
    console.error("verify-packaged-pdf: no staged server; run `npm run desktop:prepare` first");
    process.exit(1);
  }
  console.log(`node: ${node}`);
  console.log(`pdfjs-dist staged: ${(sizeOf(pdfjsDir) / (1024 * 1024)).toFixed(2)} MB`);
  const { status, error } = spawnSync(node, [scriptPath, "--child"], { stdio: "inherit", timeout: 60_000 });
  if (error) console.error(`verify-packaged-pdf: ${error.message}`);
  process.exit(status ?? 1);
}
