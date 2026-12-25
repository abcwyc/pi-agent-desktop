/**
 * What a limited chat was refused. The server starts the reason with one of these markers,
 * and the conversation page uses it to offer the permission right where the need came up:
 * "allow this chat to use my computer" for a shell, "add folder" for a path outside the
 * folders the chat may read. Client-safe.
 */
export const CHAT_SHELL_BLOCK_MARKER = "[chat-no-shell]";
export const CHAT_FOLDER_BLOCK_MARKER = "[chat-folder-closed]";

interface ToolResultLike {
  role: string;
  content?: unknown;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (block && typeof block === "object" && (block as { type?: string }).type === "text"
      ? String((block as { text?: unknown }).text ?? "")
      : ""))
    .join("");
}

function lastTurnHit(messages: readonly ToolResultLike[], marker: string): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === "user") return false;
    if (message.role === "toolResult" && textOf(message.content).includes(marker)) return true;
  }
  return false;
}

/** Whether a shell call was refused during the latest turn (after the last user message). */
export function lastTurnHitChatShellBlock(messages: readonly ToolResultLike[]): boolean {
  return lastTurnHit(messages, CHAT_SHELL_BLOCK_MARKER);
}

/** Whether a path outside the chat's folders was refused during the latest turn. */
export function lastTurnHitChatFolderBlock(messages: readonly ToolResultLike[]): boolean {
  return lastTurnHit(messages, CHAT_FOLDER_BLOCK_MARKER);
}
