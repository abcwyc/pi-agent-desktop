export interface TerminalTab {
  id: string;
  cwd: string;
  restored?: boolean;
  closing?: "close" | "restart";
}

export const TERMINAL_TABS_KEY = "pi-web:terminal-tabs";

export function newTerminalTab(cwd: string): TerminalTab {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { id, cwd };
}

export type TerminalPosition = "right" | "bottom";

export interface SavedTerminalTabs {
  tabs: TerminalTab[];
  /** The terminal selected in the right panel. */
  activeId: string | null;
  /** Whether the right panel was open. */
  open: boolean;
  /** The terminal selected in the bottom dock. */
  dockActiveId: string | null;
  dockOpen: boolean;
}

/** Data saved before the bottom dock existed has no dock fields and loads with the dock closed. */
export function restoreTerminalTabs(raw: string | null): SavedTerminalTabs {
  try {
    const saved = JSON.parse(raw ?? "null");
    const tabs: TerminalTab[] = [];
    for (const tab of Array.isArray(saved?.tabs) ? saved.tabs : []) {
      if (tab && typeof tab.id === "string" && /^[a-f0-9]{32}$/.test(tab.id)
        && typeof tab.cwd === "string" && tab.cwd.trim()
        && !tabs.some((existing) => existing.id === tab.id || existing.cwd === tab.cwd)) {
        tabs.push({ id: tab.id, cwd: tab.cwd, restored: true });
      }
    }
    const known = (id: unknown) => tabs.find((tab) => tab.id === id)?.id ?? null;
    return {
      tabs,
      activeId: known(saved?.activeId),
      open: saved?.open === true,
      dockActiveId: known(saved?.dockActiveId),
      dockOpen: saved?.dockOpen === true,
    };
  } catch {
    return { tabs: [], activeId: null, open: false, dockActiveId: null, dockOpen: false };
  }
}
