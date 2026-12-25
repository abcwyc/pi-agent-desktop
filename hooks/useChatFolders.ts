"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatFolderChange, ChatFolderChangeError, ChatFolderGrant, ChatFolderStatus } from "@/lib/chat-folders";
import { useI18n } from "./useI18n";

export interface ChatFolderItem extends ChatFolderGrant {
  name: string;
  status: ChatFolderStatus;
}

interface ChatFoldersState {
  folders: ChatFolderItem[];
  /** This page is on the computer itself, where folders can be added. */
  canAdd: boolean;
}

export interface ChatFoldersControls extends ChatFoldersState {
  busy: boolean;
  error: string | null;
  /** Resolves to the folder's name, or to why it was not added (also in `error`). */
  add: (path: string) => Promise<{ name: string } | { error: string }>;
  remove: (path: string) => Promise<void>;
  clearError: () => void;
}

const REFUSALS: Record<ChatFolderChangeError, string> = {
  "not-found": "chat.chatFolderNotFound",
  refused: "chat.chatFolderRefused",
  "too-many": "chat.chatFolderTooMany",
};

/**
 * The folders a chat may read, from the server, which owns them. A chat that has not started
 * has no session: `sessionId` is null, and `ensureSession` makes one when a folder is added.
 */
export function useChatFolders(
  sessionId: string | null,
  enabled: boolean,
  ensureSession: () => Promise<string | null>,
): ChatFoldersControls | null {
  const { t } = useI18n();
  const key = sessionId ?? "new";
  const [loaded, setLoaded] = useState<(ChatFoldersState & { key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A slow read must not put back a list from before a change.
  const requestRef = useRef(0);

  useEffect(() => {
    setError(null);
    if (!enabled) return;
    const request = ++requestRef.current;
    fetch(`/api/sessions/${encodeURIComponent(key)}/chat-folders`, { cache: "no-store" })
      .then(async (res) => (res.ok ? await res.json() as ChatFoldersState : null))
      .then((state) => { if (state && request === requestRef.current) setLoaded({ ...state, key }); })
      .catch(() => undefined);
    return () => { requestRef.current += 1; };
  }, [enabled, key]);

  const change = useCallback(async (body: ChatFolderChange): Promise<ChatFoldersState | { error: string }> => {
    setBusy(true);
    setError(null);
    try {
      const id = sessionId ?? await ensureSession();
      if (!id) throw new Error(t("chat.chatFolderFailed"));
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/chat-folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({})) as ChatFoldersState & { error?: string };
      if (!res.ok) {
        const refusal = res.status === 422 ? REFUSALS[data.error as ChatFolderChangeError] : undefined;
        throw new Error(refusal ? t(refusal) : data.error ?? `HTTP ${res.status}`);
      }
      requestRef.current += 1;
      setLoaded({ folders: data.folders, canAdd: data.canAdd, key: id });
      return data;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      return { error: message };
    } finally {
      setBusy(false);
    }
  }, [ensureSession, sessionId, t]);

  const add = useCallback(async (path: string) => {
    const next = await change({ action: "add", path });
    // The server resolves links, so the path it keeps can differ; a new folder is last.
    if ("error" in next) return next;
    return { name: (next.folders.find((folder) => folder.path === path) ?? next.folders.at(-1))?.name ?? path };
  }, [change]);
  const remove = useCallback(async (path: string) => { await change({ action: "remove", path }); }, [change]);
  const clearError = useCallback(() => setError(null), []);

  if (!enabled || loaded?.key !== key) return null;
  return { folders: loaded.folders, canAdd: loaded.canAdd, busy, error, add, remove, clearError };
}
