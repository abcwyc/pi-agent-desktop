/**
 * Decides how the composer handles a paste event.
 *
 * - "image-items": the browser handed us image items; attach them.
 * - "native-image": the desktop shell's WebKitGTK gave an empty item list and no
 *   text either (WebKit bug 320303, #40), so read an image from the native clipboard.
 * - "text": everything else goes through the normal text path (long-paste
 *   attachment, HTML link conversion, or the browser's default insert).
 *
 * WebKitGTK also reports empty `types`/`items` for text written by another
 * process while `getData("text/plain")` still returns it (#294), so an empty
 * item list alone must not route to the native image read.
 */
export type PasteRoute = "image-items" | "native-image" | "text";

export function choosePasteRoute(input: {
  compact: boolean;
  itemTypes: readonly string[];
  text: string;
  html: string;
  desktop: boolean;
}): PasteRoute {
  if (input.compact) return "text";
  if (input.itemTypes.some((type) => type.startsWith("image/"))) return "image-items";
  if (input.itemTypes.length === 0 && input.desktop && !input.text && !input.html) return "native-image";
  return "text";
}
