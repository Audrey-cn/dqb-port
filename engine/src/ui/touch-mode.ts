/** Touch-first UI mode. Coarse pointer or any touch points means the on-screen
 * stick/action buttons are the primary input, so keyboard suffixes and WASD
 * hints should not be shown. Tests and non-DOM builds get the PC form. */
export function touchUi(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) return true;
  return typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
}

export function actionLabel(text: string, key: string, touch = touchUi()): string {
  return touch ? text : `${text} ${key}`;
}
