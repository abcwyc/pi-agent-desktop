import { APP_PREF_KEYS, getPrefJson } from "./app-prefs";
import { CHAT_ATTACHMENT_MAX_FILES, splitMessageForComposer } from "./chat-attachments";
import { userImagesOnly } from "./knowledge-reference";
import {
  MAX_ATTACHED_IMAGES,
  isBase64ImageWithinLimits,
} from "./image-attachments";

export interface ChatDraftImage {
  data: string;
  mimeType: string;
}

/** A text file attached in a chat composer (see lib/chat-attachments.ts). */
export interface ChatDraftFile {
  id: string;
  name: string;
  size: number;
  text: string;
}

export interface ChatDraft {
  value: string;
  images: ChatDraftImage[];
  /**
   * Attached text files. Kept for the life of the page only: a file can be 256 KB, which
   * would not fit the localStorage budget the drafts share, so they never reach storage.
   */
  files?: ChatDraftFile[];
}

const drafts = new Map<string, ChatDraft>();
const MAX_PERSISTED_IMAGE_BYTES = 400_000; // approx decoded size via base64 length
const MAX_PERSISTED_DRAFTS = 40;

const STORAGE_PREFIX = "pi-chat-draft-v2:";
const pending = new Set<string>();
let migrated = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** Where a fresh composer's draft waits once the page leaves it; the next fresh composer in that cwd takes it back. */
export function parkedNewSessionDraftKey(cwd: string): string {
  return `parked-new:${cwd}`;
}

function cloneDraft(draft: ChatDraft): ChatDraft {
  return {
    value: draft.value,
    images: draft.images.map((image) => ({ ...image })),
    ...(draft.files?.length ? { files: draft.files.map((file) => ({ ...file })) } : {}),
  };
}

function isEmptyDraft(draft: ChatDraft): boolean {
  return !draft.value && draft.images.length === 0 && !draft.files?.length;
}

function imagePersistable(image: ChatDraftImage): boolean {
  // base64 length ≈ 4/3 of bytes; keep a conservative cap so localStorage stays usable.
  return typeof image?.data === "string" && typeof image.mimeType === "string" && image.data.length * 0.75 <= MAX_PERSISTED_IMAGE_BYTES;
}

function storedFields(draft: ChatDraft): ChatDraft {
  return { value: draft.value, images: draft.images.filter(imagePersistable) };
}

function migrateDrafts(storage: Storage): void {
  if (migrated) return;
  const legacy = getPrefJson<Record<string, ChatDraft>>(APP_PREF_KEYS.chatDrafts);
  if (legacy) {
    let at = 0;
    for (const [key, draft] of Object.entries(legacy)) {
      const target = STORAGE_PREFIX + key;
      if (typeof draft?.value !== "string" || !Array.isArray(draft.images) || storage.getItem(target) !== null) continue;
      storage.setItem(target, JSON.stringify({ ...storedFields(draft), at: ++at }));
    }
    storage.removeItem(APP_PREF_KEYS.chatDrafts);
  }
  migrated = true;
}

function trimStoredDrafts(storage: Storage): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  if (keys.length <= MAX_PERSISTED_DRAFTS) return;
  const oldestFirst = keys.map(key => ({ key, at: JSON.parse(storage.getItem(key) ?? "null")?.at ?? 0 }))
    .sort((a, b) => a.at - b.at);
  for (const { key } of oldestFirst.slice(0, keys.length - MAX_PERSISTED_DRAFTS)) storage.removeItem(key);
}

function schedulePersist(key: string): void {
  if (typeof window === "undefined") return;
  pending.delete(key);
  pending.add(key);
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const storage = window.localStorage;
      migrateDrafts(storage);
      const now = Date.now();
      const count = pending.size;
      let index = 0;
      for (const changed of pending) {
        const draft = drafts.get(changed);
        const target = STORAGE_PREFIX + changed;
        try {
          if (draft) {
            // Preserve edit order within a single debounced batch.
            const at = now + index++ / count;
            storage.setItem(target, JSON.stringify({ ...storedFields(draft), at }));
          } else {
            storage.removeItem(target);
          }
          pending.delete(changed);
        } catch {
          // Retry this key on the next save; other drafts can still fit.
        }
      }
      trimStoredDrafts(storage);
    } catch {
      // Storage may be full or unavailable. Keep unsaved edits in memory.
    }
  }, 250);
}

