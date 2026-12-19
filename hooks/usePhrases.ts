"use client";

import { useSyncExternalStore } from "react";
import { APP_PREF_KEYS } from "@/lib/app-prefs";
import { isTauriDesktop } from "@/lib/desktop-updater";
import { isPhraseList, type Phrase } from "@/lib/phrases";

type State = { items: Phrase[]; status: "initial" | "loading" | "ready" | "saving" | "loadError" | "saveError" };
const initial: State = { items: [], status: "initial" };
let state = initial;
const listeners = new Set<() => void>();

function publish(status: State["status"], items = state.items) {
  state = { items, status };
  listeners.forEach(listener => listener());
}

export async function loadPhrases() {
  if (state.status !== "initial" && state.status !== "loadError") return;
  publish("loading");
  try {
    let items: unknown;
    if (isTauriDesktop()) {
      const response = await fetch("/api/phrases", { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      items = await response.json();
    } else {
      items = JSON.parse(localStorage.getItem(APP_PREF_KEYS.phrases) ?? "[]");
    }
    if (!isPhraseList(items)) throw new Error();
    publish("ready", items);
  } catch {
    publish("loadError");
  }
}

export async function savePhrases(items: Phrase[]) {
  if (!isPhraseList(items) || (state.status !== "ready" && state.status !== "saveError")) return false;
  publish("saving");
  try {
    const body = JSON.stringify(items);
    if (isTauriDesktop()) {
      const response = await fetch("/api/phrases", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
    } else {
      localStorage.setItem(APP_PREF_KEYS.phrases, body);
    }
    publish("ready", items);
    return true;
  } catch {
    publish("saveError");
    return false;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void loadPhrases();
  return () => { listeners.delete(listener); };
}

export function usePhrases() {
  return useSyncExternalStore(subscribe, () => state, () => initial);
}
