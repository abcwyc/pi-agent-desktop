"use client";

import type { ChatDocumentInfo } from "@/lib/chat-documents";
import { useI18n } from "@/hooks/useI18n";

/** How a PDF, Excel or Word attachment looks in the composer's chips and in a sent message. */

export function AttachmentIcon({ table = false }: { table?: boolean }) {
  return (
    <svg className="attachment-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {table ? (
        <>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M4 10h16M10 4v16" />
        </>
      ) : (
        <>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <polyline points="14 3 14 8 19 8" />
        </>
      )}
    </svg>
  );
}

/** "PDF · 80 pages", with a warning when some pages had no text. */
export function DocumentMeta({ info, className }: { info: ChatDocumentInfo; className: string }) {
  const { t } = useI18n();
  const count = info.count === undefined
    ? ""
    : ` · ${t(`chat.document.${info.kind === "xlsx" ? "sheet" : "page"}${info.count === 1 ? "" : "s"}`, { count: info.count })}`;
  return (
    <span className={`${className}${info.emptyPages ? " is-partial" : ""}`}>
      {t(`chat.document.${info.kind}`)}{count}
      {info.emptyPages ? t("chat.document.emptyPages", { count: info.emptyPages }) : ""}
    </span>
  );
}
