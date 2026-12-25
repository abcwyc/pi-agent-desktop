"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { APP_PREF_KEYS, getPref, setPref } from "@/lib/app-prefs";
import { LOCALE_OPTIONS, loadLocale, loadedMessages } from "@/lib/i18n/lazy-locales";
import { resolveBrowserLocale } from "@/lib/i18n/browser-locale";
import { translateMessage } from "@/lib/i18n/format";
import type { Locale, TranslationParams } from "@/lib/i18n/types";

const defaultLocale: Locale = "en";

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: TranslationParams) => string;
  supportedLocales: typeof LOCALE_OPTIONS;
  /** The stored language is on screen (or could not be loaded); until then the page is English. */
  localeReady: boolean;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function readInitialLocale(): Locale {
  const stored = getPref(APP_PREF_KEYS.locale);
  if (stored === "en" || stored === "zh-CN" || stored === "zh-TW") return stored;
  // Nothing chosen yet: the system's language. A choice in Settings › General wins from then on.
  return typeof navigator === "undefined" ? defaultLocale : resolveBrowserLocale(navigator.languages ?? [navigator.language]);
}

// Asked for while the page's code is still starting, so a stored language is on
// its way before React hydrates. The provider below handles a failure.
if (typeof window !== "undefined") void loadLocale(readInitialLocale()).catch(() => {});

/**
 * 提供 Pi Web 的界面语言状态和翻译能力。
 * @param props React 子节点
 * @returns 包含语言上下文的 React 节点
 */
export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(defaultLocale);
  const [localeReady, setLocaleReady] = useState(false);
  // The last language asked for: one that loads slower must not replace it.
  const requestedRef = useRef<Locale>(defaultLocale);

  const applyLocale = useCallback(async (next: Locale): Promise<boolean> => {
    requestedRef.current = next;
    if (!loadedMessages[next]) await loadLocale(next);
    if (requestedRef.current !== next) return false;
    setLocaleState(next);
    document.documentElement.lang = next;
    return true;
  }, []);

  useEffect(() => {
    // A language that does not load leaves the page in English, and stays stored for the next visit.
    void applyLocale(readInitialLocale()).catch(() => {}).finally(() => setLocaleReady(true));
  }, [applyLocale]);

  const setLocale = useCallback((next: Locale) => {
    void applyLocale(next).then(
      (applied) => { if (applied) setPref(APP_PREF_KEYS.locale, next); },
      (error: unknown) => console.error(`Could not load the ${next} messages:`, error),
    );
  }, [applyLocale]);

  const t = useCallback((key: string, params?: TranslationParams) => translateMessage(locale, key, loadedMessages, params), [locale]);
  const value = useMemo(() => ({ locale, setLocale, t, supportedLocales: LOCALE_OPTIONS, localeReady }), [locale, setLocale, t, localeReady]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * 获取当前组件树中的国际化能力。
 * @returns 当前 locale、翻译函数、语言切换函数和支持的语言列表
 * @throws 当组件不在 I18nProvider 内时抛出异常
 */
export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside I18nProvider");
  return context;
}
