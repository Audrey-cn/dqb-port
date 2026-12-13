import { describe, expect, it } from 'vitest';
import { Inventory } from '../src/game/inventory';

describe('inventory + hotbar (9 slots, uncapped stacks)', () => {
  it('adds to an existing slot before using a free one', () => {
    const inventory = new Inventory(9);
    inventory.add(1001, 10);
    inventory.add(1001, 5);
    expect(inventory.slots[0]).toEqual({ item: 1001, count: 15 });
    expect(inventory.count(1001)).toBe(15);
  });

  it('has no per-slot stack cap (no stack field exists in any GOP table)', () => {
    const inventory = new Inventory(9);
    inventory.add(1001, 5000);
    expect(inventory.count(1001)).toBe(5000);
  });

  it('parks pickups in overflow when all 9 slots are full', () => {
    const inventory = new Inventory(9);
    for (let index = 0; index < 9; index++) inventory.add(1000 + index, 1);
    const result = inventory.add(1200, 3);
    expect(result.inSlots).toBe(0);
    expect(result.overflow).toBe(3);
    expect(inventory.overflow).toEqual([{ item: 1200, count: 3 }]);
    const again = inventory.add(1200, 2);
    expect(again.overflow).toBe(2);
    expect(inventory.count(1200)).toBe(5);
  });

  it('removes hotbar units first, then overflow, all-or-nothing', () => {
    const inventory = new Inventory(9);
    inventory.add(1200, 3);
    expect(inventory.remove(1200, 4)).toBe(false);
    expect(inventory.count(1200)).toBe(3);
    expect(inventory.remove(1200, 3)).toBe(true);
    expect(inventory.count(1200)).toBe(0);
    expect(inventory.slots[0]).toBeNull();
  });

  it('checks and removes a whole material list atomically', () => {
    const inventory = new Inventory(9);
    inventory.add(1, 3);
    inventory.add(2, 1);
    expect(inventory.hasAll([{ item: 1, count: 3 }, { item: 2, count: 2 }])).toBe(false);
    expect(inventory.removeAll([{ item: 1, count: 3 }, { item: 2, count: 2 }])).toBe(false);
    expect(inventory.count(1)).toBe(3);
    expect(inventory.removeAll([{ item: 1, count: 3 }, { item: 2, count: 1 }])).toBe(true);
    expect(inventory.count(1)).toBe(0);
    expect(inventory.count(2)).toBe(0);
  });

  it('wraps wheel selection and clamps digit selection', () => {
    const inventory = new Inventory(9);
    inventory.select(8);
    inventory.cycle(1);
    expect(inventory.selected).toBe(0);
    inventory.cycle(-1);
    expect(inventory.selected).toBe(8);
    expect(inventory.select(9)).toBe(false);
    expect(inventory.select(-1)).toBe(false);
  });

  it('round-trips through the save JSON shape', () => {
    const inventory = new Inventory(9);
    inventory.add(1001, 44);
    for (let index = 0; index < 8; index++) inventory.add(2000 + index, 1);
    inventory.add(3000, 2);
    inventory.select(3);

    const restored = Inventory.fromJSON(inventory.toJSON());
    expect(restored.slots).toEqual(inventory.slots);
    expect(restored.overflow).toEqual(inventory.overflow);
    expect(restored.selected).toBe(3);
  });
});
