import { describe, expect, it } from 'vitest';
import {
  clockTimeLabel,
  inventoryScreenData,
  itemDescription,
  mapTimeScreenData,
} from '../src/ui/uilab/data';
import type { InventoryLike, ItemNameSource } from '../src/ui/uilab/data';
import type { ItemDefinition } from '../src/game/items';

function item(id: number, overrides: Partial<ItemDefinition> = {}): ItemDefinition {
  return {
    id,
    name: { ja: `item ${id}`, zh: null, en: `item ${id}` },
    category: 1,
    kind: 0,
    sort: 0,
    use: 0,
    block: 0,
    bgPart: 0,
    weapon: null,
    ...overrides,
  };
}

const ITEMS = new Map<number, ItemDefinition>([
  [1001, item(1001, { name: { ja: '土', zh: null, en: 'earth' }, block: 2, category: 5 })],
  [355, item(355, { name: { ja: 'ボロのふく', zh: null, en: 'ragged rags' } })],
  [1278, item(1278, { name: { ja: 'たいまつ', zh: null, en: 'torch' }, bgPart: 78 })],
  [1269, item(1269, {
    name: { ja: '木のとびら', zh: null, en: 'wooden door' },
    weapon: { id: 9, attack: 3, attackToBlock: 12, level: 1, durability: 40 },
  })],
]);

const items: ItemNameSource = {
  get: (id) => ITEMS.get(id),
  name: (id) => ITEMS.get(id)?.name.en ?? `item ${id}`,
};

const icons = { url: (id: number) => (id === 1001 ? '/assets/real/icons/1.png' : null) };

function inventory(slots: (number | null)[], selected = 0, overflow: { item: number; count: number }[] = []): InventoryLike {
  const filled = slots.map((id) => (id === null ? null : { item: id, count: id === 1001 ? 50 : 1 }));
  return { slots: filled, overflow, selected };
}

describe('inventory screen data mapping (pure)', () => {
  it('maps all 9 hotbar cells, keeping empty ones as labelled placeholders', () => {
    const data = inventoryScreenData(inventory([1001, 355, null, null, null, null, null, null, null]), items, icons);
    expect(data.slots).toHaveLength(9);
    expect(data.slots[0]).toEqual({ itemId: 1001, iconUrl: '/assets/real/icons/1.png', name: 'earth', count: 50 });
    expect(data.slots[1]?.name).toBe('ragged rags');
    expect(data.slots[2]).toEqual({ itemId: 0, iconUrl: null, name: '(3) empty', count: 0 });
    expect(data.selected).toBe(0);
  });

  it('fills the detail window from the selected slot and the item data', () => {
    const data = inventoryScreenData(inventory([1001, 355], 1), items, icons);
    expect(data.detail.name).toBe('ragged rags');
    expect(data.detail.count).toBe(1);
    expect(data.detail.text).toContain('category 1');
    expect(data.detail.text).toContain('item #355');
    // item 1001 has an icon; 355 does not in this fixture
    expect(data.detail.iconUrl).toBeNull();
  });

  it('describes placement targets and weapon rows without inventing prose', () => {
    expect(itemDescription(ITEMS.get(1001) as ItemDefinition)).toContain('places block 2');
    expect(itemDescription(ITEMS.get(1278) as ItemDefinition)).toContain('places bgPart 78');
    expect(itemDescription(ITEMS.get(1269) as ItemDefinition)).toContain('weapon attack 3');
    expect(itemDescription(ITEMS.get(1269) as ItemDefinition)).not.toMatch(/description/i);
  });

  it('reports overflow kinds and an empty-selection fallback', () => {
    const data = inventoryScreenData(inventory([1001], 0, [{ item: 124, count: 5 }]), items, icons);
    expect(data.overflow).toBe(1);
    expect(data.detail.text).toContain('overflow: 1 kind(s)');
    const empty = inventoryScreenData(inventory([], 0), items, icons);
    expect(empty.selected).toBe(0);
    expect(empty.detail.name).toBe('no item selected');
  });

  it('clamps out-of-range selection', () => {
    expect(inventoryScreenData(inventory([1001, 355], 99), items, icons).selected).toBe(1);
    expect(inventoryScreenData(inventory([1001], -1), items, icons).selected).toBe(0);
  });

  it('computes the W10b USE/PLACE action row (disabled reasons are data-derived)', () => {
    // Block item with a live target: PLACE enabled, USE still disabled (no
    // consumable effect table exists in the exported ItemAsset data).
    const data = inventoryScreenData(inventory([1001], 0), items, icons, undefined, { canPlace: true });
    expect(data.actions.place.enabled).toBe(true);
    expect(data.actions.place.hint).toContain('same path as RMB');
    expect(data.actions.use.enabled).toBe(false);
    expect(data.actions.use.hint).toContain('ItemUse');

    // Block item without a hover target: PLACE disabled with the aiming reason.
    const noTarget = inventoryScreenData(inventory([1001], 0), items, icons, undefined, { canPlace: false });
    expect(noTarget.actions.place.enabled).toBe(false);
    expect(noTarget.actions.place.hint).toContain('no target in reach');

    // bgPart item is placeable as well; weapon/plain items are not.
    const bg = inventoryScreenData(inventory([1278], 0), items, icons, undefined, { canPlace: true });
    expect(bg.actions.place.enabled).toBe(true);
    expect(bg.actions.place.hint).toContain('bgPart 78');
    const plain = inventoryScreenData(inventory([355], 0), items, icons, undefined, { canPlace: true });
    expect(plain.actions.place.enabled).toBe(false);
    expect(plain.actions.place.hint).toContain('no _Block / _BGParts');

    // Empty selection disables both.
    const empty = inventoryScreenData(inventory([], 0), items, icons);
    expect(empty.actions.place.enabled).toBe(false);
    expect(empty.actions.use.enabled).toBe(false);
    expect(empty.actions.use.hint).toContain('no item selected');
  });
});

describe('map/time screen data mapping (pure)', () => {
  it('formats day/time exactly like the GameClock (1-based day)', () => {
    expect(mapTimeScreenData({ day: 0, dayFraction: 0.25 }, null, []))
      .toEqual({ day: 1, time: '06:00', regionName: null, quests: [] });
    expect(clockTimeLabel(0.5)).toBe('12:00');
    expect(clockTimeLabel(0.999)).toBe('23:58');
    expect(clockTimeLabel(-1)).toBe('00:00');
  });

  it('carries region + active quest rows', () => {
    const data = mapTimeScreenData(
      { day: 2, dayFraction: 13 / 24 },
      'chapter 1 · Cantlin',
      [{ id: 1, name: 'Make a room' }, { id: 2, name: 'Make a torch' }],
    );
    expect(data.day).toBe(3);
    expect(data.time).toBe('13:00');
    expect(data.regionName).toBe('chapter 1 · Cantlin');
    expect(data.quests.map((quest) => quest.id)).toEqual([1, 2]);
  });
});
