"use client";

import { createContext, useEffect, useId, useState } from "react";
import { ConfigSwitch } from "./SettingsUi";

/**
 * A Settings › General › Chat switch whose value lives on the server: GET
 * `endpoint` reads `{ enabled }`, PUT writes it. Optimistic, rolled back with
 * `failedHint` shown when the save fails.
 */
export function useServerSwitch(endpoint: string | null, defaultEnabled: boolean) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const read = (data: { enabled?: unknown }) => (typeof data.enabled === "boolean" ? data.enabled : defaultEnabled);

  useEffect(() => {
    if (!endpoint) return;
    let cancelled = false;
    fetch(endpoint)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((data: { enabled?: unknown }) => {
        if (!cancelled) setEnabled(read(data));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  const update = (next: boolean) => {
    if (!endpoint) return;
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    setFailed(false);
    fetch(endpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((data: { enabled?: unknown }) => setEnabled(read(data)))
      .catch(() => {
        setEnabled(previous);
        setFailed(true);
      })
      .finally(() => setSaving(false));
  };

  return { enabled: enabled ?? defaultEnabled, loading: (enabled === null && !failed) || saving, failed, update };
}

export const AutoOpenArtifactsContext = createContext<ReturnType<typeof useServerSwitch> | null>(null);

export function ServerSwitchSettingRow({
  endpoint,
  label,
  hint,
  failedHint,
  defaultEnabled,
  className,
}: {
  endpoint: string;
  label: string;
  hint: string;
  failedHint: string;
  defaultEnabled: boolean;
  className?: string;
}) {
  const hintId = useId();
  const { enabled, loading, failed, update } = useServerSwitch(endpoint, defaultEnabled);
  return (
    <div className={`settings-chat-option settings-chat-switch-option artifacts-setting-row${className ? ` ${className}` : ""}`}>
      <span className="artifacts-setting-text">
        <span>{label}</span>
        <span id={hintId} className="artifacts-setting-hint">
          {failed ? failedHint : hint}
        </span>
      </span>
      <ConfigSwitch
        checked={enabled}
        loading={loading}
        label={label}
        describedBy={hintId}
        onChange={update}
      />
    </div>
  );
}
