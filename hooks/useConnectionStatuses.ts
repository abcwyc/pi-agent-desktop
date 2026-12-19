import { useSyncExternalStore } from "react";
import type { ConnectionPhases } from "@/lib/connection-status";
import type { ExtensionStatusItem } from "@/lib/types";

let current: ConnectionPhases | undefined;
const listeners = new Set<() => void>();

export function setConnectionPhases(next: ConnectionPhases | undefined) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function mergeConnectionStatuses(
  statuses: ExtensionStatusItem[], phases: ConnectionPhases | undefined, t: (key: string) => string,
): ExtensionStatusItem[] {
  if (!phases) return statuses;
  // The plugin's feishu-connection describes its separate CLI configuration.
  // WeChat uses its status slot for message previews as well as login progress.
  const merged = statuses.filter(item => item.key !== "feishu-connection" && item.key !== "wechat");
  for (const provider of ["feishu", "wechat"] as const) {
    const phase = phases[provider];
    const label = phase === "connected" || phase === "offline" || phase === "connecting"
      ? t(`connections.${phase}`) : t(`connections.status.${phase}`);
    merged.push({
      key: provider === "feishu" ? "feishu-connection" : "wechat",
      text: `${t(`connections.${provider}`)} · ${label}`,
    });
  }
  return merged;
}

export function useConnectionStatuses(statuses: ExtensionStatusItem[], t: (key: string) => string) {
  const phases = useSyncExternalStore(subscribe, () => current, () => undefined);
  return mergeConnectionStatuses(statuses, phases, t);
}
