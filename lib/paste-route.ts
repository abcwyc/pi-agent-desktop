/**
 * Decides how the composer handles a paste event.
 *
 * - "image-items": the browser handed us image items; attach them.
 * - "native-image": the desktop shell's WebKitGTK gave no image item and no plain
 *   text (WebKit bug 320303, #40), so read an image from the native clipboard.
 * - "text": everything else goes through the normal text path (long-paste
 *   attachment, HTML link conversion, or the browser's default insert).
 *
 * WebKitGTK also reports empty `types`/`items` for text written by another
 * process while `getData("text/plain")` still returns it (#294), so an empty
 * item list alone must not route to the native image read. HTML without plain
 * text does: an image copied in a browser carries an `<img>` as text/html, and
 * a textarea inserts nothing from HTML alone (#335).
 */
export type PasteRoute = "image-items" | "native-image" | "text";

export function choosePasteRoute(input: {
  compact: boolean;
  itemTypes: readonly string[];
  text: string;
  desktop: boolean;
}): PasteRoute {
  if (input.compact) return "text";
  if (input.itemTypes.some((type) => type.startsWith("image/"))) return "image-items";
  if (input.desktop && !input.text && input.itemTypes.every((type) => type === "text/html")) return "native-image";
  return "text";
}
