export const LOCAL_TEXT = "local-text";
export const imagePath = /\.(?:png|jpe?g|webp|gif|tiff?)$/i;
export const documentPath = /\.(?:pdf|docx?|xlsx?|pptx?)$/i;
export function canConvert(path: string, mode: string) {
  return !!mode && (documentPath.test(path) || (mode !== LOCAL_TEXT && imagePath.test(path)));
}
