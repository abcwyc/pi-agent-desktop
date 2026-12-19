"use client";

import { useEffect } from "react";
import { isTauriDesktop } from "@/lib/desktop-updater";
import { getDesktopPlatform } from "@/lib/desktop-window";
import { handleEditHistoryShortcut } from "@/lib/edit-history-shortcut";

/** Undo and redo keys for text fields in the Linux desktop app, whose webview binds none. */
export function useEditHistoryShortcut(): void {
  useEffect(() => {
    if (!isTauriDesktop() || getDesktopPlatform() !== "linux") return;
    const handler = (event: KeyboardEvent): void => { handleEditHistoryShortcut(event); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
