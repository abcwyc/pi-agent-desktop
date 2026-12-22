import { isLoadFailure } from "@/lib/chunk-load-error";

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

/**
 * The window API is a chunk of its own. A failed load is tried once more: the
 * page starts asking while the packaged server is still busy, and without it the
 * title bar's buttons do nothing.
 */
async function currentWindow() {
  const load = () => import("@tauri-apps/api/window");
  const { getCurrentWindow } = await load().catch(async (error: unknown) => {
    if (!isLoadFailure(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 500));
    return load();
  });
  return getCurrentWindow();
}

export async function minimizeWindow(): Promise<void> {
  await (await currentWindow()).minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  await (await currentWindow()).toggleMaximize();
}

export async function startDraggingWindow(): Promise<void> {
  await (await currentWindow()).startDragging();
}

export async function closeWindow(): Promise<void> {
  await (await currentWindow()).close();
}

export async function isWindowMaximized(): Promise<boolean> {
  return (await currentWindow()).isMaximized();
}

export { selectDirectoryNative } from "@/lib/desktop-native";
