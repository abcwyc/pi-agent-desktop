import type { PointerEvent as ReactPointerEvent } from "react";

export function startProjectDrag(
  event: ReactPointerEvent<HTMLButtonElement>,
  list: HTMLElement,
  move: (root: string, anchor: string, position: "before" | "after") => void,
) {
  if (!event.isPrimary || event.button !== 0) return;
  const source = event.currentTarget;
  const { projectRoot, projectBand } = source.dataset;
  if (!projectRoot || !projectBand) return;
  const { pointerId, clientX, clientY } = event;
  const controller = new AbortController();
  const options = { signal: controller.signal, capture: true };
  let dragging = false;
  let cancelled = false;
  let target: HTMLElement | null = null;
  let frame = 0;
  let point: PointerEvent;

  function highlight(next: HTMLElement | null) {
    if (target === next) return;
    if (target) delete target.dataset.projectDrop;
    target = next;
    if (target) {
      target.dataset.projectDrop = source.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING
        ? "after" : "before";
    }
  }

  function locate() {
    const hit = document.elementFromPoint(point.clientX, point.clientY);
    const group = hit?.closest<HTMLElement>(".sidebar-project-tree-group");
    const header = group?.querySelector<HTMLElement>("[data-project-band]");
    highlight(header && header !== source && list.contains(header) &&
      header.dataset.projectBand === projectBand && source.dataset.projectBand === projectBand ? header : null);
  }

  function tick() {
    if (!source.isConnected) return finish();
    const rect = list.getBoundingClientRect();
    if (point.clientX >= rect.left && point.clientX <= rect.right) {
      const y = point.clientY;
      if (y < rect.top + 28) list.scrollTop -= 8;
      else if (y > rect.bottom - 28) list.scrollTop += 8;
    }
    locate();
    frame = requestAnimationFrame(tick);
  }

  function clear() {
    cancelAnimationFrame(frame);
    highlight(null);
    delete source.dataset.projectDragging;
  }

  function finish() {
    clear();
    controller.abort();
  }

  window.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointerId || cancelled) return;
    point = e;
    if (dragging || Math.hypot(e.clientX - clientX, e.clientY - clientY) < 5) return;
    dragging = true;
    source.setPointerCapture(pointerId);
    source.dataset.projectDragging = "true";
    tick();
  }, options);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      cancelled = true;
      clear();
    }
  }, options);
  window.addEventListener("pointercancel", (e) => {
    if (e.pointerId === pointerId) finish();
  }, options);
  window.addEventListener("blur", finish, { signal: controller.signal });
  window.addEventListener("pointerup", (e) => {
    if (e.pointerId !== pointerId) return;
    if (dragging) {
      // The captured release generates a click even after an invalid drop.
      const suppress = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      source.addEventListener("click", suppress, { capture: true, once: true });
      setTimeout(() => source.removeEventListener("click", suppress, true), 0);
      if (!cancelled && source.isConnected) {
        point = e;
        locate();
        const anchor = target?.dataset.projectRoot;
        if (anchor) move(projectRoot, anchor, target?.dataset.projectDrop === "after" ? "after" : "before");
      }
    }
    finish();
  }, options);
}
