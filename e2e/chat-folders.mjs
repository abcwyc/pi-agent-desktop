import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAUX_MODEL, FAUX_PROVIDER } from "./send-reply.mjs";

// A folder opened to a chat, end to end: refused, offered above the composer, added in the
// app's dialog, read by the model, kept on reload, removed in the menu, refused again.

const SELECT = "Select this folder";

export async function checkChatFolders(browser, base, { agentDir, artifacts, home }) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "chat-folders-")));
  const folder = join(root, "Expense reports of every department in 2026");
  mkdirSync(folder);
  writeFileSync(join(folder, "e2e-march.txt"), "412");
  const ask = `List folder ${Buffer.from(folder).toString("base64")}`;
  const response = await fetch(`${base}/api/agent/new`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ cwd: join(agentDir, "chats"), type: "prompt", message: ask, provider: FAUX_PROVIDER, modelId: FAUX_MODEL }),
  });
  const { sessionId } = await response.json();
  assert.ok(sessionId, `POST /api/agent/new -> ${response.status}`);

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await page.goto(`${base}/?session=${sessionId}`, { waitUntil: "domcontentloaded" });
    const chat = page.locator(".chat-scroll-container");
    const composer = page.locator("textarea").last();
    const prompt = page.locator(".chat-shell-prompt");
    const chip = page.getByRole("button", { name: "Change reasoning level" });
    const menu = page.locator(".composer-run-menu");
    const shot = async (name) => {
      for (const [size, width] of [["narrow", 390], ["desktop", 1280]]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(600);
        await page.screenshot({ path: join(artifacts, `folders-${name}-${size}.png`) });
      }
    };
    const choose = async (path) => {
      const dialog = page.getByRole("dialog");
      await dialog.locator("input").first().fill(path);
      await dialog.locator("input").first().press("Enter");
    };

    await prompt.getByText("This needs files outside the chat's folder.").waitFor();
    await shot("prompt");
    await prompt.getByRole("button", { name: "Add folder…" }).click();
    await choose(folder);
    await page.getByRole("dialog").getByRole("button", { name: SELECT }).click();
    await chat.getByText(/I added the folder “Expense reports/).waitFor();
    await composer.waitFor();
    await page.locator('button[data-action="send"]').waitFor();
    await composer.fill(ask);
    await composer.press("Enter");
    await chat.getByText(/E2E listed: e2e-march\.txt/).first().waitFor();
    assert.equal(await prompt.count(), 0, "nothing left to ask");

    await page.reload({ waitUntil: "domcontentloaded" });
    await chat.getByText(/E2E listed: e2e-march\.txt/).first().waitFor();
    await chip.getByText(/1 folder/).waitFor();
    for (const [size, width] of [["narrow", 390], ["desktop", 1280]]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(600);
      if (size === "narrow") await page.getByRole("button", { name: "More controls" }).click();
      await chip.click();
      const add = menu.getByRole("menuitem", { name: "Add folder…" });
      await add.scrollIntoViewIfNeeded();
      const box = await menu.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, `the menu fits at ${width}px: ${JSON.stringify(box)}`);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(artifacts, `folders-menu-${size}.png`) });
      await page.keyboard.press("Escape");
    }

    await chip.click();
    await menu.getByRole("menuitem", { name: /^Remove Expense/ }).click();
    await menu.locator(".chat-folder-row").waitFor({ state: "detached" });
    // A place with logins in it is refused, and the dialog says why.
    await menu.getByRole("menuitem", { name: "Add folder…" }).click();
    await choose(home);
    await page.getByRole("dialog").getByRole("button", { name: SELECT }).click();
    await page.getByRole("dialog").getByText(/may hold logins or app data/).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });

    await composer.fill(ask);
    await composer.press("Enter");
    await prompt.getByText("This needs files outside the chat's folder.").waitFor();

    // A chat that has not started: the folder comes first, then the message.
    await page.locator(".sidebar-chats-header").hover();
    await page.locator(".sidebar-chats-header").getByRole("button", { name: "New chat", exact: true }).click();
    await chat.getByText(/E2E listed/).first().waitFor({ state: "detached" });
    await chip.click();
    await menu.getByRole("menuitem", { name: "Add folder…" }).click();
    await choose(folder);
    await page.getByRole("dialog").getByRole("button", { name: SELECT }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await chip.getByText(/1 folder/).waitFor();
    await page.emulateMedia({ colorScheme: "dark" });
    await chip.click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(artifacts, "folders-new-chat-dark.png") });
    await page.keyboard.press("Escape");
    await composer.fill(ask);
    await composer.press("Enter");
    await chat.getByText(/E2E listed: e2e-march\.txt/).first().waitFor();
    await chip.getByText(/1 folder/).waitFor();
    console.log("PASS: chat folder -> refused -> added -> read -> kept on reload -> removed -> refused");
  } finally {
    await context.close();
    rmSync(root, { recursive: true, force: true });
  }
}
