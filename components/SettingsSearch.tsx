"use client";

import { useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { isImeComposing } from "@/lib/ime";
import type { SettingsSection } from "@/lib/settings-navigation";
import { AppCombobox } from "./AppCombobox";

export interface SettingsDestination {
  section: SettingsSection;
  selector?: string;
}

// Do not search live DOM text or configuration values. The index must work
// before visiting a section, without mounting its editor or reading secrets.
const topics: [SettingsSection, string, string, string?][] = [
  ["general", "common.language", ".settings-language-options"],
  ["general", "appSettings.updatesSection", ".settings-updates"],
  ["general", "settings.chat", ".settings-chat-options"],
  ["general", "settings.chatContentWidth", "#settings-chat-content-width"],
  ["general", "settings.chatContentFontSize", "#settings-chat-content-font-size", "settingsSearch.size"],
  ["general", "settings.thinkingExpandedDefault", "[data-topic=thinking]"],
  ["general", "settings.completionSound", "[data-topic=sound]", "settingsSearch.notifications"],
  ["general", "settings.quoteSelection", "[data-topic=quote]"],
  ["general", "settings.enterSendMode", ".settings-send-mode-options"],
  ["general", "appSettings.diffViewMode", "[data-topic=diff]"],
  ["general", "appSettings.processThinking", "[data-topic=process]"],
  ["general", "settings.chats", "#settings-chats-model"],
  ["general", "settings.chatsInstructions", "#settings-chats-instructions"],
  ["general", "settings.chatsTools", "#settings-chats-tools", "settingsSearch.permissions"],
  ["general", "networkProxy.title", ".network-proxy-section", "settingsSearch.proxy"],
  ["general", "settings.terminal", ".settings-terminal-section"],
  ["general", "relay.title", ".relay-section"],
  ["general", "remoteAccess.title", ".remote-access-section"],
  ["general", "settings.privacy", ".telemetry-settings-section", "settings.telemetry"],
  ["appearance", "settings.colorMode", ".settings-appearance-controls", "settingsSearch.theme"],
  ["appearance", "settings.compact", "[data-topic=compact]"],
  ["appearance", "settings.fonts", ".settings-font-section"],
  ["appearance", "settings.fontUi", "[data-topic=ui]"],
  ["appearance", "settings.fontMono", "[data-topic=mono]"],
  ["appearance", "appSettings.customCss", "[data-topic=css]", "settingsSearch.css"],
];

interface SectionItem { id: SettingsSection; label: string; requiresProject: boolean; resourceTitle?: string }

export function SettingsSearch({ sections, hasProject, onNavigate }: {
  sections: SectionItem[];
  hasProject: boolean;
  onNavigate: (destination: SettingsDestination) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const results = new Map<string, SettingsDestination>();
  if (term) {
    for (const item of sections) {
      if (item.requiresProject && !hasProject) continue;
      if (item.label.toLowerCase().includes(term) || item.resourceTitle?.toLowerCase().includes(term) || (item.id === "models" && /^(api|api key|oauth)$/i.test(term))) {
        results.set(item.label, { section: item.id });
      }
    }
    for (const [section, key, selector, alias] of topics) {
      const name = t(key);
      if (!name.toLowerCase().includes(term) && !(alias && t(alias).toLowerCase().includes(term))) continue;
      const parent = sections.find(item => item.id === section);
      if (parent) results.set(`${parent.label} › ${name}`, { section, selector });
    }
  }
  const select = (label: string) => {
    const destination = results.get(label);
    if (!destination) return;
    setQuery("");
    onNavigate(destination);
  };
  return (
    <div className="settings-search">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
      </svg>
      <AppCombobox
        aria-label={t("settingsSearch.label")} placeholder={t("settingsSearch.label")} enterKeyHint="search"
        value={query} onValueChange={setQuery} options={[...results.keys()]} onPickOption={select}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }
        }}
      />
      {term && results.size === 0 && <span role="status">{t("settingsSearch.empty")}</span>}
    </div>
  );
}
