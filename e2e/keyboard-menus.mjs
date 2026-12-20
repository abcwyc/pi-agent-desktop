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
  const path = browser.locator("#directory-path");
  await path.waitFor();
  assert.ok(await focused(path), "focus moves into the folder browser");
  for (const key of ["Shift+Tab", "Tab"]) {
    await path.focus();
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press(key);
      assert.equal(await focusIn(modal), false, `${key} ${i + 1} left the folder browser for the chooser below`);
    }
  }
  const create = browser.getByRole("button", { name: "New directory", exact: true });
  await create.click();
  const name = browser.getByPlaceholder("Enter a directory name");
  await name.waitFor();
  await page.keyboard.press("Escape");
  await name.waitFor({ state: "detached" });
  assert.equal(await browser.count(), 1, "Escape in the new-folder form leaves the folder browser open");
  assert.ok(await focused(create), "focus returns to New directory");
  // Even with focus lost to the page, Escape reaches only the top layer.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Escape");
  await browser.waitFor({ state: "detached" });
  assert.equal(await modal.count(), 1, "Escape in the folder browser leaves the chooser open");
  assert.ok(await focused(modal.getByRole("button", { name: "Open Folder…" })), "focus returns to Open Folder");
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
  // Settings: Tab stays out of the page behind in both directions, arrows pick a choice.
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  assert.equal(await page.locator("main").count(), 1, "the page has one main landmark");
  await gear.focus();
  await page.keyboard.press("Enter");
  const settings = page.locator(".settings-dialog-backdrop");
  await settings.waitFor();
  assert.equal(await page.locator("main").count(), 1, "Settings adds no second main landmark");
  const behind = () => page.evaluate(() => Boolean(document.querySelector(".app-sidebar, .center-content")
    ?.closest("[data-modal-background]")?.contains(document.activeElement)));
  for (const key of ["Shift+Tab", "Tab"]) {
    await settings.focus();
    for (let i = 0; i < 60; i += 1) {
      await page.keyboard.press(key);
      assert.equal(await behind(), false, `${key} ${i + 1} left Settings for the page behind it`);
    }
  }
  const general = settings.locator(".settings-section-tabs").getByRole("button", { name: "General", exact: true });
  await general.click();
  for (const label of ["Diff display", "Deliver steering messages"]) {
    const group = settings.getByRole("radiogroup", { name: label });
    const checked = group.locator('[aria-checked="true"]');
    await checked.waitFor();
    const before = await checked.innerText();
    for (const key of ["ArrowRight", "ArrowLeft"]) {
      await checked.focus();
      const from = await checked.innerText();
      await page.keyboard.press(key);
      await page.waitForFunction(({ name, text }) => {
        const radios = [...document.querySelectorAll(`[role="radiogroup"][aria-label="${name}"] [role="radio"]`)];
        const active = radios.find((radio) => radio.getAttribute("aria-checked") === "true");
        return active && active.innerText !== text && active === document.activeElement
          && radios.every((radio) => radio.getAttribute("aria-disabled") !== "true");
      }, { name: label, text: from });
    }
    assert.equal(await checked.innerText(), before);
  }
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
  assert.ok(await focused(gear), "focus returns to the gear");
  console.log("PASS: Settings keeps the keyboard inside, and its choices answer to arrows");
  console.log("PASS: project chooser and session menu work from the keyboard");
}
