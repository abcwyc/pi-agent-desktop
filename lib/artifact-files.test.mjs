import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { parseArtifactFileInput, saveArtifactFile } = await jiti.import("./artifact-files.ts");

const root = await mkdtemp(path.join(os.tmpdir(), "pi-web-artifact-files-"));
test.after(() => rm(root, { recursive: true, force: true }));

const html = (body) => `<!DOCTYPE html><meta charset="utf-8">${body}`;
const input = (overrides = {}) => ({ sessionId: "s1", identifier: "report", type: "html", lang: "html", content: html("one"), ...overrides });

test("reuses a file with the same content and never overwrites another", async () => {
  const first = await saveArtifactFile(input(), root);
  assert.equal(first, path.join(root, "s1", "report.html"));
  assert.equal(await saveArtifactFile(input(), root), first);

  const second = await saveArtifactFile(input({ content: html("two") }), root);
  assert.equal(second, path.join(root, "s1", "report-2.html"));

  await writeFile(first, "edited by the user");
  assert.equal(await saveArtifactFile(input(), root), path.join(root, "s1", "report-3.html"));
  assert.equal(await readFile(first, "utf8"), "edited by the user");
});

test("keeps every name inside the session's folder", async () => {
  for (const identifier of ["../../etc/passwd", "/abs", "..", "", "CON", "报告 v1.0"]) {
    const saved = await saveArtifactFile(input({ sessionId: "s2", identifier, content: html(identifier) }), root);
    assert.equal(path.dirname(saved), path.join(root, "s2"), identifier);
    assert.match(path.basename(saved), /^[\p{L}\p{N}_-]+\.html$/u);
    assert.notEqual(path.basename(saved), "CON.html");
  }
});

test("marks a page without a charset as UTF-8", async () => {
  const saved = await saveArtifactFile(input({ sessionId: "s3", content: "<h1>报告</h1>" }), root);
  assert.equal(await readFile(saved, "utf8"), "\uFEFF<h1>报告</h1>");
  const declared = await saveArtifactFile(input({ sessionId: "s4" }), root);
  assert.equal(await readFile(declared, "utf8"), html("one"));
});

test("rejects bodies that do not describe an artifact", () => {
  assert.deepEqual(parseArtifactFileInput({ ...input(), action: "reveal" }), input());
  for (const bad of [null, "x", input({ sessionId: "../x" }), input({ sessionId: "" }), input({ type: "exe" }), input({ content: 1 })]) {
    assert.equal(parseArtifactFileInput(bad), null);
  }
});
