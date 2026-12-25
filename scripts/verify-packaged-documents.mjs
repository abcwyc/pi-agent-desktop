#!/usr/bin/env node
/**
 * Verifies that the *packaged* server `npm run desktop:prepare` stages can read
 * PDF, Excel and Word files, using the Node runtime bundled with it.
 *
 * bin/document-text.mjs and its parsers are staged by hand (prepare-desktop.mjs),
 * out of the file tracer's sight. pdfjs-dist is a subset, and most CJK PDFs name a
 * predefined character map instead of carrying one: without `cmaps/` pdf.js does
 * not fail, it returns an empty page. So the check is on the text itself.
 *
 *   npm run desktop:prepare && node scripts/verify-packaged-documents.mjs
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CJK_PDF_SAMPLES, sampleDocx, samplePdf, sampleXlsx } from "../lib/__fixtures__/document-samples.mjs";

const resourcesDir = join(dirname(dirname(fileURLToPath(import.meta.url))), "src-tauri", "resources");
const serverDir = join(resourcesDir, "server");
const script = join(serverDir, "bin", "document-text.mjs");
const node = [
  join(resourcesDir, "Pi Agent Server.app", "Contents", "MacOS", "node"),
  join(resourcesDir, "node", "node"),
  join(resourcesDir, "node", "node.exe"),
].find((candidate) => existsSync(candidate));

if (!node || !existsSync(script)) {
  console.error("verify-packaged-documents: no staged server; run `npm run desktop:prepare` first");
  process.exit(1);
}

const samples = [
  ...CJK_PDF_SAMPLES.map((sample) => ({ label: `pdf ${sample.name}`, kind: "pdf", data: samplePdf(sample), text: sample.text })),
  { label: "xlsx", kind: "xlsx", data: await sampleXlsx([{ name: "收入", xml: '<row r="1"><c r="A1" t="inlineStr"><is><t>支出</t></is></c><c r="B1"><v>12.5</v></c></row>' }]), text: "支出,12.5" },
  { label: "docx", kind: "docx", data: await sampleDocx(["第三章结论"]), text: "第三章结论" },
];

const work = realpathSync(mkdtempSync(join(tmpdir(), "pi-documents-")));
let failed = false;
try {
  for (const [index, sample] of samples.entries()) {
    const directory = join(work, String(index));
    mkdirSync(directory);
    const input = join(directory, `sample.${sample.kind}`);
    writeFileSync(input, sample.data);
    // The flags lib/document-text.ts uses.
    const { stdout, stderr, error } = spawnSync(node, [
      "--permission",
      `--allow-fs-read=${join(realpathSync(serverDir), "*")}`,
      `--allow-fs-read=${join(directory, "*")}`,
      `--allow-fs-write=${join(directory, "*")}`,
      script, input, directory, `sample.${sample.kind}`, sample.kind,
    ], { encoding: "utf8", timeout: 60_000, env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) } });
    let text = "";
    try {
      text = readFileSync(join(directory, JSON.parse(stdout).files[0].name), "utf8");
    } catch {
      text = `${stdout}${stderr}${error ?? ""}`;
    }
    const ok = text.includes(sample.text);
    failed ||= !ok;
    console.log(`${ok ? "ok  " : "FAIL"} ${sample.label}${ok ? "" : `: ${text.slice(0, 1000)}`}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
