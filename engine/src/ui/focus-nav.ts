/** Activation order, not DOM sibling order, owns console focus. */
const MODAL_SELECTOR =
  '.craft-panel, .quest-panel, .journey, .equipment-menu, #uilab-screens, .dialogue-box, .title-menu, .hud-menu-drawer, .dq-menu-drawer';
const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]';
export type FocusDirection = 'up' | 'down' | 'left' | 'right';
type ModalEntry = { element: HTMLElement; restore: HTMLElement | null };
const stack: ModalEntry[] = [];
const managedInert = new Set<HTMLElement>();

function trapTab(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  const top = topModal();
  if (!top) return;
  const items = focusesOf(top);
  const active = document.activeElement;
  const index = active instanceof HTMLElement ? items.indexOf(active) : -1;
  if (!items.length || index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
    event.preventDefault();
    const target = event.shiftKey ? items.at(-1) : items[0];
    target?.focus();
  }
}

function visible(element: HTMLElement): boolean {
  return element.isConnected && element.closest('[hidden]') === null &&
    element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
}
function eligible(element: HTMLElement): boolean {
  return visible(element) && !element.closest('[inert]') &&
    !element.matches(':disabled,[aria-disabled="true"]') && element.tabIndex >= 0;
}
function focusesOf(modal: HTMLElement): HTMLElement[] {
  return Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(eligible);
}

function syncStack(): HTMLElement | null {
  for (const el of managedInert) el.inert = false;
  managedInert.clear();
  for (let i = stack.length - 1; i >= 0; --i) {
    if (!stack[i].element.isConnected) stack.splice(i, 1);
  }
  // A native top-layer dialog supersedes non-native siblings, regardless of z-index.
  const native = [...stack].reverse().find(e => e.element.matches(':modal') && !e.element.closest('[inert]'));
  const last = [...stack].reverse().find(e => !e.element.closest('[inert]'));
  const top = native && (!last || !native.element.contains(last.element)) ? native.element : last?.element ?? null;
  if (top) {
    for (const entry of stack) {
      const el = entry.element;
      if (el !== top && !el.contains(top) && !el.inert) {
        el.inert = true;
        managedInert.add(el);
      }
    }
  }
  return top;
}

export function setModalFocus(element: HTMLElement, open: boolean, prior: Element | null = document.activeElement): void {
  const index = stack.findIndex(e => e.element === element);
  if (open) {
    if (index !== -1) return;
    if (stack.length === 0) document.addEventListener('keydown', trapTab, true);
    stack.push({element, restore: prior instanceof HTMLElement ? prior : null});
    if (syncStack() === element && !element.contains(document.activeElement)) focusesOf(element)[0]?.focus();
    return;
  }
  if (index === -1) return;
  const [closed] = stack.splice(index, 1);
  if (stack.length === 0) document.removeEventListener('keydown', trapTab, true);
  const owned = index === stack.length || element.contains(document.activeElement);
  // If a lower layer closes before its child, preserve the return chain.
  for (const entry of stack) {
    if (entry.restore && element.contains(entry.restore)) entry.restore = closed.restore;
  }
  const active = syncStack();
  if (!owned) return;
  const restore = closed.restore;
  if (restore && visible(restore) && !restore.closest('[inert]') &&
      (!active || active.contains(restore))) restore.focus();
  else if (active && !active.contains(document.activeElement)) focusesOf(active)[0]?.focus();
}

export function showFocusDialog(element: HTMLDialogElement): void {
  const prior = document.activeElement;
  element.showModal();
  setModalFocus(element, true, prior);
}
export function closeFocusDialog(element?: HTMLDialogElement | null): void {
  if (element) { element.close(); setModalFocus(element, false); }
}

function topModal(): HTMLElement | null {
  const native = document.querySelector<HTMLElement>('dialog:modal');
  const top = [...stack].reverse().find(e => visible(e.element) && !e.element.closest('[inert]'))?.element;
  if (top) return native && !native.contains(top) && !top.matches(':modal') ? native : top;
  if (native && !native.closest('[inert]')) return native;
  // Non-modal title navigation, before any explicit modal has opened.
  const el = document.activeElement?.closest<HTMLElement>(MODAL_SELECTOR);
  return el && visible(el) && !el.closest('[inert]') ? el : null;
}

export function focusStep(direction: FocusDirection): boolean {
  const modal = topModal();
  if (!modal) return false;
  const items = focusesOf(modal);
  if (!items.length) return false;
  const active = document.activeElement;
  const cell = active?.closest('.dq-slot');
  const grid = cell?.closest('.dq-grid');
  if (cell && grid && modal.matches('.craft-panel') && modal.contains(grid)) {
    const edge = direction === 'up' ? grid.firstElementChild : direction === 'down' ? grid.lastElementChild : null;
    // Leave the recipe area explicitly at its vertical edge, not by advancing
    // linearly to another recipe that would restart the grid unexpectedly.
    if (edge && Math.abs(cell.getBoundingClientRect().top - edge.getBoundingClientRect().top) <= 1) {
      const outside = items.filter(e => !grid.contains(e));
      const target = direction === 'up'
        ? outside.find(e => e.matches('.dq-tab[aria-selected="true"]')) ?? outside[0]
        : outside.find(e => e.matches('.craft-btn')) ?? outside.at(-1);
      if (target) { target.focus(); return true; }
    }
    const key = 'Arrow' + direction[0].toUpperCase() + direction.slice(1);
    if (!grid.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles:true, cancelable:true}))) return true;
  }
  const current = active instanceof HTMLElement ? items.indexOf(active) : -1;
  const step = direction === 'up' || direction === 'left' ? -1 : 1;
  const next = current < 0 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length;
  items[next].focus();
  items[next].scrollIntoView?.({ block: 'nearest' });
  return true;
}
export function activateFocused(): boolean {
  const modal = topModal(), active = document.activeElement;
  if (!modal || !(active instanceof HTMLElement) || !modal.contains(active) || !eligible(active)) return false;
  active.click();
  return true;
}
export function focusFirst(): boolean {
  const modal = topModal();
  const first = modal && focusesOf(modal)[0];
  if (!first) return false;
  first.focus();
  return true;
}
