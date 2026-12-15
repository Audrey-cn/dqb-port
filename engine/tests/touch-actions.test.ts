import { describe, expect, it } from 'vitest';
import { TOUCH_ACTIONS, drainTouchActions } from '../src/core/input/touch-actions';

function source(counts: { dig?: number; place?: number; attack?: number; interact?: number }) {
  const queue = { dig: counts.dig ?? 0, place: counts.place ?? 0, attack: counts.attack ?? 0, interact: counts.interact ?? 0 };
  const take = (key: keyof typeof queue): boolean => {
    if (queue[key] === 0) return false;
    queue[key]--;
    return true;
  };
  return {
    consumeDig: () => take('dig'),
    consumePlace: () => take('place'),
    consumeAttack: () => take('attack'),
    consumeInteract: () => take('interact'),
  };
}

describe('touch action mapping (W10)', () => {
  it('drains each button press exactly once', () => {
    const s = source({ dig: 2, place: 1, attack: 3, interact: 1 });
    expect(drainTouchActions(s)).toEqual({ dig: 2, place: 1, attack: 3, interact: 1 });
    expect(drainTouchActions(s)).toEqual({ dig: 0, place: 0, attack: 0, interact: 0 });
  });

  it('exposes all four actions to the simulation', () => {
    expect([...TOUCH_ACTIONS]).toEqual(['dig', 'place', 'attack', 'interact']);
  });

  it('does not mix counters between actions', () => {
    const s = source({ interact: 1 });
    expect(drainTouchActions(s)).toEqual({ dig: 0, place: 0, attack: 0, interact: 1 });
  });
});
