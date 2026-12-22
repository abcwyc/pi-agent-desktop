"use client";

import { useCallback, useEffect, useState } from "react";
import { showMenu } from "@/hooks/useFileContextMenu";
import { useI18n } from "@/hooks/useI18n";
import type { ArtifactType, ArtifactVersion } from "@/lib/artifacts";
import type { NativeMenuEntry } from "@/lib/desktop-menu-model";
import { buildHtmlPreviewDocument, htmlPreviewDownloadSource } from "@/lib/html-preview";
import { loadPreviewRuntime } from "@/lib/preview-runtime";

interface Availability {
  supported: boolean;
  platform: string;
}

type ArtifactContent = Pick<ArtifactVersion, "type" | "lang" | "content">;

const UNAVAILABLE: Availability = { supported: false, platform: "" };
let availability: Promise<Availability> | null = null;

/** Asked once per page: a window can only be raised when this browser runs on the server's machine. */
function loadAvailability(): Promise<Availability> {
  availability ??= fetch("/api/open-in-explorer")
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json() as Promise<Availability>;
    })
    .catch(() => {
      availability = null;
      return UNAVAILABLE;
    });
  return availability;
}

export function opensInBrowser(type: ArtifactType): boolean {
  return type === "html" || type === "svg" || type === "react";
}

/** What the browser gets: SVG and React need a page around them; HTML is the file a download saves. */
async function browserPage(version: ArtifactContent, loadingLabel: string): Promise<ArtifactContent> {
  if (version.type === "react") {
    const runtime = await loadPreviewRuntime();
    return { type: "html", lang: "html", content: buildHtmlPreviewDocument("react", version.content, { runtime, loadingLabel }) };
  }
  if (version.type === "svg") return { type: "html", lang: "html", content: buildHtmlPreviewDocument("svg", version.content) };
  return savedFile(version);
}

function savedFile(version: ArtifactContent): ArtifactContent {
  return version.type === "html" || version.type === "svg"
    ? { ...version, content: htmlPreviewDownloadSource(version.type, version.content) }
    : version;
}

export interface ArtifactFileActions {
  error: string | null;
  showMenuAt: (at: { x: number; y: number }) => void;
}

/**
 * "Open in default browser" and "Show in Finder" for one artifact version. The
 * server saves the artifact as a file first (lib/artifact-files.ts). Null where
 * neither can work: another machine, no session, or still being written.
 */
export function useArtifactFileActions(
  sessionId: string | null | undefined,
  identifier: string,
  version: (ArtifactContent & { complete: boolean }) | undefined,
): ArtifactFileActions | null {
  const { t } = useI18n();
  const [{ supported, platform }, setAvailability] = useState<Availability>(UNAVAILABLE);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadAvailability().then((value) => { if (!cancelled) setAvailability(value); });
    return () => { cancelled = true; };
  }, []);

  const showMenuAt = useCallback((at: { x: number; y: number }) => {
    if (!version) return;
    const run = async (action: "browser" | "reveal") => {
      setError(null);
      try {
        const file = action === "browser" ? await browserPage(version, t("preview.loadingComponent")) : savedFile(version);
        const response = await fetch("/api/artifacts/open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, sessionId, identifier, type: file.type, lang: file.lang, content: file.content }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(data.error ?? `HTTP ${response.status}`);
        }
      } catch (cause) {
        setError(t("artifacts.openFailed", { error: cause instanceof Error ? cause.message : String(cause) }));
      }
    };
    const reveal = platform === "darwin" ? "fileMenu.revealInFinder"
      : platform === "win32" ? "fileMenu.revealInExplorer"
        : "fileMenu.revealInFileManager";
    const entries: NativeMenuEntry[] = [
      ...(opensInBrowser(version.type) ? [{ label: t("artifacts.openInBrowser"), onSelect: () => void run("browser") }] : []),
      { label: t(reveal), onSelect: () => void run("reveal") },
    ];
    void showMenu(entries, at);
  }, [identifier, platform, sessionId, t, version]);

  return supported && sessionId && version?.complete ? { error, showMenuAt } : null;
}
