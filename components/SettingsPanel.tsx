"use client";


import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useI18n } from "@/hooks/useI18n";
import { useDiffViewMode } from "@/hooks/useDiffViewMode";
import { useProcessThinking } from "@/hooks/useProcessThinking";
import { PRODUCT_NAME } from "@/lib/branding";
import { isTauriDesktop } from "@/lib/desktop-updater";
import {
  CHAT_CONTENT_WIDTH_DEFAULT,
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  CHAT_CONTENT_FONT_SIZE_DEFAULT,
  CHAT_CONTENT_FONT_SIZE_MAX,
  CHAT_CONTENT_FONT_SIZE_MIN,
  useChatAppearance,
} from "@/hooks/useChatAppearance";
import { useEnterSendMode, setEnterSendMode } from "@/hooks/useEnterSendMode";
import { sendAgentCommand } from "@/lib/agent-client";
import type { ProjectTrustStatus, ToolSettingsResponse } from "@/lib/api-types";
import {
  setLastSettingsSection,
  settingsSectionRequiresProject,
  type SettingsSection,
} from "@/lib/settings-navigation";
import { focusModalPanel, listenForPanelEscape } from "@/lib/stacked-dialog";
import { handleRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-group";
import { applyUiPlatform } from "@/lib/ui-platform";
import {
  isThinkingExpandedByDefault,
  setThinkingExpandedByDefault,
} from "@/lib/thinking-expansion-preference";
import { SettingsSearch, type SettingsDestination } from "./SettingsSearch";
import { ModelsConfig } from "./ModelsConfig";
import { SkillsConfig } from "./SkillsConfig";
import { AgentsConfig } from "./AgentsConfig";
import { PluginsConfig } from "./PluginsConfig";
import { AppUpdatesSection } from "./AppUpdatesSection";
import { DesktopAppSection } from "./desktop";
import { McpConfig } from "./McpConfig";
import { ConfigButton, ConfigDetailNavigationContext, ConfigSwitch, type ConfigDetailNavigation } from "./SettingsUi";
import { ArtifactsSettingRow, AutoTitleSettingRow } from "./ArtifactsSettingRow";
import { RemoteAccessSection } from "./RemoteAccessSection";
import { RelaySection } from "./RelaySection";
import { NetworkProxySection } from "./NetworkProxySection";
import { TelemetrySettingsSection } from "./TelemetrySettingsSection";
import { AgentBehaviorSection } from "./AgentBehaviorSection";
import { ChatsSettingsSection } from "./ChatsSettingsSection";
import { AppearanceSettings } from "./AppearanceSettings";
import { TerminalSettingsSection } from "./TerminalSettingsSection";

interface Props {
  cwd: string | null;
  sessionId: string | null;
  initialSection: SettingsSection;
  modelSlotRef?: (slot: HTMLDivElement | null) => void;
  onChooseSkill?: () => void;
  /** A phone opens on the list of sections instead of `initialSection` (the plain Settings button, P1). */
  openAtHome?: boolean;
  onClose: () => void;
  onSessionReloaded: () => void;
  quoteSelectionEnabled: boolean;
  onQuoteSelectionChange: (enabled: boolean) => void;
  /** The completion chime; it used to be a speaker button in the composer row. */
  soundEnabled: boolean;
  onSoundToggle: () => void;
  /** The page's trust status for `cwd`; Settings › MCP reloads when it changes, as after trusting. */
  projectTrust?: ProjectTrustStatus | null;
  /** Opens the page's trust dialog for `cwd`, above Settings; Settings › MCP's trust notice offers it. */
  onOpenTrustDialog?: () => void;
  /** Settings › MCP added a project server, which changed `cwd`'s trust (and may have trusted a fresh folder). */
  onProjectTrustChanged?: (cwd: string, status: ProjectTrustStatus) => void;
}

export function SettingsSectionIcon({ section, size = 16, strokeWidth = 1.8 }: { section: SettingsSection; size?: number; strokeWidth?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "settings-section-icon",
  };

  if (section === "general") return <svg {...common}><path d="M20 7h-9M14 17H5" /><circle cx="7" cy="7" r="3" /><circle cx="17" cy="17" r="3" /></svg>;
  if (section === "appearance") return <svg {...common}><path d="m14 3 7 7-9 9H5v-7l9-9ZM12 5l7 7M5 19l-2 2M3 15v6h6" /></svg>;
  if (section === "models") return <svg {...common}><rect x="4" y="4" width="16" height="16" rx="2" /><rect x="9" y="9" width="6" height="6" /><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 15h3M1 9h3M1 15h3" /></svg>;
  if (section === "skills") return <svg {...common}><path d="m12 2-10 5 10 5 10-5-10-5Z" /><path d="m2 12 10 5 10-5M2 17l10 5 10-5" /></svg>;
  if (section === "agents") return <svg {...common} className="settings-section-icon is-agent"><rect x="5" y="7" width="14" height="11" rx="2" /><path d="M9 11h.01M15 11h.01M9 15h6M12 7V4M10 4h4" /></svg>;
  if (section === "mcp") return <svg {...common}><rect x="3" y="3" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></svg>;
  if (section === "plugins") return <svg {...common}><path d="M9 7V2M15 7V2M6 13V8a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v5a6 6 0 0 1-12 0ZM12 19v3" /></svg>;
  return <svg {...common}><rect x="2" y="3" width="20" height="14" rx="2" /><line x1="8" y1="21" x2="16" y2="21" /><line x1="12" y1="17" x2="12" y2="21" /></svg>;
}

function GeneralSettings({
  sessionId,
  onSessionReloaded,
  quoteSelectionEnabled,
  onQuoteSelectionChange,
  soundEnabled,
  onSoundToggle,
  onBusyChange,
}: Pick<Props, "sessionId" | "onSessionReloaded" | "quoteSelectionEnabled" | "onQuoteSelectionChange" | "soundEnabled" | "onSoundToggle"> & {
  onBusyChange: (busy: boolean) => void;
}) {
  const { locale, setLocale, supportedLocales, t } = useI18n();
  const { mode: diffViewMode, setMode: setDiffViewMode } = useDiffViewMode();
  const { show: showProcessThinking, setShow: setShowProcessThinking } = useProcessThinking();
  const { width: chatContentWidth, setWidth: setChatContentWidth, fontSize, setFontSize } = useChatAppearance();
  const enterSendMode = useEnterSendMode();
  const [shellSettings, setShellSettings] = useState<ToolSettingsResponse | null>(null);
  const [shellSaving, setShellSaving] = useState(false);
  const [shellError, setShellError] = useState<string | null>(null);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [webAuthEnabled, setWebAuthEnabled] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    setThinkingExpanded(isThinkingExpandedByDefault());
    void fetch("/api/web-auth")
      .then((response) => response.ok ? response.json() : null)
      .then((data: { enabled?: boolean } | null) => setWebAuthEnabled(data?.enabled === true))
      .catch(() => {});
  }, []);

  const logOut = async () => {
    setLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/web-auth", { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      window.location.replace("/login");
    } catch {
      setLogoutError(t("auth.logoutFailed"));
    } finally {
      setLoggingOut(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/tools/settings")
      .then(async (response) => {
        const data = await response.json() as ToolSettingsResponse & { error?: string };
        if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
        if (!cancelled) setShellSettings(data);
      })
      .catch((cause) => {
        if (!cancelled) setShellError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => { cancelled = true; };
  }, []);

  const togglePowerShell = async (enabled: boolean) => {
    setShellSaving(true);
    setShellError(null);
    try {
      const response = await fetch("/api/tools/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await response.json() as ToolSettingsResponse & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
      setShellSettings(data);
      if (sessionId) {
        await sendAgentCommand(sessionId, { type: "reload" });
        onSessionReloaded();
      }
    } catch (cause) {
      setShellError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setShellSaving(false);
    }
  };


  return (
    <div className="settings-general">
      <h2 className="settings-general-title">{t("settings.general")}</h2>

      <div className="settings-general-columns">
        <div className="settings-general-col">
          <AppUpdatesSection onBusyChange={onBusyChange} />

          <section className="settings-general-section">
            <h3 className="settings-general-heading">{t("common.language")}</h3>
            <div role="radiogroup" aria-label={t("common.language")} className="settings-language-options" onKeyDown={handleRadioGroupKeyDown}>
              {supportedLocales.map((plugin, index) => {
                const selected = locale === plugin.id;
                return (
                  <button
                    key={plugin.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={radioTabIndex(selected, index, supportedLocales.some((item) => item.id === locale))}
                    onClick={() => setLocale(plugin.id as typeof locale)}
                    className="settings-language-option"
                  >
                    <span className="settings-language-radio">
                      {selected && <span className="settings-language-radio-dot" />}
                    </span>
                    <span className="settings-language-label">{plugin.label}</span>
                    <span className="settings-language-code">{plugin.id}</span>
                  </button>
                );
              })}
            </div>
          </section>
          <section className="settings-general-section">
            <h3 className="settings-general-heading">{t("settings.chat")}</h3>
            <div className="settings-chat-options">
              <div className="settings-chat-option settings-chat-switch-option" data-topic="thinking">
                <span>{t("settings.thinkingExpandedDefault")}</span>
                <ConfigSwitch
                  checked={thinkingExpanded}
                  label={t("settings.thinkingExpandedDefault")}
                  onChange={(enabled) => {
                    setThinkingExpandedByDefault(enabled);
                    setThinkingExpanded(enabled);
                  }}
                />
              </div>
              <div className="settings-chat-option settings-chat-range-option">
                <div className="settings-chat-range-header">
                  <label htmlFor="settings-chat-content-width">{t("settings.chatContentWidth")}</label>
                  <output htmlFor="settings-chat-content-width">{chatContentWidth}px</output>
                  <ConfigButton
                    variant="ghost"
                    size="small"
                    className="settings-chat-reset"
                    title={t("settings.resetChatContentWidth")}
                    aria-label={t("settings.resetChatContentWidth")}
                    disabled={chatContentWidth === CHAT_CONTENT_WIDTH_DEFAULT}
                    onClick={() => setChatContentWidth(CHAT_CONTENT_WIDTH_DEFAULT)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
                    </svg>
                  </ConfigButton>
                </div>
                <input
                  id="settings-chat-content-width"
                  type="range"
                  min={CHAT_CONTENT_WIDTH_MIN}
                  max={CHAT_CONTENT_WIDTH_MAX}
                  step={10}
                  value={chatContentWidth}
                  style={rangeProgressStyle(chatContentWidth, CHAT_CONTENT_WIDTH_MIN, CHAT_CONTENT_WIDTH_MAX)}
                  onChange={(event) => setChatContentWidth(Number(event.target.value))}
                />
              </div>
              <div className="settings-chat-option settings-chat-range-option">
                <div className="settings-chat-range-header">
                  <label htmlFor="settings-chat-content-font-size">{t("settings.chatContentFontSize")}</label>
                  <output htmlFor="settings-chat-content-font-size">{fontSize}px</output>
                  <ConfigButton
                    variant="ghost"
                    size="small"
                    className="settings-chat-reset"
                    title={t("settings.resetChatContentFontSize")}
                    aria-label={t("settings.resetChatContentFontSize")}
                    disabled={fontSize === CHAT_CONTENT_FONT_SIZE_DEFAULT}
                    onClick={() => setFontSize(CHAT_CONTENT_FONT_SIZE_DEFAULT)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
                    </svg>
                  </ConfigButton>
                </div>
                <input
                  id="settings-chat-content-font-size"
                  type="range"
                  min={CHAT_CONTENT_FONT_SIZE_MIN}
                  max={CHAT_CONTENT_FONT_SIZE_MAX}
                  step={1}
                  value={fontSize}
                  style={rangeProgressStyle(fontSize, CHAT_CONTENT_FONT_SIZE_MIN, CHAT_CONTENT_FONT_SIZE_MAX)}
                  onChange={(event) => setFontSize(Number(event.target.value))}
                />
              </div>
              <div className="settings-chat-option settings-chat-switch-option" data-topic="quote">
                <span>{t("settings.quoteSelection")}</span>
                <ConfigSwitch
                  checked={quoteSelectionEnabled}
                  label={t("settings.quoteSelection")}
                  onChange={onQuoteSelectionChange}
                />
              </div>
              <div className="settings-chat-option settings-chat-switch-option" data-topic="sound">
                <span>{t("settings.completionSound")}</span>
                <ConfigSwitch
                  checked={soundEnabled}
                  label={t("settings.completionSound")}
                  onChange={(enabled) => { if (enabled !== soundEnabled) onSoundToggle(); }}
                />
              </div>
              <ArtifactsSettingRow />
              <AutoTitleSettingRow />
              <div className="settings-chat-option settings-chat-switch-option" role="radiogroup" aria-label={t("settings.enterSendMode")}>
                <span>{t("settings.enterSendMode")}</span>
                <div className="settings-send-mode-options">
                  <label className="settings-send-mode-option">
                    <input
                      type="radio"
                      name="enter-send-mode"
                      value="enter"
                      checked={enterSendMode === "enter"}
                      onChange={() => setEnterSendMode("enter")}
                      className="sr-only"
                    />
                    <span className="settings-send-mode-label">{t("settings.enterSendModeEnter")}</span>
                  </label>
                  <label className="settings-send-mode-option">
                    <input
                      type="radio"
                      name="enter-send-mode"
                      value="ctrlEnter"
                      checked={enterSendMode === "ctrlEnter"}
                      onChange={() => setEnterSendMode("ctrlEnter")}
                      className="sr-only"
                    />
                    <span className="settings-send-mode-label">{t("settings.enterSendModeCtrlEnter")}</span>
                  </label>
                </div>
              </div>
              <div className="settings-chat-option settings-chat-choice-option" data-topic="diff">
                <span title={t("appSettings.diffViewModeHint")}>{t("appSettings.diffViewMode")}</span>
                <div className="settings-choice-group" role="radiogroup" onKeyDown={handleRadioGroupKeyDown} aria-label={t("appSettings.diffViewMode")}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={diffViewMode === "split"}
                    tabIndex={diffViewMode === "split" ? 0 : -1}
                    className="settings-choice-option"
                    onClick={() => setDiffViewMode("split")}
                  >
                    {t("appSettings.diffViewModeSplit")}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={diffViewMode === "unified"}
                    tabIndex={diffViewMode === "unified" ? 0 : -1}
                    className="settings-choice-option"
                    onClick={() => setDiffViewMode("unified")}
                  >
                    {t("appSettings.diffViewModeUnified")}
                  </button>
                </div>
              </div>
              <div className="settings-chat-option settings-chat-choice-option" data-topic="process">
                <span title={t("appSettings.processThinkingHint")}>{t("appSettings.processThinking")}</span>
                <div className="settings-choice-group" role="radiogroup" onKeyDown={handleRadioGroupKeyDown} aria-label={t("appSettings.processThinking")}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!showProcessThinking}
                    tabIndex={!showProcessThinking ? 0 : -1}
                    className="settings-choice-option"
                    onClick={() => setShowProcessThinking(false)}
                  >
                    {t("appSettings.processThinkingHide")}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={showProcessThinking}
                    tabIndex={showProcessThinking ? 0 : -1}
                    className="settings-choice-option"
                    onClick={() => setShowProcessThinking(true)}
                  >
                    {t("appSettings.processThinkingShow")}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>

        <div className="settings-general-col">
          <DesktopAppSection />

          <AgentBehaviorSection />

          <ChatsSettingsSection />
        </div>
      </div>

      {/* Low-traffic network and power-user options, grouped after the everyday ones. */}
      <div className="settings-general-group">
        <h3 className="settings-general-group-title">{t("settings.advancedGroup")}</h3>
        <div className="settings-general-columns">
          <div className="settings-general-col">
            <NetworkProxySection />

            <TerminalSettingsSection />

            {shellSettings?.isWindows && (
              <section className="settings-general-section">
                <h3 className="settings-general-heading">{t("settings.shellTool")}</h3>
                <p className="settings-general-description">{t("settings.shellToolDescription")}</p>
                <div className="settings-shell-option">
                  <span>{t("settings.usePowerShell")}</span>
                  <ConfigSwitch
                    checked={shellSettings.powerShellEnabled}
                    loading={shellSaving}
                    label={t("settings.usePowerShell")}
                    onChange={(enabled) => void togglePowerShell(enabled)}
                  />
                </div>
                {shellError && <p role="alert" className="settings-general-error">{shellError}</p>}
              </section>
            )}
          </div>

          <div className="settings-general-col">
            <RelaySection />

            <RemoteAccessSection />

            <TelemetrySettingsSection />
          </div>
        </div>
      </div>

      {webAuthEnabled && (
        <section className="settings-general-section">
          <ConfigButton variant="secondary" disabled={loggingOut} onClick={() => void logOut()}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
            </svg>
            {loggingOut ? t("auth.loggingOut") : t("auth.logOut")}
          </ConfigButton>
          {logoutError && <p role="alert" className="settings-general-error">{logoutError}</p>}
        </section>
      )}

      <footer className="settings-general-intro settings-general-about">
        <p className="settings-general-tagline">
          {t(isTauriDesktop() ? "appSettings.tagline" : "appSettings.webTagline", { product: PRODUCT_NAME })}
        </p>
      </footer>
    </div>
  );
}

/** How far a range slider is filled, for the themed track in native-theme.css. */
function rangeProgressStyle(value: number, min: number, max: number): CSSProperties {
  const ratio = max > min ? (value - min) / (max - min) : 0;
  return { "--range-progress": `${Math.round(Math.min(1, Math.max(0, ratio)) * 1000) / 10}%` } as CSSProperties;
}

export const SETTINGS_SECTION_ITEMS: { id: SettingsSection; labelKey: string; requiresProject: boolean }[] = [
  { id: "general", labelKey: "settings.general", requiresProject: false },
  { id: "appearance", labelKey: "settings.appearance", requiresProject: false },
  { id: "models", labelKey: "common.models", requiresProject: false },
  { id: "skills", labelKey: "common.skills", requiresProject: true },
  { id: "agents", labelKey: "common.agents", requiresProject: true },
  { id: "plugins", labelKey: "common.plugins", requiresProject: true },
  { id: "mcp", labelKey: "settings.mcp", requiresProject: false },
];

// A phone shows Settings one level at a time: the sections, a section (its list), a row's detail.
type PhoneLevel = "home" | "section" | "detail";

const PHONE_PARENT_LEVEL: Record<PhoneLevel, PhoneLevel> = { home: "home", section: "home", detail: "section" };
const PHONE_LEVEL_DEPTH: Record<PhoneLevel, number> = { home: 0, section: 1, detail: 2 };
const PHONE_LEVEL_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/**
 * A phone's level change slides the new level in: from the right going in,
 * from the left (a shorter way, fading up) going back, as a navigation stack
 * does. The header's Back and title fade in with it. Only the new level moves
 * (the old one is gone at once), so the main area clips it; nothing moves
 * under prefers-reduced-motion.
 */
function animatePhoneLevelChange(main: HTMLElement | null, header: HTMLElement | null, from: PhoneLevel, to: PhoneLevel) {
  if (!main || typeof main.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const forward = PHONE_LEVEL_DEPTH[to] > PHONE_LEVEL_DEPTH[from];
  main.animate(forward
    ? [
      { transform: "translateX(100%)", boxShadow: "-12px 0 24px rgba(0, 0, 0, 0.12)" },
      { transform: "translateX(0)", boxShadow: "-12px 0 24px rgba(0, 0, 0, 0)" },
    ]
    : [{ transform: "translateX(-30%)", opacity: 0.4 }, { transform: "translateX(0)", opacity: 1 }], {
    duration: 280,
    easing: PHONE_LEVEL_EASING,
  });
  header?.querySelectorAll<HTMLElement>(".settings-phone-back, .settings-dialog-title").forEach((element) => {
    element.animate([
      { opacity: 0, transform: `translateX(${forward ? 16 : -16}px)` },
      { opacity: 1, transform: "translateX(0)" },
    ], { duration: 220, easing: PHONE_LEVEL_EASING });
  });
}

/**
 * The phone's level, with an entry in the browser history for each level
 * entered, so the system Back gesture goes up one level instead of leaving the
 * page. The entry copies the current history state (Next's router reads it)
 * and keeps the URL. Closing Settings drops the entries it added.
 */
function usePhoneSettingsLevel(isPhone: boolean, openAtHome: boolean) {
  const [level, setLevel] = useState<PhoneLevel>(openAtHome ? "home" : "section");
  // A desktop shows a section, so a window narrowed to a phone's width stays
  // on it instead of falling back to the level the panel opened at.
  if (!isPhone && level !== "section") setLevel("section");
  const levelRef = useRef(level);
  levelRef.current = level;
  const pushedRef = useRef(0);

  useEffect(() => {
    if (!isPhone) return;
    const onPopState = () => {
      if (pushedRef.current === 0) return;
      pushedRef.current -= 1;
      setLevel((current) => PHONE_PARENT_LEVEL[current]);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isPhone]);

  const enter = useCallback((next: PhoneLevel) => {
    if (!isPhone) return;
    window.history.pushState(window.history.state, "");
    pushedRef.current += 1;
    setLevel(next);
  }, [isPhone]);

  const goUp = useCallback(() => {
    // An entry this panel added: popstate goes up, as the system Back does.
    if (pushedRef.current > 0) window.history.back();
    else setLevel((current) => PHONE_PARENT_LEVEL[current]);
  }, []);

  const dropHistory = useCallback(() => {
    const pushed = pushedRef.current;
    pushedRef.current = 0;
    if (pushed > 0) window.history.go(-pushed);
  }, []);

  return { level, levelRef, enter, goUp, dropHistory };
}

export function SettingsPanel({
  cwd,
  sessionId,
  initialSection,
  modelSlotRef,
  onChooseSkill,
  openAtHome = false,
  onClose: closeSettings,
  onSessionReloaded,
  quoteSelectionEnabled,
  onQuoteSelectionChange,
  soundEnabled,
  onSoundToggle,
  projectTrust,
  onOpenTrustDialog,
  onProjectTrustChanged,
}: Props) {
  const { t } = useI18n();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [mountedSections, setMountedSections] = useState<ReadonlySet<SettingsSection>>(
    () => new Set([section]),
  );
  // Which sections need a project is decided once, in lib/settings-navigation.ts.
  const sections = SETTINGS_SECTION_ITEMS.map((item) => {
    const resource = item.id !== "general" && item.id !== "appearance";
    return {
      id: item.id,
      label: t(item.labelKey),
      requiresProject: settingsSectionRequiresProject(item.id),
      resourceTitle: resource ? t(`settingsResource.${item.id}`) : undefined,
      resourceHint: resource ? t(`settingsResource.${item.id}Hint`) : undefined,
    };
  });
  const sectionRequiresProject = settingsSectionRequiresProject(section);
  // P1: a phone shows one level at a time (sections, a section, a row's detail).
  const isPhone = useIsMobile();
  const phone = usePhoneSettingsLevel(isPhone, openAtHome);
  const { dropHistory, enter: enterPhoneLevel, goUp: goUpPhoneLevel, levelRef: phoneLevelRef } = phone;
  const headerRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const shownPhoneLevelRef = useRef(phone.level);
  // Before paint, so the new level never shows in place first.
  useLayoutEffect(() => {
    const from = shownPhoneLevelRef.current;
    shownPhoneLevelRef.current = phone.level;
    if (isPhone && from !== phone.level) animatePhoneLevelChange(mainRef.current, headerRef.current, from, phone.level);
  }, [isPhone, phone.level]);
  // A signed desktop update installs and relaunches the app; the dialog must not
  // be dismissible from under it (the Version & Updates block reports the phase).
  // Every way out (×, Escape, backdrop, an embedded panel's Close) is onClose.
  const [busy, setBusy] = useState(false);
  const onClose = useCallback(() => {
    if (busy) return;
    dropHistory();
    closeSettings();
  }, [busy, closeSettings, dropHistory]);
  const sectionLabel = sections.find((item) => item.id === section)?.label ?? t("settings.title");
  // Named by the detail's active row (ConfigSidebarItem); none until one reports.
  const [detailTitle, setDetailTitle] = useState<string | null>(null);
  const [desktopDetail, setDesktopDetail] = useState(false);
  if (isPhone && desktopDetail) setDesktopDetail(false);
  const detailBackRef = useRef<HTMLButtonElement>(null);
  const detailOpener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (desktopDetail && !isPhone) detailBackRef.current?.focus();
    else if (detailOpener.current) {
      const opener = detailOpener.current.isConnected ? detailOpener.current
        : mainRef.current?.querySelector<HTMLElement>('.settings-section-host:not([hidden]) .config-sidebar-item[aria-current="page"]');
      opener?.focus();
      detailOpener.current = null;
    }
  }, [desktopDetail, isPhone]);
  const detailNavigation = useMemo<ConfigDetailNavigation>(() => ({
    detailOpen: isPhone ? phone.level === "detail" : desktopDetail,
    openDetail: () => {
      if (phoneLevelRef.current !== "section") return;
      setDetailTitle(null);
      if (isPhone) enterPhoneLevel("detail");
      else {
        detailOpener.current = document.activeElement as HTMLElement | null;
        setDesktopDetail(true);
      }
    },
    closeDetail: () => {
      if (!isPhone) setDesktopDetail(false);
      else if (phoneLevelRef.current === "detail") goUpPhoneLevel();
    },
    reportDetailTitle: setDetailTitle,
  }), [desktopDetail, isPhone, enterPhoneLevel, goUpPhoneLevel, phone.level, phoneLevelRef]);

  useEffect(() => setLastSettingsSection(initialSection), [initialSection]);

  // Per-platform dialog styling (native-theme.css) keys off <html data-platform>; set before paint.
  useLayoutEffect(() => { applyUiPlatform(); }, []);

  // Bubble phase, unless something nearer handled the key. The trust dialog,
  // which opens above Settings, takes Escape in the capture phase and stops it,
  // so one Escape closes that dialog and leaves Settings open. A busy update
  // keeps the dialog open with it (see onBusyChange above).
  useEffect(() => listenForPanelEscape(document, () => {
    if (busy) return;
    if (detailNavigation.detailOpen) detailNavigation.closeDetail();
    else onClose();
  }), [onClose, busy, detailNavigation]);

  // Focus moves into Settings as it opens and back to what had it once it closes. Left
  // on the chat composer (a bare /mcp opens Settings from there), Escape would reach the
  // composer first and stop a running agent, which also kept Settings open. A layout
  // effect, so the opener is read before a section focuses its own search box.
  const dialogRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => focusModalPanel(document, dialogRef.current, {
    restoreTextEntry: !window.matchMedia?.("(pointer: coarse)").matches,
  }), []);

  useEffect(() => {
    if (cwd || !sectionRequiresProject) return;
    setDesktopDetail(false);
    setSection("general");
    setMountedSections((current) => new Set(current).add("general"));
    setLastSettingsSection("general");
  }, [cwd, sectionRequiresProject]);

  const activateSection = (nextSection: SettingsSection) => {
    detailOpener.current = null;
    setDesktopDetail(false);
    setMountedSections((current) => new Set(current).add(nextSection));
    setSection(nextSection);
    setLastSettingsSection(nextSection);
  };

  const openSectionFromHome = (nextSection: SettingsSection) => {
    activateSection(nextSection);
    enterPhoneLevel("section");
  };

  const [destination, setDestination] = useState<SettingsDestination | null>(null);
  useLayoutEffect(() => {
    if (!destination) return;
    setDestination(null);
    const host = mainRef.current?.querySelector<HTMLElement>(".settings-section-host:not([hidden])");
    if (!host || section !== destination.section) return;
    const match = destination.selector ? host.querySelector<HTMLElement>(destination.selector) : null;
    const advanced = match?.closest("details");
    if (advanced) advanced.open = true;
    // Focus a row, not a switch or text box: navigation must not change a value or open a phone keyboard.
    const intro = host.querySelector<HTMLElement>(".settings-resource-intro");
    const target = match?.closest<HTMLElement>(".settings-chat-option, .settings-option, .settings-general-section")
      ?? (intro?.offsetHeight ? intro : host.querySelector<HTMLElement>(".settings-general > .settings-general-title")) ?? host;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    if (target !== host) target.scrollIntoView({ block: "center", inline: "nearest" });
  }, [destination, section]);
  const search = (
    <SettingsSearch sections={sections} hasProject={Boolean(cwd)} onNavigate={(result) => {
      if (!cwd && settingsSectionRequiresProject(result.section)) return;
      if (isPhone) openSectionFromHome(result.section);
      else activateSection(result.section);
      setDestination(result);
    }} />
  );

  const moveSectionFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".settings-section-tab:not(:disabled)"));
    const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    const next = event.key === "ArrowDown" || event.key === "ArrowRight" ? (current + 1) % tabs.length
      : event.key === "ArrowUp" || event.key === "ArrowLeft" ? (current - 1 + tabs.length) % tabs.length
      : event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : -1;
    if (next < 0) return;
    event.preventDefault();
    tabs[next].focus();
  };

  const sectionHost = (id: SettingsSection, content: ReactNode) => {
    if (!mountedSections.has(id)) return null;
    const item = sections.find(section => section.id === id);
    return (
      <div
        key={id}
        hidden={section !== id || phone.level === "home"}
        data-phone-level={isPhone ? phone.level : undefined}
        className="settings-section-host"
      >
        {!isPhone && desktopDetail && section === id && (
          <button type="button" ref={detailBackRef} className="settings-detail-back native-button"
            onClick={detailNavigation.closeDetail} aria-label={t("settings.backTo", { name: sectionLabel })}>
            <span aria-hidden="true">‹</span> {sectionLabel}
          </button>
        )}
        {item?.resourceTitle && (
          <header className="settings-resource-intro">
            <SettingsSectionIcon section={id} size={20} />
            <div>
              <h2 className="settings-general-title">{item.resourceTitle}</h2>
              <p>{item.resourceHint}</p>
            </div>
          </header>
        )}
        {id === "models" && section === id && !detailNavigation.detailOpen && modelSlotRef && <div ref={modelSlotRef} />}
        <ConfigDetailNavigationContext.Provider value={section === id ? detailNavigation : null}>
          {content}
        </ConfigDetailNavigationContext.Provider>
        {id === "skills" && onChooseSkill && !detailNavigation.detailOpen && (
          <button type="button" className="settings-use-skill native-button" disabled={busy} onClick={() => {
            onClose();
            onChooseSkill();
          }}>{t("settings.useSkill")} →</button>
        )}
      </div>
    );
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("settings.title")}
      tabIndex={-1}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}
      className="settings-dialog-backdrop"
      data-modal-background=""
    >
      <div className="settings-dialog-surface">
        <div ref={headerRef} className="settings-dialog-header">
          {isPhone && phone.level !== "home" && (() => {
            const backName = phone.level === "detail" ? sectionLabel : t("settings.title");
            return (
              <button
                type="button"
                className="settings-phone-back"
                onClick={goUpPhoneLevel}
                aria-label={t("settings.backTo", { name: backName })}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
                <span>{backName}</span>
              </button>
            );
          })()}
          {/* A phone names the level it shows: Settings, the section, the detail's row. */}
          <strong className="settings-dialog-title">
            {!isPhone || phone.level === "home"
              ? t("settings.title")
              : phone.level === "section" ? sectionLabel : detailTitle}
          </strong>
          {!isPhone && search}
          <nav aria-label={t("settings.title")} className="settings-section-tabs" onKeyDown={moveSectionFocus}>
            {sections.map((item) => {
              const selected = section === item.id;
              const disabled = item.requiresProject && !cwd;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="settings-section-tab"
                  disabled={disabled}
                  // One tab stop for the whole list; arrow keys move within it (#227).
                  tabIndex={selected ? 0 : -1}
                  title={disabled ? t("settings.projectRequired") : item.label}
                  aria-current={selected ? "page" : undefined}
                  onClick={() => activateSection(item.id)}
                >
                  <SettingsSectionIcon section={item.id} />
                  <span className="settings-section-tab-label">{item.label}</span>
                </button>
              );
            })}
          </nav>
          <button type="button" onClick={onClose} title={t("i18n.close")} aria-label={t("i18n.close")} className="config-close-button settings-dialog-close">×</button>
        </div>

        <div ref={mainRef} className="settings-dialog-main">
          {isPhone && phone.level === "home" && (
            <nav aria-label={t("settings.title")} className="settings-phone-home">
              {search}
              {sections.map((item) => {
                const disabled = item.requiresProject && !cwd;
                const note = disabled ? t("settings.projectRequired") : item.resourceHint;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="settings-phone-home-item"
                    disabled={disabled}
                    aria-describedby={note ? `settings-phone-home-${item.id}-note` : undefined}
                    aria-label={item.label}
                    onClick={() => openSectionFromHome(item.id)}
                  >
                    <SettingsSectionIcon section={item.id} size={20} />
                    <span className="settings-phone-home-label">
                      <span>{item.label}</span>
                      {note && <span id={`settings-phone-home-${item.id}-note`} className="settings-phone-home-note">{note}</span>}
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="settings-phone-home-chevron">
                      <path d="m9 18 6-6-6-6" />
                    </svg>
                  </button>
                );
              })}
            </nav>
          )}
          {sectionHost("general", <GeneralSettings sessionId={sessionId} onSessionReloaded={onSessionReloaded} quoteSelectionEnabled={quoteSelectionEnabled} onQuoteSelectionChange={onQuoteSelectionChange} soundEnabled={soundEnabled} onSoundToggle={onSoundToggle} onBusyChange={setBusy} />)}
          {sectionHost("appearance", <AppearanceSettings />)}
          {sectionHost("models", <ModelsConfig embedded cwd={cwd} onClose={onClose} onOpenMcp={() => activateSection("mcp")} />)}
          {/* Visited sections stay mounted, so the ones whose answer depends on trust take the page's
              status and load again in place when trusting from Settings › MCP changes it. */}
          {cwd && sectionHost("skills", <SkillsConfig embedded key={cwd} cwd={cwd} trust={projectTrust} onClose={onClose} />)}
          {cwd && sectionHost("agents", <AgentsConfig embedded key={cwd} cwd={cwd} sessionId={sessionId} trust={projectTrust} onClose={onClose} onReloaded={onSessionReloaded} />)}
          {cwd && sectionHost("plugins", <PluginsConfig embedded key={cwd} cwd={cwd} sessionId={sessionId} trust={projectTrust} onClose={onClose} onReloaded={onSessionReloaded} />)}
          {/* No project needed: the global mcp.json is listed alone, and a project adds its group. */}
          {sectionHost("mcp", <McpConfig embedded key={cwd ?? ""} cwd={cwd} trust={projectTrust} onTrustProject={onOpenTrustDialog} onProjectTrustChanged={onProjectTrustChanged} onClose={onClose} />)}
        </div>
      </div>
    </div>
  );
}
