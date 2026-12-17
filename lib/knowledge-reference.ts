import { isKnowledgeReference, KNOWLEDGE_HEADER, splitAttachedFiles } from "./chat-attachments";

export interface ReferenceFigure {
  token: string;
  label: string;
  path: string;
}

export function readFigures(content: string) {
  if (!content.includes(KNOWLEDGE_HEADER)) return;
  const file = splitAttachedFiles(content).files.findLast(isKnowledgeReference);
  if (!file) return;
  try {
    const json = JSON.parse(file.text.slice(file.text.indexOf("\n{") + 1));
    if (typeof json.knowledge_id !== "string" || !Array.isArray(json.figures) || !json.figures.length ||
        json.figures.length > 2 || !json.figures.every((item: ReferenceFigure) =>
          typeof item?.path === "string" && typeof item.label === "string" && /^[a-f0-9]{64}$/.test(item.token))) return;
    return {
      id: json.knowledge_id as string, figures: json.figures as ReferenceFigure[],
      sent: json.sent_images === json.figures.length ? json.figures.length as number : 0,
      userCount: json.user_images as number,
    };
  } catch { return; }
}

// The composer appends retrieved images last. Never replay them on edit or retry.
export function userImagesOnly<T>(content: string, images: T[]): T[] {
  const ref = readFigures(content);
  return ref?.sent && ref.userCount + ref.sent === images.length ? images.slice(0, ref.userCount) : images;
}

export async function loadFigure(id: string, item: ReferenceFigure, signal: AbortSignal) {
  const response = await fetch("/api/knowledge", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal, cache: "no-store",
    body: JSON.stringify({ action: "figure", id, token: item.token, path: item.path }),
  });
  if (!response.ok) throw new Error("gone");
  const { data } = await response.json();
  if (typeof data !== "string" || !data) throw new Error("gone");
  return { data, mimeType: "image/jpeg", previewUrl: "data:image/jpeg;base64," + data };
}
