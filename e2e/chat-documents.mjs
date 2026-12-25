import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CJK_PDF_SAMPLES, sampleDocx, samplePdf, sampleXlsx } from "../lib/__fixtures__/document-samples.mjs";
import { FAUX_MODEL, FAUX_PROVIDER, FULL_TEXT_REPLY } from "./send-reply.mjs";

// A document attached to a chat, end to end: the parser child process, the stage, the chat's
// folder, and the sandboxed `read` the model continues with. Runs after checkSendReply, whose
// extension provides the model: given a message that names a full text, it reads the end of
// that file with the `read` tool and repeats what it got.

export async function checkChatDocuments(browser, base, { agentDir, artifacts }) {
  const chatRoot = join(agentDir, "chats");
  const startChat = async (message) => {
    const response = await fetch(`${base}/api/agent/new`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ cwd: chatRoot, type: "prompt", message, provider: FAUX_PROVIDER, modelId: FAUX_MODEL }),
    });
    const body = await response.json();
    assert.ok(response.ok && body.success, `POST /api/agent/new -> ${response.status} ${JSON.stringify(body)}`);
    return body.sessionId;
  };
  const attachmentsOf = (keyword) => readdirSync(chatRoot)
    .map((name) => join(chatRoot, name, "attachments"))
    .filter((directory) => existsSync(directory))
    .flatMap((directory) => readdirSync(directory).map((key) => join(directory, key)))
    .find((directory) => existsSync(join(directory, keyword)));

  // A new chat: the PDF is staged before the chat's folder exists.
  const sample = CJK_PDF_SAMPLES[0];
  const pdf = samplePdf(sample);
  const upload = await fetch(`${base}/api/chat-attachments/documents`, {
    method: "POST",
    headers: { Origin: base, "X-File-Name": encodeURIComponent("报告.pdf"), "X-File-Type": "application/pdf" },
    body: pdf,
  });
  const { document, error } = await upload.json();
  assert.ok(upload.ok, `the PDF was read: ${upload.status} ${error}`);
  assert.ok(document.text.includes(sample.text), document.text);
  const sessionId = await startChat([
    `<attached_file name="报告.pdf">`,
    `[PDF, 1 page. Original: attachments/${document.key}/报告.pdf]`,
    `[Full text: attachments/${document.key}/报告.pdf.txt]`,
    "", document.text, "</attached_file>", "", "Summarise it",
  ].join("\n"));
  const staged = attachmentsOf("报告.pdf");
  assert.ok(staged, "the PDF is in the chat's folder");
  assert.deepEqual(readFileSync(join(staged, "报告.pdf")), Buffer.from(pdf), "the original is unchanged");

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await page.goto(`${base}/?session=${sessionId}`, { waitUntil: "domcontentloaded" });
    const chat = page.locator(".chat-scroll-container");
    await chat.getByText(FULL_TEXT_REPLY).first().waitFor();
    assert.ok((await chat.innerText()).includes(sample.text), "the model read the PDF's text file");

    // The composer path, with a document too long to go into the message whole.
    await page.locator('button[data-action="send"]').waitFor();
    const lines = Array.from({ length: 3000 }, (_, index) => `Line ${index} of the plan`);
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "plan.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: await sampleDocx([...lines, "E2E last line of the plan"]),
    });
    // Page counts replace the size, and the text of a document is not offered as message text.
    const chip = page.locator(".composer-file-chip", { hasText: "plan.docx" });
    await chip.getByText("Word", { exact: true }).waitFor();
    assert.equal(await chip.locator(".composer-file-action").count(), 1);
    assert.match(await chat.locator(".message-attached-file-size").first().innerText(), /PDF · 1 page/);
    const composer = page.locator("textarea").last();
    await composer.fill("What does it end with?");
    await composer.press("Enter");
    await chat.getByText("E2E last line of the plan", { exact: false }).first().waitFor();
    assert.deepEqual(readdirSync(attachmentsOf("plan.docx")).sort(), ["plan.docx", "plan.docx.txt"]);

    // A file that cannot be read says so and attaches nothing.
    await page.locator('input[type="file"]').first().setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.5 no") });
    await page.getByText(/broken\.pdf.*damaged/).first().waitFor();
    assert.equal(await page.locator(".composer-file-chip").count(), 0);

    // While a document is being read the message cannot leave without it, and reading can stop.
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/chat-attachments/documents", async (route) => { await held; await route.continue().catch(() => {}); });
    const workbook = (name) => ({ name, mimeType: "application/octet-stream", buffer: sheet });
    const sheet = await sampleXlsx([{ name: "A", xml: "<row><c><v>1</v></c></row>" }, { name: "B", xml: "<row><c><v>2</v></c></row>" }]);
    await page.locator('input[type="file"]').first().setInputFiles([workbook("budget.xlsx"), workbook("A long name for the spending plan of every department in 2026.xlsx")]);
    await composer.fill("E2E waits for the document");
    const send = page.locator('button[data-action="send"]');
    assert.equal(await page.getByText("Reading…").count(), 2);
    assert.equal(await send.isDisabled(), true);
    assert.equal(await page.getByText(/broken\.pdf/).count(), 0, "a new batch replaces the last notice");
    await composer.press("Enter");
    assert.equal(await composer.inputValue(), "E2E waits for the document", "Enter does not send either");
    for (const [name, width] of [["desktop", 1280], ["narrow", 390]]) {
      await page.setViewportSize({ width, height: 800 });
      // The side panels slide when the layout changes.
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(artifacts, `documents-reading-${name}.png`) });
    }
    await page.getByRole("button", { name: "Stop reading budget.xlsx" }).click();
    release();
    await page.locator(".composer-file-chip", { hasText: "Excel · 2 sheets" }).waitFor();
    assert.equal(await page.locator(".composer-file-chip", { hasText: "budget.xlsx" }).count(), 0, "a stopped file is not attached");
    assert.equal(await send.isEnabled(), true);
    for (const [name, width] of [["narrow", 390], ["desktop", 1280]]) {
      await page.setViewportSize({ width, height: 800 });
      // The side panels slide when the layout changes.
      await page.waitForTimeout(800);
      const box = await page.locator(".composer-file-chip").first().boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, `the chip fits at ${width}px`);
      await page.screenshot({ path: join(artifacts, `documents-ready-${name}.png`) });
    }
    console.log("PASS: chat documents -> parser -> stage -> chat folder -> model reads the full text");
  } finally {
    await context.close();
  }
}
