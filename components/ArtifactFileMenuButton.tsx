"use client";

import type { ArtifactFileActions } from "@/hooks/useArtifactFileActions";
import { useI18n } from "@/hooks/useI18n";

/** The "…" button that opens an artifact's file menu, with the last failure beside it. */
export function ArtifactFileMenuButton({ actions, className }: { actions: ArtifactFileActions | null; className: string }) {
  const { t } = useI18n();
  if (!actions) return null;
  return (
    <>
      {actions.error && <span className="artifact-file-error" role="alert" title={actions.error}>{actions.error}</span>}
      <button
        type="button"
        className={className}
        aria-haspopup="menu"
        title={t("artifacts.moreActions")}
        aria-label={t("artifacts.moreActions")}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          actions.showMenuAt({ x: rect.left, y: rect.bottom + 4 });
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
    </>
  );
}
