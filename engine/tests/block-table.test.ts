import { describe, expect, it } from 'vitest';
import { parseBlockTable } from '../src/world/blocks';

describe('real block table parser', () => {
  it('accepts the real schema: localized name, materialId, variations, interim tile', () => {
    const table = parseBlockTable({
      $source: 'test',
      blocks: [
        {
          id: 2,
          name: { ja: '土', zh: '土', tw: '土', en: 'earth' },
          materialId: 0,
          solid: true,
          transparent: false,
          tile: 2,
          variations: { top: [41, 42], left: [73] },
        },
        {
          id: 3,
          name: { ja: '草原の土', zh: null, tw: null, en: null },
          materialId: 0,
          solid: true,
          transparent: false,
          tile: 3,
        },
        {
          id: 4,
          name: { ja: '草原の土', zh: null, tw: null, en: null },
          materialId: 0,
          solid: true,
          transparent: false,
          tile: 4,
        },
        {
          id: 80,
          name: { ja: '水', zh: null, tw: null, en: null },
          materialId: 1,
          solid: false,
          transparent: true,
          tile: 80,
        },
      ],
    });

    const soil = table.get(2);
    expect(soil?.name).toBe('土');
    expect(soil?.materialId).toBe(0);
    expect(soil?.tiles).toEqual({ top: 2, bottom: 2, north: 2, south: 2, east: 2, west: 2 });
    expect(soil?.variations?.top).toEqual([41, 42]);

    const water = table.get(80);
    expect(water?.transparent).toBe(true);
    expect(table.isSolid(80)).toBe(false);
    // Duplicate real names are tolerated (first wins) instead of rejecting the table.
    expect(table.getByName('草原の土')?.id).toBe(3);
    expect(table.maxId).toBe(80);
  });

  it('rejects a real entry without a tile', () => {
    expect(() =>
      parseBlockTable({
        blocks: [{ id: 2, name: '土', solid: true, transparent: false, variations: { top: [1] } }],
      }),
    ).toThrow(/tile/);
  });
});
