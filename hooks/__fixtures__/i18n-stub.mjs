// Stands in for hooks/useI18n in hook tests that render without an I18nProvider.
export function useI18n() {
  return { locale: "en", t: (key) => key };
}
