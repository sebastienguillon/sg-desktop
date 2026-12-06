import type { Injector } from '@angular/core';
import { afterNextRender } from '@angular/core';

/** What can take the focus: an element, or a component that passes it on to one of its own. */
export interface Focusable {
  readonly focus: () => void;
}

/**
 * Whether the focus is lost: nothing has it, or the element that had it went away (removed,
 * hidden or disabled) and it fell back to the page. The control that took its place gets it.
 */
export function focusLost(document: Document): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active === document.documentElement;
}

/**
 * Gives the focus to `target` if it is lost or still inside `host`: never when the user put it
 * elsewhere in the meantime, such as while an answer was awaited.
 */
export function keepFocusIn(host: HTMLElement, target: Focusable): void {
  const document = host.ownerDocument;
  if (focusLost(document) || host.contains(document.activeElement)) {
    target.focus();
  }
}

/**
 * Focuses what `target` returns once the view shows the change just made: a control that change
 * shows, or the one that takes the place of a control it removes or disables.
 */
export function focusAfterRender(
  injector: Injector,
  target: () => Focusable | null | undefined,
): void {
  afterNextRender(
    () => {
      target()?.focus();
    },
    { injector },
  );
}
