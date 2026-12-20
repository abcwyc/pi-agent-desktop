"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useI18n } from "@/hooks/useI18n";
import { appNotify } from "@/lib/notification-store";
import type { SettingsPanel as SettingsComponent } from "./SettingsPanel";

type Panel = typeof SettingsComponent;
let loadedPanel: Panel | undefined;
let loading: Promise<Panel> | undefined;

/** Every settings section is in this chunk, so it is not part of the first load. */
export function preloadSettingsPanel(): Promise<Panel> {
  return loading ??= import("./SettingsPanel").then(
    (module) => (loadedPanel = module.SettingsPanel),
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
}

/**
 * Settings, as LazyTerminalPanel does it: rendered at once when the chunk is
 * there, and when it arrives otherwise. A chunk that does not load (a phone whose
 * relay dropped) closes Settings with a notice, rather than taking the page and
 * its draft down with it; opening it again tries again.
 */
export function LazySettingsPanel(props: ComponentProps<Panel>) {
  const { t } = useI18n();
  const [Component, setComponent] = useState<Panel | undefined>(() => loadedPanel);
  const failRef = useRef<() => void>(() => {});
  useEffect(() => {
    failRef.current = () => {
      appNotify.error({ message: t("settings.loadFailed") });
      props.onClose();
    };
  });

  useEffect(() => {
    if (Component) return;
    let cancelled = false;
    void preloadSettingsPanel().then(
      (panel) => { if (!cancelled) setComponent(() => panel); },
      () => { if (!cancelled) failRef.current(); },
    );
    return () => { cancelled = true; };
  }, [Component]);

  return Component ? <Component {...props} /> : null;
}
