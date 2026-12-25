"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DirectoryPicker } from "./DirectoryPicker";
import { AnimatedDropdown, PathLabel, displayCwd } from "./path-ui";
import { isTauriDesktop } from "@/lib/desktop-updater";
import { selectDirectoryNative } from "@/lib/desktop-window";
import { isImeComposing } from "@/lib/ime";
import { useI18n } from "@/hooks/useI18n";
import { useMissingProjects } from "@/hooks/useMissingProjects";

interface ProjectPickerProps {
  recentProjects: string[];
  selectedCwd: string | null;
  selectedProject: string | null;
  homeDir: string;
  onSelectCwd: (cwd: string) => void;
  /**
   * "block" fills its container (sidebar empty state); "inline" is a compact
   * toolbar trigger; "panel" renders the list statically for modal hosts whose
   * overflow: hidden would clip an absolutely positioned popover.
   */
  variant?: "block" | "inline" | "panel";
  onRequestClose?: () => void;
  disabled?: boolean;
}

/**
 * Project/folder picker: a trigger button showing the current folder plus a
 * dropdown to switch to a recent project, browse for a custom path, or use
 * the default directory. Self-contained so it can render both as the sidebar's
 * initial "pick a project" entry point and inline in the chat composer once a
 * project is active.
 */
/** Max entries listed before the filter box becomes the way to reach the rest. */
const MAX_VISIBLE_PROJECTS = 7;

/**
 * The unfiltered list stays capped so the dropdown reads as a short shortcut
 * list, but the cap alone would make every project past it unreachable, so
 * anything over the cap also gets a filter box. Filtering therefore has to
 * search the *whole* list and return every match (the list scrolls).
 */
export function selectVisibleProjects(
  recentProjects: string[],
  selectedProject: string | null,
  filter: string,
): string[] {
  const needle = filter.trim().toLowerCase();
  if (needle) {
    return recentProjects.filter((p) => p.toLowerCase().includes(needle));
  }
  const capped = recentProjects.slice(0, MAX_VISIBLE_PROJECTS);
  // Keep the selected project visible even when it falls outside the cap so
  // the checkmark row never disappears.
  if (selectedProject && recentProjects.includes(selectedProject) && !capped.includes(selectedProject)) {
    return [...capped.slice(0, MAX_VISIBLE_PROJECTS - 1), selectedProject];
  }
  return capped;
}

export function shouldShowProjectFilter(recentProjects: string[]): boolean {
  return recentProjects.length > MAX_VISIBLE_PROJECTS;
}

/** Open the desktop folder dialog and return the server-validated project path. */
export async function selectProjectDirectoryNative(selectedCwd: string | null, homeDir: string): Promise<string | null> {
  const path = await selectDirectoryNative(selectedCwd ?? (homeDir || undefined));
  if (path === null) return null;

  const res = await fetch("/api/cwd/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cwd: path }),
  });
  const data = await res.json().catch(() => ({})) as { cwd?: string; error?: string };
  if (!res.ok || data.error) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data.cwd ?? path;
}

