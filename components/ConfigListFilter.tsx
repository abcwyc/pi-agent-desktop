"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { isImeComposing } from "@/lib/ime";

/** Match only labels explicitly supplied by the panel, never serialized configuration. */
export function useConfigListFilter() {
  const [value, onChange] = useState("");
  const query = value.trim().toLowerCase();
  return {
    input: { value, onChange },
    active: query.length > 0,
    clear: () => onChange(""),
    matches: (...labels: (string | undefined)[]) => !query || labels.some(label => label?.toLowerCase().includes(query)),
  };
}

export function ConfigListFilter({ label, value, onChange, bulkPaused, empty }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  bulkPaused?: boolean;
  empty?: boolean;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="config-list-filter">
      <div className="config-list-filter-field">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
        </svg>
        <input ref={input} type="search" value={value} placeholder={label} aria-label={label} autoComplete="off"
          onChange={event => onChange(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Escape" || !value || isImeComposing(event)) return;
            event.preventDefault();
            event.stopPropagation();
            onChange("");
          }} />
        {value && <button type="button" aria-label={t("sidebar.clearSearch")} onClick={() => {
          onChange("");
          input.current?.focus();
        }}>×</button>}
      </div>
      {empty || bulkPaused ? (
        <div className="config-filter-status" role="status">
          {empty ? t("settingsSearch.empty") : t("configFilter.bulkPaused")}
        </div>
      ) : null}
    </div>
  );
}
