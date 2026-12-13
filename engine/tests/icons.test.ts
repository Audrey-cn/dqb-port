import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IconTable, parseIconTable } from '../src/game/icons';

const INLINE = {
  $source: 'test',
  items: [
    { item: 1001, icon: 701, png: 'real/icons/701.png' },
    { item: 1269, icon: 427, png: 'real/icons/427.png' },
    { item: 1269, icon: 427, png: 'real/icons/427.png' }, // duplicate item: last wins
  ],
};

describe('item icon table (wave 6-A)', () => {
  it('resolves two different items to two different icon files', () => {
    const icons = parseIconTable(INLINE, '/assets/');
    expect(icons.count).toBe(2);
    expect(icons.url(1001)).toBe('/assets/real/icons/701.png');
    expect(icons.url(1269)).toBe('/assets/real/icons/427.png');
    expect(icons.url(1001)).not.toBe(icons.url(1269));
  });

  it('returns null for items without an icon (no shared placeholder)', () => {
    const icons = parseIconTable(INLINE, '/assets');
    expect(icons.url(999999)).toBeNull();
    // Trailing slash is normalised.
    const table = new IconTable([{ item: 1, icon: 1, png: 'real/icons/1.png' }], '/assets/');
    expect(table.url(1)).toBe('/assets/real/icons/1.png');
  });

  it('skips malformed rows instead of throwing', () => {
    const icons = parseIconTable({ items: [{ item: 'x' }, { item: 5, icon: 6, png: 'p.png' }] });
    expect(icons.count).toBe(1);
    expect(icons.url(5)).toBe('/assets/p.png');
  });
});

const REAL = join(process.cwd(), 'public', 'assets', 'real');
const hasRealIcons = existsSync(join(REAL, 'icons', 'index.json'));

describe.skipIf(!hasRealIcons)('real icon set', () => {
  it('two real item ids map to two existing, distinct PNGs', () => {
    const icons = parseIconTable(JSON.parse(readFileSync(join(REAL, 'icons', 'index.json'), 'utf8')));
    const dirt = icons.url(1001); // 土
    const door = icons.url(1269); // 木のとびら
    expect(dirt).not.toBeNull();
    expect(door).not.toBeNull();
    expect(dirt).not.toBe(door);
    for (const url of [dirt, door]) {
      const path = (url ?? '').replace('/assets/', '');
      expect(existsSync(join(process.cwd(), 'public', 'assets', path)), path).toBe(true);
    }
  });
});
