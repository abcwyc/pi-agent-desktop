"use client";

// Fork-owned: the frame of the sidebar's project choosers (Add project, Continue in
// project): title, close button, backdrop, Escape and focus. The list inside is
// ProjectPicker's "panel" variant. Mount it in a portal on document.body: the phone
// drawer's transform would otherwise hold the fixed overlay inside the sidebar.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import { holdModalBackground, listenForPanelEscape } from "@/lib/stacked-dialog";

interface ProjectPickerModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function ProjectPickerModal({ title, onClose, children }: ProjectPickerModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  // Read while rendering: React focuses the picker's filter box (autoFocus) before any
  // layout effect of this component runs, so an effect would no longer see the opener.
  const [opener] = useState(() => (typeof document === "undefined" ? null : document.activeElement));
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const releaseBackground = holdModalBackground(document, dialog);
    if (dialog && !dialog.contains(document.activeElement)) {
      // React can replay this effect after restoring the opener. Prefer the filter,
      // then the first project or the default directory when the list is empty.
      const firstControl = dialog.querySelector<HTMLElement>(".project-picker-panel :is(input, button)");
      (firstControl ?? dialog).focus({ preventScroll: true });
    }
    return () => {
      releaseBackground();
      const active = document.activeElement;
      // Focus the user moved elsewhere stays there.
      if (active && active !== document.body && !dialog?.contains(active)) return;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  // Marks the key handled, so closing does not also stop a running agent (the
  // window-level Escape). The filter box and the folder browser take theirs first.
  useEffect(() => listenForPanelEscape(document, () => closeRef.current()), []);

  return (
    <div
      ref={dialogRef}
      className="project-picker-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      // Covered in turn by the folder browser that opens above it.
      data-modal-background=""
      onClick={onClose}
    >
      <div className="project-picker-modal-shell" onClick={(event) => event.stopPropagation()}>
        <div className="project-picker-modal-title">
          <span>{title}</span>
          <button type="button" className="config-close-button" onClick={onClose} title={t("i18n.close")} aria-label={t("i18n.close")}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}
