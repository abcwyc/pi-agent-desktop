export interface Phrase {
  title: string;
  text: string;
}

export function isPhraseList(value: unknown): value is Phrase[] {
  return Array.isArray(value) && value.every(item =>
    typeof item?.title === "string" && item.title.trim() && !/[\r\n]/.test(item.title)
    && typeof item.text === "string" && item.text.trim());
}
