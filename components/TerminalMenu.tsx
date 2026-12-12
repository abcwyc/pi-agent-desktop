"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";
import { useMenuNavigation } from "@/hooks/useMenuNavigation";
import { useMenuPlacement } from "@/hooks/useMenuPlacement";
import type { MenuAnchor } from "@/lib/menu-placement";
import type { TerminalPosition } from "./terminal-tab-state";

interface Props {
  position: TerminalPosition;
  /** Absent where there is only one place for terminals (mobile). */
  onPositionChange?: (position: TerminalPosition) => void;
  onRestart: () => void;
  restartDisabled?: boolean;
  /** The trigger takes the look of the row it sits in. */
  triggerClassName?: string;
}

/**
 * The terminals' "…" menu, in the right panel's terminal header and in the
 * dock's tab row. Where the terminals sit is a layout choice for all of them,
 * so it lives here rather than as a button beside a single shell.
 */
export function TerminalMenu({ position, onPositionChange, onRestart, restartDisabled, triggerClassName }: Props) {
  const { t } = useI18n();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const open = anchor !== null;
  const close = useCallback(() => setAnchor(null), []);
  useMenuNavigation(open, menuRef, close);
  const placed = useMenuPlacement(anchor, menuRef);

  // Escape, arrows and the focus going back to this button: useMenuNavigation.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", close);
    };
  }, [open, close]);

  const choose = (action: () => void) => {
    close();
    action();
  };

  const positionItem = (value: TerminalPosition) => {
    const selected = position === value;
    return (
      <button
        type="button"
        role="menuitemradio"
        aria-checked={selected}
        className={selected ? "is-selected" : undefined}
        onClick={() => choose(() => { if (!selected) onPositionChange?.(value); })}
      >
        <span className="project-view-menu-check" aria-hidden="true">{selected ? "✓" : ""}</span>
        <span>{t(value === "bottom" ? "terminal.positionBottom" : "terminal.positionRight")}</span>
      </button>
    );
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`terminal-menu-trigger${triggerClassName ? ` ${triggerClassName}` : ""}`}
        onClick={(event) => {
          if (open) return close();
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor({ top: rect.top, bottom: rect.bottom, right: rect.right });
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("terminal.options")}
        aria-label={t("terminal.options")}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.65" /><circle cx="12" cy="12" r="1.65" /><circle cx="19" cy="12" r="1.65" />
        </svg>
      </button>
      {anchor && createPortal(
        <div
          ref={menuRef}
          className="project-view-menu native-popover app-menu terminal-menu"
          role="menu"
          aria-label={t("terminal.options")}
          style={placed ?? { top: anchor.bottom + 4, left: Math.max(8, anchor.right - 216) }}
        >
          <button type="button" role="menuitem" disabled={restartDisabled} onClick={() => choose(onRestart)}>
            <span className="project-view-menu-check" aria-hidden="true" />
            <span>{t("terminal.restart")}</span>
          </button>
          {onPositionChange && (
            <>
              <div className="project-view-menu-separator" role="separator" />
              <div className="project-view-menu-heading">{t("terminal.position")}</div>
              {positionItem("right")}
              {positionItem("bottom")}
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