export function getDraft(key: string): ChatDraft | null {
  const current = drafts.get(key);
  if (current) return cloneDraft(current);
  if (pending.has(key) || typeof window === "undefined") return null;

  let saved: ChatDraft | undefined;
  try {
    const storage = window.localStorage;
    migrateDrafts(storage);
    saved = JSON.parse(storage.getItem(STORAGE_PREFIX + key) ?? "null");
  } catch {
    // A failed migration leaves the original snapshot readable.
    saved = getPrefJson<Record<string, ChatDraft>>(APP_PREF_KEYS.chatDrafts)?.[key];
  }
  if (typeof saved?.value !== "string" || !Array.isArray(saved.images)) return null;
  const draft = storedFields(saved);
  if (isEmptyDraft(draft)) return null;
  drafts.set(key, draft);
  return cloneDraft(draft);
}

export function setDraft(key: string, draft: ChatDraft): void {
  if (isEmptyDraft(draft)) {
    drafts.delete(key);
    schedulePersist(key);
    return;
  }
  drafts.set(key, cloneDraft(draft));
  schedulePersist(key);
}

export function clearDraft(key: string): void {
  drafts.delete(key);
  schedulePersist(key);
}

export function mergeRestoredSubmissionText(submitted: string, current: string): string {
  if (!submitted.trim()) return current;
  if (!current.trim()) return submitted;
  return `${submitted}\n\n${current}`;
}

export function mergeRestoredSubmissionDraft(
  submittedText: string,
  submittedImages: ChatDraftImage[] | undefined,
  currentText: string,
  currentImages: ChatDraftImage[],
  submittedFiles: ChatDraftFile[] | undefined = undefined,
  currentFiles: ChatDraftFile[] | undefined = undefined,
): ChatDraft {
  const images = [...(submittedImages ?? []), ...currentImages]
    .filter(isBase64ImageWithinLimits)
    .slice(0, MAX_ATTACHED_IMAGES)
    .map(({ data, mimeType }) => ({ data, mimeType }));
  const files = [...(submittedFiles ?? []), ...(currentFiles ?? [])]
    .filter((file, index, all) => all.findIndex((other) => other.id === file.id) === index)
    .slice(0, CHAT_ATTACHMENT_MAX_FILES)
    .map((file) => ({ ...file }));

  return {
    value: mergeRestoredSubmissionText(submittedText, currentText),
    images,
    ...(files.length ? { files } : {}),
  };
}

export function restoreDraftSubmission(
  key: string,
  text: string,
  images?: ChatDraftImage[],
  files?: ChatDraftFile[],
): ChatDraft {
  const current = getDraft(key) ?? { value: "", images: [] };
  // A submission that carried attached files comes back as attachments, not as markup.
  const split = splitMessageForComposer(text);
  const restored = mergeRestoredSubmissionDraft(
    split.text,
    images && userImagesOnly(text, images),
    current.value,
    current.images,
    [...(files ?? []), ...split.files],
    current.files,
  );
  setDraft(key, restored);
  return restored;
}

export function rekeyDraft(
  previousKey: string,
  nextKey: string,
  currentDraft?: ChatDraft,
): ChatDraft | null {
  if (previousKey === nextKey) return currentDraft ? cloneDraft(currentDraft) : getDraft(nextKey);

  const storedPrevious = getDraft(previousKey);
  const previous = currentDraft && !isEmptyDraft(currentDraft)
    ? cloneDraft(currentDraft)
    : (storedPrevious ?? (currentDraft ? cloneDraft(currentDraft) : null));
  const next = getDraft(nextKey);
  clearDraft(previousKey);
  if (!previous) return next;

  const merged = next
    ? mergeRestoredSubmissionDraft(next.value, next.images, previous.value, previous.images, next.files, previous.files)
    : previous;
  setDraft(nextKey, merged);
  return cloneDraft(merged);
}
