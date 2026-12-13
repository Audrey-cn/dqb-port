/**
 * Touch-action counters (W10).
 *
 * The on-screen buttons are pointer-event driven; each press bumps a counter
 * that the simulation tick drains exactly once. The drain is a pure function
 * so the button→action mapping unit-tests without a DOM:
 *
 *   dig/attack → the LMB path (`attackOrDig`)
 *   place      → the RMB path (`placeOnce`)
 *   interact   → `E` (`interact`)
 */

export interface TouchActionCounters {
  dig: number;
  place: number;
  attack: number;
  interact: number;
}

export interface TouchActionSource {
  consumeDig(): boolean;
  consumePlace(): boolean;
  consumeAttack(): boolean;
  consumeInteract(): boolean;
}

export const TOUCH_ACTIONS = ['dig', 'place', 'attack', 'interact'] as const;
export type TouchAction = (typeof TOUCH_ACTIONS)[number];

/** Drains every queued press once; missing presses stay zero. */
export function drainTouchActions(source: TouchActionSource): TouchActionCounters {
  const counters: TouchActionCounters = { dig: 0, place: 0, attack: 0, interact: 0 };
  for (const action of TOUCH_ACTIONS) {
    if (action === 'dig') while (source.consumeDig()) counters.dig++;
    else if (action === 'place') while (source.consumePlace()) counters.place++;
    else if (action === 'attack') while (source.consumeAttack()) counters.attack++;
    else while (source.consumeInteract()) counters.interact++;
  }
  return counters;
}
