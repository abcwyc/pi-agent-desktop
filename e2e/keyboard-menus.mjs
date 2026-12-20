import assert from "node:assert/strict";
import { join } from "node:path";

/** The project chooser and the session menu, by keyboard: focus goes in, one Escape closes one layer, focus comes back. */
export async function checkKeyboardMenus(page, artifacts) {
  const add = page.locator('button.sidebar-project-tree-add[aria-label="Add project"]');
  const modal = page.locator(".project-picker-modal-overlay");
  const focusIn = (locator) => locator.evaluate((node) => node.contains(document.activeElement));
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const open = async () => {
    await add.focus();
    await page.keyboard.press("Enter");
    await modal.waitFor();
    assert.ok(await focusIn(modal), "focus moves into the project chooser");
  };

  await open();
  await page.screenshot({ path: join(artifacts, "project-chooser.png") });
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  assert.ok(await focused(add), "focus returns to Add project");

  await open();
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await modal.waitFor({ state: "detached" });
  assert.ok(await focused(add), "the close button returns focus too");

  // The folder browser and its new-folder form open above: one Escape closes one of them.
  await open();
  await modal.getByRole("button", { name: "Open Folder…" }).click();
  const browser = page.locator(".directory-picker-backdrop");
  await browser.locator("#directory-path").waitFor();
  await browser.getByRole("button", { name: "New directory", exact: true }).click();
  const name = browser.getByPlaceholder("Enter a directory name");
  await name.waitFor();
  await page.keyboard.press("Escape");
  await name.waitFor({ state: "detached" });
  assert.equal(await browser.count(), 1, "Escape in the new-folder form leaves the folder browser open");
  await browser.locator("#directory-path").focus();
  await page.keyboard.press("Escape");
  await browser.waitFor({ state: "detached" });
  assert.equal(await modal.count(), 1, "Escape in the folder browser leaves the chooser open");
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });

  const trigger = page.getByRole("button", { name: "Session actions", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Compact context", exact: true });
  await item.waitFor();
  assert.ok(await focused(item), "focus moves to the first session action");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  assert.ok(await focused(trigger), "focus returns to Session actions");
  console.log("PASS: project chooser and session menu work from the keyboard");
}
