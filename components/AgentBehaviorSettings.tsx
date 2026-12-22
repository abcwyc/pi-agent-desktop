"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import type { AgentBehavior } from "@/lib/agent-behavior";
import { ConfigButton, ConfigSwitch } from "./SettingsUi";

export function AgentBehaviorSettings() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<AgentBehavior>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function request(change?: Partial<AgentBehavior>, signal?: AbortSignal) {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch("/api/agent-behavior", {
        signal, cache: "no-store",
        ...(change && { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }),
      });
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json() as AgentBehavior;
      if (!signal?.aborted) setSettings(data);
      if (change) window.dispatchEvent(new Event("pi:agent-behavior-changed"));
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void request(undefined, controller.signal);
    return () => controller.abort();
  }, []);

  return (
    <section className="settings-general" aria-busy={busy}>
      <h2 className="settings-general-title">{t("settings.agentBehavior")}</h2>
      <p className="settings-general-description">{t("settings.agentBehaviorHint")}</p>
      {failed && <div role="alert" className="settings-general-error">
        {t("settings.agentBehaviorError")} <ConfigButton size="small" onClick={() => void request()}>{t("common.retry")}</ConfigButton>
      </div>}
      {settings && <div className="settings-chat-options">
        {(["autoCompaction", "autoRetry"] as const).map(key => (
          <div className="settings-chat-option settings-chat-switch-option" key={key}>
            <span>{t(`chat.${key}`)}</span>
            <ConfigSwitch label={t(`chat.${key}`)} checked={settings[key]} disabled={busy}
              onChange={enabled => void request({ [key]: enabled })} />
          </div>
        ))}
        {(["steeringMode", "followUpMode"] as const).map(key => (
          <div className="settings-chat-option settings-chat-choice-option" key={key}>
            <span>{t(`chat.${key}`)}</span>
            <div className="settings-choice-group" role="radiogroup" aria-label={t(`chat.${key}`)}>
              {(["all", "one-at-a-time"] as const).map(mode => (
                <button type="button" role="radio" key={mode} disabled={busy}
                  aria-checked={settings[key] === mode} className="settings-choice-option"
                  onClick={() => void request({ [key]: mode })}>{t(`chat.queueMode.${mode}`)}</button>
              ))}
            </div>
          </div>
        ))}
      </div>}
    </section>
  );
}
