"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { setChatBackground, useChatBackground } from "@/hooks/useChatBackground";
import { BACKGROUND_MODES, chatBackgroundStyle, DEFAULT_BACKGROUND, type ChatBackground } from "@/lib/chat-background";
import { ConfigButton } from "./SettingsUi";

async function prepareImage(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.86, 0.65, 0.45]) {
      let data = canvas.toDataURL("image/webp", quality);
      if (!data.startsWith("data:image/webp;")) data = canvas.toDataURL("image/jpeg", quality);
      if (data.length <= 2_000_000) return data;
    }
    throw new Error();
  } finally {
    bitmap.close();
  }
}

export function ChatBackgroundSettings() {
  const { t } = useI18n();
  const { background: bg, error } = useChatBackground();
  const picker = useRef<HTMLInputElement>(null);
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const update = (patch: Partial<ChatBackground>) => {
    setInvalid(false);
    void setChatBackground({ ...bg, ...patch });
  };
  const choose = async (file: File) => {
    setBusy(true);
    try {
      update({ mode: "image", image: await prepareImage(file) });
    } catch {
      setInvalid(true);
    } finally {
      setBusy(false);
    }
  };
  const slider = (key: "strength" | "angle", max: number, unit: string) => (
    <label className="chat-bg-slider">
      {t(`chatBackground.${key}`)}
      <input type="range" min={0} max={max} value={bg[key]} disabled={busy}
        aria-label={t(`chatBackground.${key}`)} aria-valuetext={bg[key] + unit}
        onChange={e => update({ [key]: e.target.valueAsNumber })} />
      <span>{bg[key]}{unit}</span>
    </label>
  );
  return (
    <section className="settings-general-section settings-appearance-controls chat-bg-settings">
      <div className="settings-appearance-mode-row">
        <h3 className="settings-general-heading">{t("chatBackground.title")}</h3>
        <div className="settings-send-mode-options" role="radiogroup" aria-label={t("chatBackground.title")}>
          {BACKGROUND_MODES.map(mode => (
            <label className="settings-send-mode-option" key={mode}>
              <input type="radio" className="sr-only" name="chat-background" value={mode} disabled={busy}
                checked={bg.mode === mode} onChange={() => {
                  if (mode === "image" && !bg.image) picker.current?.click();
                  else update(mode === "default" ? DEFAULT_BACKGROUND : { mode });
                }} />
              {t(`chatBackground.${mode}`)}
            </label>
          ))}
        </div>
      </div>
      <input hidden ref={picker} type="file" accept="image/png,image/jpeg,image/webp" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void choose(file);
      }} />
      {bg.mode !== "default" && <>
        <div className="chat-bg-preview" style={{ background: chatBackgroundStyle(bg) }}>{t("chatBackground.preview")}</div>
        <div className="chat-bg-actions">
          {bg.mode === "image" ? (
            <ConfigButton variant="secondary" size="small" disabled={busy} onClick={() => picker.current?.click()}>
              {t("chatBackground.choose")}
            </ConfigButton>
          ) : (["start", "end"] as const).map(key => key === "end" && bg.mode === "solid" ? null : (
            <label key={key}>
              <input type="color" value={bg[key]} onChange={e => update({ [key]: e.target.value })} />
              {t(`chatBackground.${key}`)}
            </label>
          ))}
          <ConfigButton variant="secondary" size="small" disabled={busy} onClick={() => update(DEFAULT_BACKGROUND)}>
            {t("chatBackground.reset")}
          </ConfigButton>
        </div>
        {bg.mode === "gradient" && slider("angle", 360, "°")}
        {slider("strength", 100, "%")}
      </>}
      {invalid && <p role="alert" className="settings-general-error">{t("chatBackground.invalid")}</p>}
      {error && <p role="alert" className="settings-general-error">{t("chatBackground.error")}</p>}
    </section>
  );
}
