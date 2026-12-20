import { forkEnLocale } from "./fork-messages/en.ts";
import { forkZhCNLocale } from "./fork-messages/zh-CN.ts";
import { forkZhTWLocale } from "./fork-messages/zh-TW.ts";
import type { LocalePlugin } from "./types";

/**
 * Every language at once, for code that checks them against each other. The page
 * must not import this: it loads one language at a time (./lazy-locales.ts).
 */
export const forkLocalePlugins: LocalePlugin[] = [forkEnLocale, forkZhCNLocale, forkZhTWLocale];

/** Test helpers use the same final English pack the provider supplies. */
export const englishMessages = forkLocalePlugins[0].messages;
