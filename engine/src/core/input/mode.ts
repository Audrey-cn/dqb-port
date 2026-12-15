/**
 * Live input-mode state machine (v1.5).
 *
 * The last real input device wins:
 *   touch tap/drag -> 'touch', keyboard/mouse -> 'keyboard', pad stick/button
 *   -> 'gamepad'.
 *
 * UI chrome (labels, hint badges) subscribes through `onInputModeChange` and
 * re-renders, so no screen has to branch on pointer media queries anymore.
 */
export type InputMode = 'keyboard' | 'touch' | 'gamepad';

type Listener = (mode: InputMode) => void;

const listeners = new Set<Listener>();
let current: InputMode = initialMode();

/** Coarse pointer or any touch point means the on-screen controls are primary. */
export function prefersTouch(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) return true;
  return typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
}

export function initialMode(): InputMode {
  return prefersTouch() ? 'touch' : 'keyboard';
}

export function inputMode(): InputMode {
  return current;
}

export function setInputMode(mode: InputMode): void {
  if (mode === current) return;
  current = mode;
  if (typeof document !== 'undefined') {
    document.body.dataset.inputMode = mode;
  }
  for (const listener of listeners) listener(mode);
}

export function onInputModeChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Maps a PointerEvent.pointerType to an input mode (pen counts as touch).
 * On a coarse/touch-first device a mouse (or a browser-generated compatibility
 * event) must not flip the UI back to keyboard; only a real key or pad does. */
export function modeForPointer(pointerType: string): InputMode | null {
  if (pointerType === 'touch' || pointerType === 'pen') return 'touch';
  if (pointerType === 'mouse') return prefersTouch() ? null : 'keyboard';
  return null;
}

/** Test hook: reset the singleton without emitting (module isolation). */
export function resetInputModeForTests(mode: InputMode = initialMode()): void {
  current = mode;
}
