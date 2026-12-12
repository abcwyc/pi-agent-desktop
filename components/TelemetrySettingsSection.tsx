"use client";

import { useEffect, useId, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { setTelemetryEnabledOnPage } from "@/lib/telemetry/client";
import { ConfigSwitch } from "./SettingsUi";

interface TelemetryState {
  enabled: boolean;
  forcedOff: string | null;
}

/**
 * Settings › General › Privacy: "Send error reports and usage data" (lib/telemetry/).
 * On by default. When DO_NOT_TRACK, PI_WEB_TELEMETRY=0 or CI turns it off for
 * this machine the switch shows off and cannot be turned on here.
 */
export function TelemetrySettingsSection() {
  const { t } = useI18n();
  const hintId = useId();
  const [state, setState] = useState<TelemetryState | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/telemetry/settings", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((data: TelemetryState) => { if (!cancelled) setState(data); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const update = (next: boolean) => {
    const previous = state;
    setState((current) => (current ? { ...current, enabled: next } : current));
    setSaving(true);
    setFailed(false);
    fetch("/api/telemetry/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((data: TelemetryState) => {
        setState(data);
        setTelemetryEnabledOnPage(data.enabled);
      })
      .catch(() => {
        setState(previous);
        setFailed(true);
      })
      .finally(() => setSaving(false));
  };

  const forcedOff = state?.forcedOff != null;
  const hint = failed
    ? t("settings.telemetryFailed")
    : forcedOff
      ? t("settings.telemetryForcedOff")
      : t("settings.telemetryHint");

  return (
    <section className="settings-general-section telemetry-settings-section">
      <h3 className="settings-general-heading">{t("settings.privacy")}</h3>
      <div className="settings-chat-options">
        <div className="settings-chat-option settings-chat-switch-option artifacts-setting-row">
          <span className="artifacts-setting-text">
            <span>{t("settings.telemetry")}</span>
            <span id={hintId} className="artifacts-setting-hint">{hint}</span>
          </span>
          <ConfigSwitch
            checked={state?.enabled ?? true}
            disabled={forcedOff}
            loading={state === null && !failed ? true : saving}
            label={t("settings.telemetry")}
            describedBy={hintId}
            onChange={update}
          />
        </div>
      </div>
    </section>
  );
}
