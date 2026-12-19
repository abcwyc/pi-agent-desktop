"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_BACKGROUND, isChatBackground, type ChatBackground } from "@/lib/chat-background";
import { isTauriDesktop } from "@/lib/desktop-updater";
import { APP_PREF_KEYS, getPrefJson } from "@/lib/app-prefs";

const endpoint = "/api/appearance/chat-background";
const initial = { background: DEFAULT_BACKGROUND, error: false };
let state = initial;
let started = false;
let pending: ChatBackground | undefined;
let writing = false;
const listeners = new Set<() => void>();

function publish(background: ChatBackground, error = false) {
  state = { background, error };
  listeners.forEach(listener => listener());
}

async function restore() {
  const before = state;
  try {
    if (!isTauriDesktop()) {
      const saved = getPrefJson(APP_PREF_KEYS.chatBackground);
      if (isChatBackground(saved)) publish(saved);
      return;
    }
    const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    const saved = await response.json();
    if (!isChatBackground(saved)) throw new Error();
    if (before === state) publish(saved);
  } catch {
    if (before === state) publish(before.background, true);
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    void restore();
  }
  return () => { listeners.delete(listener); };
}

// Sliders preview immediately. Coalesce edits made while a write is in flight.
export async function setChatBackground(background: ChatBackground) {
  if (!isChatBackground(background)) return;
  publish(background);
  pending = background;
  if (writing) return;
  writing = true;
  while (pending) {
    const next: ChatBackground = pending;
    pending = undefined;
    try {
      const body = JSON.stringify(next);
      if (isTauriDesktop()) {
        const response = await fetch(endpoint, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error();
      } else {
        localStorage.setItem(APP_PREF_KEYS.chatBackground, body);
      }
    } catch {
      if (!pending) publish(next, true);
    }
  }
  writing = false;
}

export function useChatBackground() {
  return useSyncExternalStore(subscribe, () => state, () => initial);
}
