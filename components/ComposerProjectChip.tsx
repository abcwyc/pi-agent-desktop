"use client";

// Fork-owned: the project chip at the composer's left edge, which keeps the session's
// project visible and switches a new-session composer between active projects.
// ChatInput (upstream-owned) keeps the open state and ref (its outside-click
// handler closes every composer menu) and mounts this.

import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type RefObject, type SetStateAction } from "react";
import { canUseNativeMenu, menuPointBelow, showNativeMenu } from "@/lib/desktop-menu";
import { getProjectDisplayName } from "@/lib/project-display";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useMissingProjects } from "@/hooks/useMissingProjects";
import { SelectorRow } from "./SelectorRow";

export interface PopoverAnchorRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
}

const POPOVER_GAP = 6;
const POPOVER_MARGIN = 8;
const POPOVER_MAX_HEIGHT = 420;
const POPOVER_MIN_UPWARD_SPACE = 220;

/**
 * Computes fixed popover geometry clamped to the visible viewport, matching
 * ModelSelector's placement and maxHeight rules so the list stays inside the
 * viewport even when a terminal dock or short window compresses the composer.
 */
export function computeProjectMenuLayout(
  anchorRect: PopoverAnchorRect,
  viewport: { width: number; height: number },
  isMobile: boolean,
): { openAbove: boolean; maxHeight: number; style: CSSProperties } {
  const spaceAbove = Math.max(0, anchorRect.top - POPOVER_MARGIN - POPOVER_GAP);
  const spaceBelow = Math.max(0, viewport.height - anchorRect.bottom - POPOVER_MARGIN - POPOVER_GAP);
  const openAbove = spaceAbove >= spaceBelow || spaceAbove >= POPOVER_MIN_UPWARD_SPACE;
  const available = openAbove ? spaceAbove : spaceBelow;
  const maxHeight = Math.min(available, Math.max(120, Math.min(viewport.height * 0.6, POPOVER_MAX_HEIGHT)));
  const verticalPosition: CSSProperties = openAbove
    ? { bottom: viewport.height - anchorRect.top + POPOVER_GAP }
    : { top: anchorRect.bottom + POPOVER_GAP };
  // `min-width` beats `max-width` in CSS, so a chip near the right edge moves the menu
  // left until its minimum fits, and neither width passes the viewport.
  const wantedWidth = Math.max(anchorRect.width, 220);
  const left = Math.max(POPOVER_MARGIN, Math.min(anchorRect.left, viewport.width - POPOVER_MARGIN - wantedWidth));
  const maxWidth = Math.min(Math.max(360, wantedWidth), viewport.width - left - POPOVER_MARGIN);
  const horizontalPosition: CSSProperties = isMobile
    ? { left: POPOVER_MARGIN, right: POPOVER_MARGIN, maxWidth: `calc(100vw - ${POPOVER_MARGIN * 2}px)` }
    : {
        left,
        width: "max-content",
        minWidth: Math.min(wantedWidth, maxWidth),
        maxWidth,
      };

  return {
    openAbove,
    maxHeight,
    style: {
      position: "fixed",
      ...verticalPosition,
      ...horizontalPosition,
      zIndex: 500,
      display: "flex",
      flexDirection: "column",
      maxHeight,
      overflow: "hidden",
      border: "var(--hairline) solid var(--border)",
      borderRadius: "var(--radius-md)",
      background: "var(--bg)",
      boxShadow: "var(--shadow-popover)",
    },
  };
}

export function getProjectLabel(
  projectPath: string | null | undefined,
  allProjectPaths: readonly string[] = [],
): string | null {
  if (!projectPath) return null;
  return getProjectDisplayName(projectPath, allProjectPaths);
}

interface ComposerProjectChipProps {
  menuRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  onOpenChange: Dispatch<SetStateAction<boolean>>;
  label: string;
  projectPath?: string | null;
  maxWidth: number;
  /** Active project roots a new-session composer can switch between. */
  projectOptions: string[];
  onProjectChange?: (projectRoot: string) => void;
  /** Opens the project chooser when there is no list to switch within. */
  onSelectProject?: () => void;
}

