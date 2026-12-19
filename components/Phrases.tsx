"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { loadPhrases, savePhrases, usePhrases } from "@/hooks/usePhrases";
import { AppSelect } from "./AppSelect";
import { ConfigButton } from "./SettingsUi";

export function PhrasePicker({ onManage, onInsert }: { onManage: () => void; onInsert?: (text: string) => void }) {
  const { t } = useI18n();
  const { items, status } = usePhrases();
  const chosen = useRef(false);
  const options = items.map(({ title }, index) => ({ label: title, value: String(index), disabled: !onInsert }));
  if (!onInsert || !items.length) {
    const hint = status === "loadError" ? "phrases.loadError" : !items.length ? "phrases.empty" : "phrases.noChat";
    options.unshift({ label: t(hint), value: "hint", disabled: true });
  }
  options.push({ label: t("phrases.manage"), value: "manage", disabled: false });
  return (
    <AppSelect className="sidebar-header-row phrase-trigger" aria-label={t("phrases.name")} value="" options={options}
      placeholder={<span className="phrase-trigger-label">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M4 4h16v13H9l-5 4V4Zm4 5h8m-8 4h5" />
        </svg>
        {t("phrases.name")}
      </span>}
      onValueChange={value => {
        chosen.current = true;
        if (value === "manage") onManage();
        else if (items[Number(value)]) onInsert?.(items[Number(value)].text);
      }}
      onCloseAutoFocus={event => {
        // A selection moves focus to the composer or Settings. Escape returns to the trigger.
        if (chosen.current) event.preventDefault();
        chosen.current = false;
      }}
    />
  );
}

export function PhraseSettings() {
  const { t } = useI18n();
  const { items, status } = usePhrases();
  const [draft, setDraft] = useState<{ index: number; title: string; text: string } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const busy = status === "saving";
  const ready = status === "ready" || status === "saveError";
  const save = async () => {
    if (!draft) return;
    const next = [...items];
    next[draft.index] = { title: draft.title.trim(), text: draft.text };
    if (await savePhrases(next)) setDraft(null);
  };
  const remove = async (index: number) => {
    if (await savePhrases(items.filter((_, i) => i !== index))) setDeleting(null);
  };
  const editor = draft && (
    <form className="phrase-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>{t("phrases.title")}
        <input autoFocus required value={draft.title} disabled={busy}
          onChange={e => setDraft({ ...draft, title: e.target.value })} />
      </label>
      <label>{t("phrases.text")}
        <textarea rows={5} required value={draft.text} disabled={busy}
          onChange={e => setDraft({ ...draft, text: e.target.value })} />
      </label>
      <div className="phrase-actions">
        <ConfigButton size="small" disabled={busy} onClick={() => setDraft(null)}>{t("phrases.cancel")}</ConfigButton>
        <ConfigButton type="submit" size="small" variant="primary" disabled={busy || !draft.title.trim() || !draft.text.trim()}>
          {t("phrases.save")}
        </ConfigButton>
      </div>
    </form>
  );
  return (
    <div className="settings-general phrase-settings">
      <h2 className="settings-general-title">{t("phrases.name")}</h2>
      <section className="settings-general-section">
        <p className="settings-general-description">{t("phrases.hint")}</p>
        {status === "loadError" ? (
          <div role="alert" className="settings-general-error">{t("phrases.loadError")}
            <ConfigButton onClick={() => void loadPhrases()}>{t("common.retry")}</ConfigButton>
          </div>
        ) : draft?.index === items.length ? editor : (
          <ConfigButton variant="primary" size="small" disabled={!ready || !!draft || deleting !== null}
            onClick={() => setDraft({ index: items.length, title: "", text: "" })}>{t("phrases.add")}</ConfigButton>
        )}
        {status === "saveError" && <p role="alert" className="settings-general-error">{t("phrases.saveError")}</p>}
        {!items.length && ready && !draft && <p className="settings-general-description">{t("phrases.empty")}</p>}
        {items.map((item, index) => (
          <div className="phrase-row" key={index}>
            {draft?.index === index ? editor : <>
              <div className="phrase-copy">
                <strong>{item.title}</strong>
                <div>{item.text}</div>
              </div>
              <div className="phrase-actions">
                {deleting === index ? <>
                  <ConfigButton size="small" disabled={busy} onClick={() => setDeleting(null)}>{t("phrases.cancel")}</ConfigButton>
                  <ConfigButton size="small" variant="danger" disabled={busy} onClick={() => void remove(index)}>{t("phrases.confirm")}</ConfigButton>
                </> : <>
                  <ConfigButton size="small" disabled={!!draft || deleting !== null} onClick={() => setDraft({ ...item, index })}>{t("phrases.edit")}</ConfigButton>
                  <ConfigButton size="small" variant="ghost" disabled={!!draft || deleting !== null} onClick={() => setDeleting(index)}>{t("phrases.delete")}</ConfigButton>
                </>}
              </div>
            </>}
          </div>
        ))}
      </section>
    </div>
  );
}
