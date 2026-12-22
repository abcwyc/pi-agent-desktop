"use client";

import { useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useTheme } from "@/hooks/useTheme";
import { DEFAULT_PALETTE, THEME_OPTIONS } from "@/lib/theme";
import { isTauriDesktop, openPathNative } from "@/lib/desktop-native";
import { ConfigButton } from "./SettingsUi";
import { ThemeIcon } from "./ThemeIcon";
import { FontSettings } from "./FontSettings";
import { ChatBackgroundSettings } from "./ChatBackgroundSettings";

export function AppearanceSettings() {
  const { t } = useI18n();
  const { preference, setThemePreference, theme, palette, setPalette } = useTheme();
  const [customCssBusy, setCustomCssBusy] = useState(false);
  const [customCssError, setCustomCssError] = useState(false);

  const openCustomCss = async () => {
    setCustomCssBusy(true);
    setCustomCssError(false);
    try {
      const response = await fetch("/api/custom-css", { method: "POST" });
      if (!response.ok) throw new Error("Could not open stylesheet");
      const data = await response.json() as { path?: string };
      if (!data.path) throw new Error("Missing stylesheet path");
      await openPathNative(data.path);
    } catch {
      setCustomCssError(true);
    } finally {
      setCustomCssBusy(false);
    }
  };

  return (
    <div className="settings-appearance settings-general">
      <h2 className="settings-general-title">{t("settings.appearance")}</h2>
      <section className="settings-general-section settings-appearance-controls">
        <div className="settings-appearance-mode-row">
          <h3 className="settings-general-heading">{t("settings.colorMode")}</h3>
          <div role="radiogroup" aria-label={t("settings.appearance")} className="settings-theme-options">
            {THEME_OPTIONS.map((option) => (
              <label key={option.id} className="settings-theme-option">
                <input type="radio" name="theme" value={option.id} checked={preference === option.id}
                  onChange={() => setThemePreference(option.id)} className="sr-only" />
                <ThemeIcon preference={option.id} />
                <span className="settings-theme-option-label">{t(option.label)}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="theme-palette">
          <div className="theme-palette-row">
            <label>
              {t(theme === "dark" ? "settings.themeDark" : "settings.themeLight")} · {t("settings.tint")}
              <input type="color" value={palette.color} aria-label={t("settings.tint")}
                onChange={e => setPalette({ ...palette, color: e.target.value })} />
            </label>
            <ConfigButton variant="secondary" size="small" onClick={() => setPalette(DEFAULT_PALETTE)}>
              {t("chatBackground.reset")}
            </ConfigButton>
          </div>
          {(["transparency", "gradient"] as const).map(key => (
            <label key={key} className="chat-bg-slider">
              {t(key === "gradient" ? "settings.tintGradient" : "settings.tintTransparency")}
              <input type="range" min={0} max={100} value={palette[key]} aria-valuetext={palette[key] + "%"}
                onChange={e => setPalette({ ...palette, [key]: e.target.valueAsNumber })} />
              <span>{palette[key]}%</span>
            </label>
          ))}
        </div>
      </section>

      <ChatBackgroundSettings />
      <FontSettings />

      <section className="settings-general-section">
        <div className="settings-option-list"><div className="settings-option">
          <span className="settings-option-text"><span className="settings-option-title">{t("appSettings.customCss")}</span>
            <span className="settings-option-hint">{t("appSettings.customCssHint")}</span></span>
          {isTauriDesktop() && <ConfigButton variant="secondary" size="small" className="settings-option-action"
            disabled={customCssBusy} onClick={() => void openCustomCss()}>
            {customCssBusy ? t("appSettings.customCssOpening") : t("appSettings.customCssOpen")}
          </ConfigButton>}
        </div></div>
        {customCssError && <p role="alert" className="settings-general-error">{t("appSettings.customCssOpenError")}</p>}
      </section>
    </div>
  );
}
