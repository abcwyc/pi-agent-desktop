"use client";

import { useCallback, useEffect, useRef, type CSSProperties, type Ref, type RefObject } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { APP_PREF_KEYS } from "@/lib/app-prefs";
import {
  getDefaultTerminalDockHeight,
  getTerminalDockMaxHeight,
  TERMINAL_DOCK_FALLBACK_HEIGHT,
  TERMINAL_DOCK_MAX_HEIGHT,
  TERMINAL_DOCK_MIN_HEIGHT,
} from "@/lib/panel-layout";
import { TabBar, type Tab } from "./TabBar";
import { TerminalMenu } from "./TerminalMenu";

interface Props {
  visible: boolean;
  /** The center column: the dock takes its height from it and leaves the chat the rest. */
  columnRef: RefObject<HTMLDivElement | null>;
  /** Receives the element the terminals are placed in (TerminalHost). */
  slotRef: Ref<HTMLDivElement>;
  tabs: Tab[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTerminal?: () => void;
  onReorderTab: (source: string, target: string, after: boolean) => void;
  onCollapse: () => void;
  /** The active terminal's restart; absent while it is closing. */
  onRestart?: () => void;
  onMoveRight: () => void;
}

/**
 * The terminals below the chat, in one row: their tabs (the path is each tab's
 * tooltip), "+", the "…" menu (restart, position) and the collapse arrow. It stays rendered while collapsed or unused, so
 * its slot always exists; `hidden` (display: none) keeps it out of the Tab order.
 */
export function TerminalDock({
  visible, columnRef, slotRef, tabs, activeTabId, onSelectTab, onCloseTab, onNewTerminal, onReorderTab, onCollapse,
  onRestart, onMoveRight,
}: Props) {
  const { t } = useI18n();
  const heightRef = useRef(TERMINAL_DOCK_FALLBACK_HEIGHT);
  const getColumnHeight = useCallback(
    () => columnRef.current?.clientHeight || (typeof window === "undefined" ? 0 : window.innerHeight),
    [columnRef],
  );
  const getDefaultHeight = useCallback(() => getDefaultTerminalDockHeight(getColumnHeight()), [getColumnHeight]);
  const getMaxHeight = useCallback(() => getTerminalDockMaxHeight(getColumnHeight()), [getColumnHeight]);
  const { isResizing, panelRef, reclampWidth, separatorProps, width: height } = useResizablePanel({
    ariaLabel: t("terminal.resizeDock"),
    axis: "vertical",
    cssVariable: "--terminal-dock-height",
    defaultWidth: TERMINAL_DOCK_FALLBACK_HEIGHT,
    getDefaultWidth: getDefaultHeight,
    getMaxWidth: getMaxHeight,
    growthDirection: "up",
    maxWidth: TERMINAL_DOCK_MAX_HEIGHT,
    minWidth: TERMINAL_DOCK_MIN_HEIGHT,
    persistClamp: false,
    storageKey: APP_PREF_KEYS.terminalDockHeight,
    widthRef: heightRef,
  });
  useEffect(() => {
    if (visible) reclampWidth();
  }, [reclampWidth, visible]);

  return (
    <>
      {visible && (
        <div
          {...separatorProps}
          aria-controls="terminal-dock"
          className={`panel-resize-handle terminal-dock-resize-handle${isResizing ? " is-resizing" : ""}`}
          data-resize-handle="terminal-dock"
          title={`${t("terminal.resizeDock")}: ${t("layout.resizeHeightHint")}`}
        />
      )}
      <div
        ref={panelRef}
        id="terminal-dock"
        className="terminal-dock"
        role="region"
        aria-label={t("terminal.dock")}
        hidden={!visible}
        style={{ "--terminal-dock-height": `${height}px` } as CSSProperties}
      >
        <div className="terminal-dock-bar">
          <div className="file-tab-bar-slot">
            <TabBar
              label={t("terminal.dockTabs")}
              tabs={tabs}
              activeTabId={activeTabId}
              onSelectTab={onSelectTab}
              onCloseTab={onCloseTab}
              onNewTerminal={onNewTerminal}
              onReorderTab={onReorderTab}
            />
          </div>
          <TerminalMenu
            position="bottom"
            onPositionChange={onMoveRight}
            onRestart={() => onRestart?.()}
            restartDisabled={!onRestart}
            triggerClassName="file-workbench-icon-button"
          />
          <button
            type="button"
            className="file-workbench-icon-button"
            onClick={onCollapse}
            aria-controls="terminal-dock"
            aria-expanded={visible}
            title={t("terminal.hideDock")}
            aria-label={t("terminal.hideDock")}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
        <div ref={slotRef} className="terminal-slot" />
      </div>
    </>
  );
}