export function ProjectPicker({ recentProjects, selectedCwd, selectedProject, homeDir, onSelectCwd, variant = "block", onRequestClose, disabled }: ProjectPickerProps) {
  const { t } = useI18n();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [dropdownRect, setDropdownRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const [projectFilter, setProjectFilter] = useState("");
  const [customPathOpen, setCustomPathOpen] = useState(false);
  const [customPathError, setCustomPathError] = useState<string | null>(null);
  const [customPathValidating, setCustomPathValidating] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const closeDropdown = useCallback(() => {
    setDropdownOpen(false);
    setProjectFilter("");
    setCustomPathOpen(false);
    setCustomPathError(null);
  }, []);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        closeDropdown();
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [dropdownOpen, closeDropdown]);

  const commitCustomPath = useCallback(async (candidate: string): Promise<boolean> => {
    const path = candidate.trim();
    if (!path || customPathValidating) return false;

    setCustomPathValidating(true);
    setCustomPathError(null);
    try {
      const res = await fetch("/api/cwd/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: path }),
      });
      const data = await res.json().catch(() => ({})) as { cwd?: string; error?: string };
      if (!res.ok || data.error) {
        setCustomPathError(data.error ?? `HTTP ${res.status}`);
        return false;
      }
      onSelectCwd(data.cwd ?? path);
      closeDropdown();
      return true;
    } catch (e) {
      setCustomPathError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setCustomPathValidating(false);
    }
  }, [customPathValidating, onSelectCwd, closeDropdown]);

  const handleCustomPathClick = useCallback(async () => {
    if (!isTauriDesktop()) {
      // Web: open the browsable directory picker modal
      setCustomPathError(null);
      setCustomPathOpen(true);
      setDropdownOpen(false);
      return;
    }

    // Desktop: native directory dialog only — do not fall back to the web
    // path browser (users should retry the native picker or see the error).
    try {
      setCustomPathError(null);
      const path = await selectProjectDirectoryNative(selectedCwd, homeDir);
      if (path === null) return;
      onSelectCwd(path);
      closeDropdown();
    } catch (e) {
      setCustomPathError(e instanceof Error ? e.message : String(e));
      setDropdownOpen(true);
    }
  }, [selectedCwd, homeDir, onSelectCwd, closeDropdown]);

  const handleDefaultCwd = useCallback(async () => {
    try {
      const res = await fetch("/api/default-cwd", { method: "POST" });
      const data = await res.json().catch(() => ({})) as { cwd?: string; error?: string };
      // Select it like any other directory, so validation and the file
      // allow-list go through /api/cwd/validate. It is not a path the user
      // typed, so nothing is remembered as a recent pick.
      if (data.cwd && await commitCustomPath(data.cwd)) return;
      setCustomPathError(data.error ?? `HTTP ${res.status}`);
      if (!isTauriDesktop()) {
        setCustomPathOpen(true);
      }
      setDropdownOpen(true);
    } catch (e) {
      setCustomPathError(e instanceof Error ? e.message : String(e));
      if (!isTauriDesktop()) {
        setCustomPathOpen(true);
      }
      setDropdownOpen(true);
    }
  }, [commitCustomPath]);

  const trimmedFilter = projectFilter.trim();
  const showProjectFilter = shouldShowProjectFilter(recentProjects);
  const visibleProjects = selectVisibleProjects(recentProjects, selectedProject, projectFilter);
  const isPanel = variant === "panel";
  const missingProjects = useMissingProjects(visibleProjects, isPanel || dropdownOpen);

  const pickerBody = (
    <>
      {showProjectFilter && (
        <div style={{ padding: "6px 8px", borderBottom: "var(--hairline) solid var(--border)" }}>
          <input
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !isImeComposing(e)) {
                // React's root is `document` itself, where the modal's own Escape listens
                // too: only preventDefault() keeps one key from doing both.
                e.preventDefault();
                e.stopPropagation();
                if (projectFilter) setProjectFilter("");
                else if (isPanel) onRequestClose?.();
                else closeDropdown();
              }
            }}
            placeholder={t("sidebar.filterProjects")}
            aria-label={t("sidebar.filterProjects")}
            autoFocus
            style={{
              width: "100%",
              fontSize: "var(--fs-micro)",
              fontFamily: "var(--font-mono)",
              padding: "5px 8px",
              background: "var(--bg-panel)",
              border: "var(--hairline) solid var(--border)",
              borderRadius: "var(--radius-sm)",
              color: "var(--text)",
              outline: "none",
            }}
          />
        </div>
      )}
      <div style={isPanel
        ? { flex: 1, minHeight: 0, overflowY: "auto" }
        : { maxHeight: "min(50vh, 380px)", overflowY: "auto" }}
      >
        {visibleProjects.map((project, index) => (
          <button
            key={project}
            type="button"
            className="project-picker-option"
            aria-current={project === selectedProject ? "true" : undefined}
            disabled={missingProjects.has(project)}
            onClick={() => {
              onSelectCwd(project);
              closeDropdown();
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 7,
              width: "100%",
              padding: "8px 10px",
              background: "none",
              border: "none",
              borderBottom: index < visibleProjects.length - 1 ? "1px solid var(--border)" : "none",
              color: missingProjects.has(project) ? "var(--text-dim)" : project === selectedProject ? "var(--text)" : "var(--text-muted)",
              cursor: missingProjects.has(project) ? "not-allowed" : "pointer",
              textAlign: "left",
              fontSize: "var(--fs-micro)",
              fontFamily: "var(--font-mono)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={project}
          >
            <PathLabel text={displayCwd(project, homeDir)} style={{ flex: 1 }} />
            {missingProjects.has(project) && <span className="project-missing-note">{t("project.folderMissing")}</span>}
          </button>
        ))}
        {visibleProjects.length === 0 && trimmedFilter && (
          <div style={{ padding: "8px 10px", fontSize: "var(--fs-micro)", color: "var(--text-dim)" }}>{t("sidebar.noMatchingProjects")}</div>
        )}
      </div>

      {/* Default cwd shortcut */}
      {!customPathOpen && (
        <button
          type="button"
          className="project-picker-option"
          onClick={(e) => { e.stopPropagation(); void handleDefaultCwd(); }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            width: "100%",
            padding: "8px 10px",
            background: "none",
            border: "none",
            borderTop: visibleProjects.length > 0 || trimmedFilter ? "1px solid var(--border)" : "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            textAlign: "left",
            fontSize: "var(--fs-micro)",
          }}
        >
          <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
            <path d="M1 3A1 1 0 0 1 2 2H4L5 3.5H8.5a.5.5 0 0 1 .5.5v4a.5.5 0 0 1-.5.5h-7A.5.5 0 0 1 1 8V3Z" />
          </svg>
          <span>{t("sidebar.useDefaultDirectory")}</span>
        </button>
      )}

      {/* Open a folder: native dialog on desktop, browsable picker on web */}
      <button
        type="button"
        className="project-picker-option"
        onClick={(e) => {
          e.stopPropagation();
          void handleCustomPathClick();
        }}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          width: "100%",
          padding: "8px 10px",
          background: "none",
          border: "none",
          borderTop: "var(--hairline) solid var(--border)",
          color: "var(--text-muted)",
          cursor: "pointer",
          textAlign: "left",
          fontSize: "var(--fs-micro)",
        }}
      >
        <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" style={{ flexShrink: 0 }}>
          <line x1="5" y1="1" x2="5" y2="9" />
          <line x1="1" y1="5" x2="9" y2="5" />
        </svg>
        <span>{t("sidebar.openFolder")}</span>
      </button>
      {customPathError && isTauriDesktop() && (
        <div
          role="alert"
          style={{
            padding: "6px 10px 8px",
            borderTop: "var(--hairline) solid var(--border)",
            color: "var(--danger)",
            fontSize: "var(--fs-micro)",
            lineHeight: 1.35,
            overflowWrap: "anywhere",
          }}
        >
          {customPathError}
        </div>
      )}
    </>
  );

  const directoryPicker = customPathOpen && !isTauriDesktop() ? (
    <DirectoryPicker
      busy={customPathValidating}
      error={customPathError}
      onCancel={() => {
        setCustomPathOpen(false);
        setCustomPathError(null);
      }}
      onSelect={(path) => void commitCustomPath(path)}
    />
  ) : null;

  if (isPanel) {
    return (
      <div className="native-popover app-menu project-picker-panel">
        {pickerBody}
        {directoryPicker}
      </div>
    );
  }

  const isInline = variant === "inline";

  const panelStyle = isInline && dropdownRect
    ? {
        position: "fixed" as const,
        bottom: window.innerHeight - dropdownRect.top + 6,
        left: dropdownRect.left,
        width: "max-content",
        minWidth: Math.max(dropdownRect.width, 260),
        maxWidth: 360,
        zIndex: "var(--z-popover)",
        background: "var(--bg)",
        border: "var(--hairline) solid var(--border)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-popover)",
        overflow: "hidden",
      }
    : {
        position: "absolute" as const,
        top: "calc(100% + 4px)",
        left: 0,
        right: 0,
        zIndex: 100,
        background: "var(--bg)",
        border: "var(--hairline) solid var(--border)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-popover)",
        overflow: "hidden",
      };

  return (
    <div ref={dropdownRef} style={{ position: "relative", width: isInline ? undefined : "100%" }}>
      <button
        type="button"
        className={isInline ? "native-toolbar-button" : "sidebar-header-row"}
        disabled={disabled}
        onClick={(e) => {
          if (isInline) {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setDropdownRect({ top: rect.top, left: rect.left, width: rect.width });
          }
          setDropdownOpen((v) => !v);
        }}
        title={selectedProject ?? selectedCwd ?? ""}
        style={isInline ? {
          display: "flex", alignItems: "center", gap: 6,
          padding: "8px 12px",
          height: 32,
          maxWidth: 220,
          overflow: "hidden",
          background: dropdownOpen ? "var(--bg-hover)" : "none",
          border: "none",
          borderRadius: "var(--radius-md)",
          color: "var(--text-muted)",
          cursor: disabled ? "not-allowed" : "pointer",
          fontSize: "var(--fs-caption)",
          opacity: disabled ? 0.5 : 1,
          transition: "background var(--dur-fast) var(--ease-native), color var(--dur-fast) var(--ease-native)",
        } : {
          background: dropdownOpen ? "var(--bg-hover)" : undefined,
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, color: isInline ? undefined : "var(--text-muted)" }}>
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
        </svg>
        {isInline ? (
          selectedCwd ? (
            <PathLabel
              text={displayCwd(selectedProject ?? selectedCwd, homeDir)}
              style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: "var(--fs-caption)" }}
            />
          ) : (
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-mono)", fontSize: "var(--fs-micro)", color: "var(--text-dim)" }}>
              {t("sidebar.selectProject")}
            </span>
          )
        ) : (
          <>
            <span
              style={{
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontSize: "var(--fs-body)",
                fontWeight: "var(--fw-medium)",
                color: selectedCwd ? "var(--text)" : "var(--accent)",
              }}
            >
              {selectedCwd
                ? ((selectedProject ?? selectedCwd).split("/").filter(Boolean).pop() ?? displayCwd(selectedProject ?? selectedCwd, homeDir))
                : t("sidebar.selectProject")}
            </span>
            <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="var(--text-dim)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <polyline points="2 3.5 5 6.5 8 3.5" />
            </svg>
          </>
        )}
      </button>

      <AnimatedDropdown className="native-popover app-menu" open={dropdownOpen} style={panelStyle}>
        {pickerBody}
      </AnimatedDropdown>

      {directoryPicker}
    </div>
  );
}
