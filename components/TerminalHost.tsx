"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface Props {
  /** The element of the right panel or the bottom dock that shows the terminal now. */
  slot: HTMLElement | null;
  hidden: boolean;
  children: ReactNode;
}

/**
 * Renders one terminal into a DOM node of its own and moves that node between
 * the right panel and the bottom dock. React never sees the move, so nothing
 * remounts: the xterm, its full scrollback, its event stream and an exited
 * shell's output all survive, and no request is sent that could start a shell.
 */
export function TerminalHost({ slot, hidden, children }: Props) {
  // Created in the browser only: terminals open from an effect or a click.
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.className = "terminal-host";
    return element;
  });

  useLayoutEffect(() => {
    host.hidden = hidden;
  }, [host, hidden]);

  useLayoutEffect(() => {
    if (!slot || host.parentNode === slot) return;
    // Detaching a node blurs what is focused inside it. Crossing the mobile
    // breakpoint moves the terminal too, and must not stop the user's typing.
    const focused = document.activeElement;
    slot.append(host);
    if (focused instanceof HTMLElement && host.contains(focused)) focused.focus({ preventScroll: true });
  }, [host, slot]);

  useLayoutEffect(() => () => host.remove(), [host]);

  return createPortal(children, host);
}
