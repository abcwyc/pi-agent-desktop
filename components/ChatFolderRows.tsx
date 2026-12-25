"use client";

import type { ChatFoldersControls } from "@/hooks/useChatFolders";
import { useI18n } from "@/hooks/useI18n";
import { shortenPath } from "@/lib/display-path";
import { FolderIcon } from "./FileIcons";

/** The folders this chat may read, in the composer's run menu: one row each, and one to add. */
export function ChatFolderRows({ folders, onAdd }: { folders: ChatFoldersControls; onAdd: () => void }) {
  const { t } = useI18n();
  if (folders.folders.length === 0 && !folders.canAdd) return null;
  return (
    <div role="group" aria-label={t("chat.chatFoldersHeading")} className="chat-folder-rows">
      <div className="composer-menu-heading">{t("chat.chatFoldersHeading")}</div>
      {folders.folders.map((folder) => (
        <div key={folder.path} className="chat-folder-row" title={folder.path}>
          <FolderIcon size={14} />
          <span className="chat-folder-name">{folder.name}</span>
          {folder.status === "ok"
            ? <span className="chat-folder-path">{shortenPath(folder.path)}</span>
            : (
              <span className="chat-folder-path" data-warning="true">
                {t(folder.status === "missing" ? "chat.chatFolderMissing" : "chat.chatFolderBlocked")}
              </span>
            )}
          <button
            type="button"
            role="menuitem"
            className="chat-folder-remove"
            disabled={folders.busy}
            aria-label={t("chat.chatFolderRemove", { name: folder.name })}
            title={t("chat.chatFolderRemove", { name: folder.name })}
            onClick={() => void folders.remove(folder.path)}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      ))}
      {folders.canAdd && (
        <button type="button" className="composer-menu-row" role="menuitem" disabled={folders.busy} onClick={onAdd}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span style={{ flex: 1 }}>{t("chat.chatFolderAdd")}</span>
        </button>
      )}
      <div className="chat-folder-note">{t("chat.chatFoldersNote")}</div>
      {folders.error && <div role="alert" className="chat-folder-note" data-error="true">{folders.error}</div>}
    </div>
  );
}
