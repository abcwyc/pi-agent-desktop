/**
 * Keyboard for a `role="radiogroup"` made of buttons (Settings' segmented
 * choices), as native radios have it: the group is one Tab stop, and the arrow
 * keys, Home and End move to a choice and pick it.
 */

/** The Tab stop: the picked choice, or the first while nothing is picked yet. */
export function radioTabIndex(checked: boolean, index: number, anyChecked: boolean): 0 | -1 {
  return checked || (!anyChecked && index === 0) ? 0 : -1;
}

interface RadioKeyEvent {
  readonly key: string;
  readonly currentTarget: Pick<HTMLElement, "querySelectorAll">;
  readonly target: unknown;
  preventDefault(): void;
}

/** `onKeyDown` of the group. While its value is being saved (`aria-disabled`) the choice stays. */
export function handleRadioGroupKeyDown(event: RadioKeyEvent): void {
  const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]:not(:disabled)'));
  const current = radios.indexOf(event.target as HTMLButtonElement);
  if (current < 0) return;
  const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? (current + 1) % radios.length
    : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (current - 1 + radios.length) % radios.length
    : event.key === "Home" ? 0
    : event.key === "End" ? radios.length - 1
    : -1;
  if (next < 0) return;
  event.preventDefault();
  if (next === current || radios[next].getAttribute("aria-disabled") === "true") return;
  radios[next].focus();
  radios[next].click();
}