export function ComposerProjectChip({
  menuRef, open, onOpenChange, label, projectPath, maxWidth, projectOptions, onProjectChange, onSelectProject,
}: ComposerProjectChipProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [anchorRect, setAnchorRect] = useState<PopoverAnchorRect | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const syncGeometry = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) {
        setAnchorRect({ top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left, width: rect.width });
      }
      setViewport({
        width: window.visualViewport?.width ?? window.innerWidth,
        height: window.visualViewport?.height ?? window.innerHeight,
      });
    };
    syncGeometry();
    window.addEventListener("resize", syncGeometry);
    window.visualViewport?.addEventListener("resize", syncGeometry);
    return () => {
      window.removeEventListener("resize", syncGeometry);
      window.visualViewport?.removeEventListener("resize", syncGeometry);
    };
  }, [open]);

  const missingProjects = useMissingProjects(projectOptions, open);
  const canSwitch = projectOptions.length > 0 && Boolean(onProjectChange);
  const currentProject = t("chat.currentProject", { path: projectPath ?? label });
  const popoverLayout = open && anchorRect && viewport
    ? computeProjectMenuLayout(anchorRect, viewport, isMobile)
    : null;

  return (
    <div ref={menuRef} style={{ position: "relative", flexShrink: 0 }}>
      <button
        ref={triggerRef}
        type="button"
        className="chat-project-context"
        style={{ maxWidth }}
        // An open session keeps its project: there the chip only names it.
        title={canSwitch || onSelectProject ? `${t("chat.switchProject")} · ${currentProject}` : currentProject}
        aria-label={currentProject}
        aria-haspopup={canSwitch ? "listbox" : undefined}
        aria-expanded={canSwitch ? open : undefined}
        onClick={(event) => {
          if (projectOptions.length > 0 && onProjectChange) {
            // Desktop shell: the project list as a native popup.
            if (canUseNativeMenu()) {
              void showNativeMenu(
                projectOptions.map((projectRoot) => ({
                  label: getProjectLabel(projectRoot, projectOptions) ?? projectRoot,
                  checked: projectRoot === projectPath,
                  onSelect: () => {
                    if (projectRoot !== projectPath) onProjectChange(projectRoot);
                  },
                })),
                menuPointBelow(event.currentTarget),
              ).then((shown) => { if (!shown) onOpenChange(true); });
              return;
            }
            const rect = event.currentTarget.getBoundingClientRect();
            setAnchorRect({ top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left, width: rect.width });
            setViewport({
              width: window.visualViewport?.width ?? window.innerWidth,
              height: window.visualViewport?.height ?? window.innerHeight,
            });
            onOpenChange((isOpen) => !isOpen);
          } else onSelectProject?.();
        }}
        disabled={!onSelectProject && !canSwitch}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
        </svg>
        <span>{label}</span>
      </button>
      {popoverLayout && projectOptions.length > 0 && onProjectChange && (
        <div
          className="native-popover app-menu"
          role="listbox"
          aria-label={t("chat.switchProject")}
          style={popoverLayout.style}
        >
          <div className="app-menu-list">
            {projectOptions.map((projectRoot) => {
              const optionLabel = getProjectLabel(projectRoot, projectOptions) ?? projectRoot;
              const isCurrent = projectRoot === projectPath;
              return (
                <SelectorRow
                  key={projectRoot}
                  active={isCurrent}
                  disabled={missingProjects.has(projectRoot)}
                  onSelect={() => {
                    onOpenChange(false);
                    if (!isCurrent) onProjectChange(projectRoot);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                  </svg>
                  <span title={projectRoot} style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{optionLabel}</span>
                  {missingProjects.has(projectRoot) && <span className="project-missing-note">{t("project.folderMissing")}</span>}
                </SelectorRow>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
