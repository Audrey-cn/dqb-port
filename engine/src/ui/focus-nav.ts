/**
 * Gamepad focus navigation for DOM modals (v1.5).
 *
 * D-Pad up/down/left/right move focus among the visible controls of the
 * topmost modal (HUD craft/quest panels, travel dialog, equipment menu, uilab
 * screens, dialogue choices). A activates the focused control, so the same
 * panels work without a mouse and without per-panel key code.
 */
const MODAL_SELECTOR =
  '.craft-panel, .quest-panel, .journey, .equipment-menu, #uilab-screens, .dialogue-box, .title-menu, .hud-menu-drawer, .dq-menu-drawer';

const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

export type FocusDirection = 'up' | 'down' | 'left' | 'right';

function topModal(): HTMLElement | null {
  const modals = Array.from(document.querySelectorAll<HTMLElement>(MODAL_SELECTOR))
    .filter((element) => element.offsetParent !== null || element.matches(':is(dialog[open])'));
  return modals.length > 0 ? modals[modals.length - 1] : null;
}

function focusesOf(modal: HTMLElement): HTMLElement[] {
  return Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => {
    if (element.hasAttribute('disabled')) return false;
    if (element.hidden) return false;
    return element.offsetParent !== null || element === document.activeElement;
  });
}

/** Moves focus one step; returns false when no modal/control is available. */
export function focusStep(direction: FocusDirection): boolean {
  const modal = topModal();
  if (modal === null) return false;
  const items = focusesOf(modal);
  if (items.length === 0) return false;
  const active = document.activeElement instanceof HTMLElement && modal.contains(document.activeElement)
    ? document.activeElement
    : null;
  const current = active === null ? -1 : items.indexOf(active);
  const step = direction === 'up' || direction === 'left' ? -1 : 1;
  const next = current < 0 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length;
  const target = items[next];
  target.focus();
  if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
  return true;
}

/** Clicks the focused control inside a modal (A button). */
export function activateFocused(): boolean {
  const modal = topModal();
  if (modal === null) return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !modal.contains(active)) return false;
  if (typeof active.click === 'function') {
    active.click();
    return true;
  }
  return false;
}

/** First focusable control in the topmost modal, focused on open. */
export function focusFirst(): boolean {
  const modal = topModal();
  if (modal === null) return false;
  const first = focusesOf(modal)[0];
  if (!first) return false;
  first.focus();
  return true;
}
