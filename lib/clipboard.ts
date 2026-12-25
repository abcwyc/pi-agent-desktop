// Imported statically: loaded on the first click, this chunk waited behind the
// packaged server's busy start, and copy did nothing for up to half a minute (#373).
import { writeText } from "@tauri-apps/plugin-clipboard-manager";

import { isTauriDesktop } from "@/lib/desktop-updater";

async function copyWithExecCommand(text: string): Promise<void> {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  if (!ok) throw new Error("Copy failed");
}

/** Copy text to the system clipboard (Tauri plugin on desktop, Clipboard API on web). */
export async function copyText(text: string): Promise<void> {
  if (isTauriDesktop()) {
    try {
      await writeText(text);
      return;
    } catch {
      // fall through to browser APIs
    }
  }

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // fall through
    }
  }

  await copyWithExecCommand(text);
}
