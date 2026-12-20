import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { handleRadioGroupKeyDown, radioTabIndex } from "./radio-group.ts";

function group(count, { saving = false } = {}) {
  const log = [];
  const radios = Array.from({ length: count }, (_, i) => ({
    focus: () => log.push(`focus ${i}`), click: () => log.push(`click ${i}`), getAttribute: () => (saving ? "true" : null),
  }));
  const press = (key, from) => {
    log.length = 0;
    let prevented = false;
    handleRadioGroupKeyDown({ key, target: radios[from], currentTarget: { querySelectorAll: () => radios }, preventDefault: () => { prevented = true; } });
    return [prevented, ...log];
  };
  return press;
}

test("arrows, Home and End move to a choice and pick it, wrapping at the ends", () => {
  const press = group(3);
  assert.deepEqual(press("ArrowRight", 0), [true, "focus 1", "click 1"]);
  assert.deepEqual(press("ArrowDown", 2), [true, "focus 0", "click 0"]);
  assert.deepEqual(press("ArrowLeft", 0), [true, "focus 2", "click 2"]);
  assert.deepEqual(press("ArrowUp", 2), [true, "focus 1", "click 1"]);
  assert.deepEqual(press("Home", 2), [true, "focus 0", "click 0"]);
  assert.deepEqual(press("End", 0), [true, "focus 2", "click 2"]);
  assert.deepEqual(press("Tab", 0), [false]);
  assert.deepEqual(press("Enter", 0), [false]);
});

test("a choice being saved stays, and the page does not scroll", () => {
  assert.deepEqual(group(2, { saving: true })("ArrowRight", 0), [true]);
});

test("the group has one Tab stop: the picked choice, or the first while none is", () => {
  assert.deepEqual([0, 1].map((i) => radioTabIndex(i === 1, i, true)), [-1, 0]);
  assert.deepEqual([0, 1].map((i) => radioTabIndex(false, i, false)), [0, -1]);
});

test("every radiogroup of buttons uses it", () => {
  const dir = new URL("../components/", import.meta.url);
  for (const name of readdirSync(dir, { recursive: true }).filter((file) => file.endsWith(".tsx"))) {
    const source = readFileSync(new URL(name.replaceAll("\\", "/"), dir), "utf8");
    const buttons = source.match(/role="radio"/g) ?? [];
    if (buttons.length === 0) continue;
    assert.match(source, /onKeyDown=\{handleRadioGroupKeyDown\}/, name);
    const tags = source.match(/<button\b[^]*?role="radio"[^]*?onClick=/g) ?? [];
    assert.equal(tags.filter((tag) => tag.includes("tabIndex=")).length, buttons.length, `${name}: one Tab stop per group`);
  }
});
