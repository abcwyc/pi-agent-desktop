import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { sampleDocx, sampleXlsx } from "./__fixtures__/document-samples.mjs";

const jiti = createJiti(import.meta.url);
const { chatDocumentFileName, chatDocumentStagingDir, claimChatDocuments, stageChatDocument } = await jiti.import("./chat-document-store.ts");
const { chatDocumentBlockText, chatDocumentInfo, chatDocumentKey } = await jiti.import("./chat-documents.ts");
const { composeMessageWithAttachedFiles, splitMessageForComposer } = await jiti.import("./chat-attachments.ts");
const { saveAttachedFilesToFolder } = await jiti.import("./chat-attachment-files.ts");
const { ChatFileGrants } = await jiti.import("./chat-file-access.ts");

const packageRoot = path.dirname(import.meta.dirname);
const temporary = () => mkdtemp(path.join(os.tmpdir(), "pi-chat-documents-"));
const messageFor = (document, text = "summarise") => composeMessageWithAttachedFiles(text, [{ name: document.name, text: chatDocumentBlockText(document) }]);

test("a sent document leaves its original, byte for byte, and its text in the chat folder", async () => {
  const [agentDir, folder] = [await temporary(), await temporary()];
  const original = await sampleDocx(["第三章结论", "/etc/hosts"]);
  const { document } = await stageChatDocument(original, "报告.docx", "docx", { agentDir, packageRoot });
  assert.equal(document.complete, true);
  const message = messageFor(document);
  claimChatDocuments(folder, message, agentDir);
  // The text-file copy must not write the block over the document's name.
  assert.deepEqual(saveAttachedFilesToFolder(folder, message), []);
  const directory = path.join(folder, "attachments", document.key);
  assert.deepEqual((await readdir(directory)).sort(), ["报告.docx", "报告.docx.txt"]);
  assert.deepEqual(await readFile(path.join(directory, "报告.docx")), original);
  assert.match(await readFile(path.join(directory, "报告.docx.txt"), "utf8"), /第三章结论/);

  // Queued messages are claimed twice, and a restored one is claimed after the stage is gone.
  await rm(chatDocumentStagingDir(agentDir), { recursive: true });
  claimChatDocuments(folder, message, agentDir);
  const restored = splitMessageForComposer(message);
  assert.equal(chatDocumentKey(restored.files[0].text), document.key);

  const grants = new ChatFileGrants();
  grants.noteUserText(message);
  assert.equal(grants.allows("/etc/hosts", folder), false, "a path inside a document grants nothing");
});

test("a long document shows its beginning and names the full text", async () => {
  const agentDir = await temporary();
  const { document } = await stageChatDocument(await sampleDocx(Array.from({ length: 3000 }, (_, i) => `line ${i} of the report`)), "long.docx", "docx", { agentDir, packageRoot });
  assert.equal(document.complete, false);
  const block = chatDocumentBlockText(document);
  assert.ok(block.length < 9 * 1024);
  assert.match(block, new RegExp(`Full text: attachments/${document.key}/long\\.docx\\.txt\\]`));
  assert.match(block, /only the beginning/);
  // The same file again is answered from the stage; a chat without a folder cannot take it.
  assert.equal((await stageChatDocument(await readFile(path.join(chatDocumentStagingDir(agentDir), document.key, "long.docx")), "long.docx", "docx", { agentDir, packageRoot: "/nonexistent" })).document.key, document.key);
});

test("a workbook's block lists its sheets and what to be careful about", async () => {
  const agentDir = await temporary();
  const data = await sampleXlsx([{ name: "A", xml: "<row><c><f>NOW()</f></c></row>" }, { name: "B", state: "hidden", xml: "<row><c><v>1</v></c></row>" }]);
  const block = chatDocumentBlockText((await stageChatDocument(data, "b.xlsx", "xlsx", { agentDir, packageRoot })).document);
  assert.match(block, /^\[Excel workbook, 2 sheets\. Original: /);
  assert.match(block, /1 formula had no saved result/);
  assert.match(block, /hidden sheets: B/);
  assert.match(block, /--- sheet: A ---\n=NOW\(\)/);
});

test("a document whose stage expired refuses the message", async () => {
  const [agentDir, folder] = [await temporary(), await temporary()];
  const { document } = await stageChatDocument(await sampleDocx(["one"]), "one.docx", "docx", { agentDir, packageRoot });
  const week = 7 * 24 * 60 * 60 * 1000;
  await stageChatDocument(await sampleDocx(["two"]), "two.docx", "docx", { agentDir, packageRoot, now: Date.now() + week + 60_000 });
  assert.equal(existsSync(path.join(chatDocumentStagingDir(agentDir), document.key)), false);
  assert.throws(() => claimChatDocuments(folder, messageFor(document), agentDir), /"one\.docx" is no longer available/);
  assert.deepEqual(await readdir(folder), []);
});

test("an ordinary attachment is not taken for a document", async () => {
  const folder = await temporary();
  claimChatDocuments(folder, composeMessageWithAttachedFiles("x", [{ name: "a.txt", text: "see [PDF. Original: attachments/0123456789abcdef/a.pdf]" }]), folder);
  assert.deepEqual(await readdir(folder), []);
});

test("the labels are read back from the header, with or without a folder", () => {
  const document = { key: "0123456789abcdef", kind: "pdf", name: "a, 9 pages.pdf", files: [{ name: "a.pdf.txt" }], pages: 12, emptyPages: 3, text: "[Note: 7 pages had no readable text", complete: true };
  for (const hasFolder of [true, false]) {
    assert.deepEqual(chatDocumentInfo("a.pdf", chatDocumentBlockText(document, hasFolder)), { kind: "pdf", count: 12, emptyPages: 3 });
  }
  const sheet = { ...document, kind: "xlsx", pages: undefined, emptyPages: 0, sheets: 1 };
  assert.deepEqual(chatDocumentInfo("b.xlsx", chatDocumentBlockText(sheet)), { kind: "xlsx", count: 1 });
  const word = { ...sheet, kind: "docx", sheets: undefined };
  assert.deepEqual(chatDocumentInfo("c.docx", chatDocumentBlockText(word)), { kind: "docx" });
  assert.equal(chatDocumentInfo("a.txt", "[PDF, 3 pages]\n\nx"), null);
  assert.equal(chatDocumentInfo("old.docx", "text from before documents were kept"), null);
});

test("names are safe and short", () => {
  assert.equal(chatDocumentFileName("../../a;b].PDF", "pdf"), "a_b_.pdf");
  assert.equal(chatDocumentFileName(".pdf", "pdf"), "pdf.pdf");
  assert.equal(chatDocumentFileName("...", "pdf"), "document.pdf");
  assert.ok(Buffer.byteLength(chatDocumentFileName(`${"长".repeat(300)}.xlsx`, "xlsx")) <= 105);
});
