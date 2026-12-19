import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url);
const { handleEditHistoryShortcut } = await jiti.import("./edit-history-shortcut.ts");

function press(key, overrides = {}) {
  const event = {
    key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, defaultPrevented: false,
    target: { tagName: "TEXTAREA", closest: () => null },
    preventDefault() { this.defaultPrevented = true; },
    ...overrides,
  };
  const before = event.defaultPrevented;
  const commands = [];
  const taken = handleEditHistoryShortcut(event, (command) => commands.push(command));
  assert.equal(taken, commands.length === 1);
  assert.equal(event.defaultPrevented, before || taken);
  return commands[0] ?? null;
}

test("the undo and redo keys run the field's own history (#335)", () => {
  assert.equal(press("z"), "undo");
  assert.equal(press("Z"), "undo", "caps lock");
  assert.equal(press("Z", { shiftKey: true }), "redo");
  assert.equal(press("y"), "redo");
  assert.equal(press("z", { target: { tagName: "INPUT" } }), "undo");
  assert.equal(press("z", { target: { tagName: "DIV", isContentEditable: true } }), "undo");
});

test("other keys, handled keys and an open IME composition are left alone", () => {
  assert.equal(press("z", { ctrlKey: false }), null);
  assert.equal(press("z", { altKey: true }), null);
  assert.equal(press("z", { metaKey: true }), null);
  assert.equal(press("a"), null);
  assert.equal(press("z", { defaultPrevented: true }), null);
  assert.equal(press("z", { isComposing: true }), null);
});

test("outside a text field, and in the terminal, the key is not taken", () => {
  assert.equal(press("z", { target: { tagName: "BUTTON" } }), null);
  assert.equal(press("z", { target: null }), null);
  assert.equal(press("z", { target: { tagName: "TEXTAREA", closest: (selector) => (selector === ".xterm" ? {} : null) } }), null);
});
