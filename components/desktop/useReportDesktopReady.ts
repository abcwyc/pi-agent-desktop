"use client";

import { useEffect } from "react";

import { useI18n } from "@/hooks/useI18n";
import { reportDesktopReadyNative } from "@/lib/desktop-native";

/**
 * Reports that the screen the user is looking at has its content, so the
 * desktop shell can show its window. Inert in a browser and after the first
 * report; pass `ready` once the content (not a spinner) is on screen. Waits for
 * the stored language too, or the window would open on a flash of English.
 */
export function useReportDesktopReady(ready: boolean, source: string): void {
  const { localeReady } = useI18n();
  useEffect(() => {
    if (ready && localeReady) void reportDesktopReadyNative(source);
  }, [ready, localeReady, source]);
}
