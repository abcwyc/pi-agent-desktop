type HistoryCommand = "undo" | "redo";

type HistoryKeyEvent = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing" | "defaultPrevented" | "target" | "preventDefault"
>;

function historyCommand(event: HistoryKeyEvent): HistoryCommand | null {
  if (!event.ctrlKey || event.metaKey || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && !event.shiftKey) return "redo";
  return null;
}

/**
 * Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y in a text field of the Linux desktop app.
 *
 * WebKitGTK keeps an undo history but binds no keys to it (its
 * KeyBindingTranslator has cut, copy, paste and select all only): the embedding
 * app is expected to, and Tauri's webview does not (#335). Call it from a
 * listener on `window`, so a field that handles the key itself, such as the
 * terminal, comes first. Returns whether it took the key.
 */
export function handleEditHistoryShortcut(
  event: HistoryKeyEvent,
  run: (command: HistoryCommand) => void = (command) => { document.execCommand(command); },
): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  const command = historyCommand(event);
  if (!command) return false;
  const target = event.target as HTMLElement | null;
  if (!target || (target.tagName !== "TEXTAREA" && target.tagName !== "INPUT" && !target.isContentEditable)) return false;
  if (target.closest?.(".xterm")) return false;
  event.preventDefault();
  run(command);
  return true;
}
