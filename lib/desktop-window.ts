// Imported statically: as a chunk of its own it waited behind the packaged
// server's busy start, and until then the title bar's buttons did nothing (#373).
import { getCurrentWindow } from "@tauri-apps/api/window";

export type DesktopPlatform = "macos" | "windows" | "linux" | null;

/** Best-effort OS family for the desktop shell, used to pick window-chrome styling. */
export function getDesktopPlatform(): DesktopPlatform {
  if (typeof navigator === "undefined") return null;
  const platform = navigator.platform || "";
  if (/mac/i.test(platform)) return "macos";
  if (/win/i.test(platform)) return "windows";
  if (/linux/i.test(platform)) return "linux";
  return null;
}

export async function minimizeWindow(): Promise<void> {
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  await getCurrentWindow().toggleMaximize();
}

export async function startDraggingWindow(): Promise<void> {
  await getCurrentWindow().startDragging();
}

export async function closeWindow(): Promise<void> {
  await getCurrentWindow().close();
}

export async function isWindowMaximized(): Promise<boolean> {
  return getCurrentWindow().isMaximized();
}

export { selectDirectoryNative } from "@/lib/desktop-native";
