import { forkEnLocale } from "./fork-messages/en.ts";
import type { Locale, LocalePlugin } from "./types";

/**
 * The page's languages. English is always there: the server renders it, and it
 * fills in for a missing message. The others are 100+ KB each and load when one
 * is picked.
 */

export const LOCALE_OPTIONS: ReadonlyArray<{ id: Locale; label: string }> = [
  { id: "en", label: "English" },
  { id: "zh-CN", label: "简体中文" },
  { id: "zh-TW", label: "繁體中文" },
];

const loaders: Record<Exclude<Locale, "en">, () => Promise<LocalePlugin>> = {
  "zh-CN": () => import("./fork-messages/zh-CN.ts").then((module) => module.forkZhCNLocale),
  "zh-TW": () => import("./fork-messages/zh-TW.ts").then((module) => module.forkZhTWLocale),
};

/** Messages of the languages loaded so far; `translateMessage()` falls back to English. */
export const loadedMessages: Record<string, Record<string, string>> = { en: forkEnLocale.messages };
const loading = new Map<Locale, Promise<void>>();

/** Loads a language once; a failed load is tried again by the next call. */
export function loadLocale(locale: Locale): Promise<void> {
  if (locale === "en" || loadedMessages[locale]) return Promise.resolve();
  let pending = loading.get(locale);
  if (!pending) {
    pending = loaders[locale]().then(
      (plugin) => { loadedMessages[locale] = plugin.messages; },
      (error: unknown) => {
        loading.delete(locale);
        throw error;
      },
    );
    loading.set(locale, pending);
  }
  return pending;
}
