"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { AGENT_BEHAVIOR_DEFAULTS, QUEUE_MODES, type AgentBehaviorSettings } from "@/lib/agent-behavior-settings";
import { handleRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-group";
import { ConfigButton, ConfigSwitch } from "./SettingsUi";

const ENDPOINT = "/api/agent-behavior";

async function request(init?: RequestInit): Promise<AgentBehaviorSettings> {
  const response = await fetch(ENDPOINT, { cache: "no-store", ...init });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Settings › General › Agent behavior: pi's global auto-compaction, auto-retry
 * and queue delivery settings. They apply to every session, which is why they
 * are here and not in the composer's session menu (#333).
 */
export function AgentBehaviorSection() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<AgentBehaviorSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"load" | "save" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    request({ signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setSettings(data); })
      .catch(() => { if (!controller.signal.aborted) setError("load"); });
    return () => controller.abort();
  }, [attempt]);

  const save = async (change: Partial<AgentBehaviorSettings>) => {
    if (!settings || saving) return;
    setSettings({ ...settings, ...change });
    setSaving(true);
    setError(null);
    try {
      setSettings(await request({
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      }));
    } catch {
      setSettings(settings);
      setError("save");
    } finally {
      setSaving(false);
    }
  };

  const shown = settings ?? AGENT_BEHAVIOR_DEFAULTS;
  // A failed load leaves the switches off limits but not spinning: Retry is below.
  const busy = saving || (settings === null && error === null);

  return (
    <section className="settings-general-section">
      <h3 className="settings-general-heading">{t("settings.agentBehavior")}</h3>
      <p className="settings-general-description">{t("settings.agentBehaviorDescription")}</p>
      <div className="settings-chat-options">
        {(["autoCompaction", "autoRetry"] as const).map((key) => (
          <div key={key} className="settings-chat-option settings-chat-switch-option">
            <span>{t(`settings.${key}`)}</span>
            <ConfigSwitch
              checked={shown[key]}
              loading={busy}
              disabled={settings === null}
              label={t(`settings.${key}`)}
              onChange={(enabled) => void save({ [key]: enabled })}
            />
          </div>
        ))}
        {(["steeringMode", "followUpMode"] as const).map((key) => (
          <div key={key} className="settings-chat-option settings-chat-choice-option">
            <span>{t(`settings.${key}`)}</span>
            <div className="settings-choice-group" role="radiogroup" onKeyDown={handleRadioGroupKeyDown} aria-label={t(`settings.${key}`)}>
              {QUEUE_MODES.map((mode, index) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={settings !== null && settings[key] === mode}
                  className="settings-choice-option"
                  tabIndex={radioTabIndex(settings?.[key] === mode, index, settings !== null)}
                  disabled={settings === null}
                  // Not `disabled`: that would drop the keyboard's focus during every save.
                  aria-disabled={saving || undefined}
                  onClick={() => { if (shown[key] !== mode) void save({ [key]: mode }); }}
                >
                  {t(`settings.queueMode.${mode}`)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {error && <p role="alert" className="settings-general-error">
        {t(error === "load" ? "settings.agentBehaviorLoadError" : "settings.agentBehaviorSaveError")}
        {error === "load" && <ConfigButton variant="secondary" size="small" onClick={() => setAttempt((value) => value + 1)}>{t("common.retry")}</ConfigButton>}
      </p>}
    </section>
  );
}
