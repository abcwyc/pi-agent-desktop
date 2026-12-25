"use client";

import { useI18n } from "@/hooks/useI18n";

/**
 * Shown above the composer when the model asked for something the chat does not have: a shell
 * (one click lets this chat use the computer) or a folder it cannot read. Either way the
 * model is then asked to carry on.
 */
export function ChatShellPrompt({
  need = "shell",
  busy,
  error,
  onAllow,
}: {
  need?: "shell" | "folder";
  busy: boolean;
  error: string | null;
  onAllow: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="chat-shell-prompt-wrap">
      <div className="chat-shell-prompt" role="status">
        <span className="chat-shell-prompt-text">{t(need === "folder" ? "chat.chatFolderPromptText" : "chat.chatShellPromptText")}</span>
        <button type="button" className="chat-shell-prompt-button" onClick={onAllow} disabled={busy} aria-busy={busy || undefined}>
          {t(need === "folder" ? "chat.chatFolderAdd" : "chat.chatShellPromptAllow")}
        </button>
      </div>
      {error && <div role="alert" className="chat-shell-prompt-error">{error}</div>}
    </div>
  );
}
