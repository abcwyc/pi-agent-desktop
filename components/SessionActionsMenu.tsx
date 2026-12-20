"use client";

// Fork-owned: the composer's session menu, for actions on this session only. Settings
// that every session shares are in Settings › General › Agent behavior (#333).
// ChatInput (upstream-owned) keeps the open state and ref (its outside-click handler
// closes every composer menu) and mounts this while a manual compaction can start.

import type { RefObject } from "react";
import { useI18n } from "@/hooks/useI18n";

interface SessionActionsMenuProps {
  menuRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  onOpenChange: (update: (open: boolean) => boolean) => void;
  onCompact: () => void;
}

export function SessionActionsMenu({
  menuRef, open, onOpenChange, onCompact,
}: SessionActionsMenuProps) {
  const { t } = useI18n();
  return (
    <div ref={menuRef} style={{ position: "relative" }}>
      <button
        type="button"
        className="native-toolbar-button"
        onClick={() => onOpenChange((v) => !v)}
        title={t("chat.sessionActions")}
        aria-label={t("chat.sessionActions")}
        aria-haspopup="menu"
        aria-expanded={open}
        style={{
          display: "flex", alignItems: "center", justifyContent: "center",
          width: 32,
          height: 32,
          padding: 0,
          background: open ? "var(--bg-hover)" : "none",
          border: "none", borderRadius: "var(--radius-md)",
          color: "var(--text-muted)", cursor: "pointer", fontSize: "var(--fs-caption)",
          transition: "background var(--dur-fast) var(--ease-native), color var(--dur-fast) var(--ease-native)",
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {/* Not a gear: the sidebar gear opens app Settings, this opens session actions. */}
          <path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z" />
        </svg>
      </button>
      {open && (
        <div className="native-popover app-menu" role="menu" aria-label={t("chat.sessionActions")} style={{
          position: "absolute",
          bottom: "calc(100% + 6px)",
          // The button sits at the right end of the controls at every width.
          right: 0,
          zIndex: 100, background: "var(--bg)", border: "var(--hairline) solid var(--border)",
          borderRadius: "var(--radius-md)", boxShadow: "var(--shadow-popover)",
          padding: "6px 0", minWidth: 230,
        }}>
          <button
            type="button"
            role="menuitem"
            className="composer-menu-row"
            title={t("chat.compactContext")}
            onClick={() => {
              onOpenChange(() => false);
              onCompact();
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" />
              <line x1="10" y1="14" x2="3" y2="21" /><line x1="21" y1="3" x2="14" y2="10" />
            </svg>
            <span style={{ flex: 1 }}>{t("chat.compactContext")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
