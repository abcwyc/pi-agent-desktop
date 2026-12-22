"use client";

import { useRef, useState, type ReactNode } from "react";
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

/** Keep the primary actions visible while search and secondary filters are folded. */
export function WorkListHeader({ title, actions, active, children }: {
  title: ReactNode;
  actions?: ReactNode;
  active: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(active);
  const filters = useRef<HTMLDivElement>(null);
  const label = t(active ? "work.filtersActive" : "tasks.calendar.filter");
  return (
    <header className="work-list-header">
      <div className="work-list-heading">
        {title}
        {actions}
        {children && (
          <button type="button" className="native-icon-button work-filter-toggle" data-active={active || undefined}
            aria-expanded={expanded} aria-label={label} title={label} onClick={() => {
              setExpanded(!expanded);
              if (!expanded) requestAnimationFrame(() => filters.current?.querySelector("input")?.focus());
            }}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M3 7h4m5 0h9M3 17h9m5 0h4" /><circle cx="9.5" cy="7" r="2.5" /><circle cx="14.5" cy="17" r="2.5" />
            </svg>
          </button>
        )}
      </div>
      {children && expanded && <div className="work-list-tools" ref={filters}>{children}</div>}
    </header>
  );
}
