import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STONE_EXPOSURE } from '../src/render/block-material';
import { parseBlockTable } from '../src/world/blocks';

describe('dark stone exposure', () => {
  it('limits the gain to the three verified natural rock families, preserving their relative darkness', () => {
    const ids = STONE_EXPOSURE.map(r => r.id);
    expect(ids).toEqual([1,10,23]);
    const luminance = [44,71,25]; // sampled side tile sRGB means
    const scaled = STONE_EXPOSURE.map((r,i) => ((luminance[i]/255+.055)/1.055)**2.4 * r.gain);
    expect(scaled[2]).toBeLessThan(scaled[0]);
    expect(scaled[0]).toBeLessThan(scaled[1]);
  });
  it('checks every real face against the ranges, including unmodified materials', () => {
    const base = 'public/assets/real/tables/';
    if (!existsSync(base+'blocks.json')) return;
    expect(JSON.parse(readFileSync(base+'config.json','utf8')).atlas).toMatchObject({columns:16,rows:37});
    const table = parseBlockTable(JSON.parse(readFileSync(base+'blocks.json','utf8')));
    for (const block of table.all) {
      const expected = STONE_EXPOSURE.find(r => r.id === block.id);
      for (const tile of Object.values(block.tiles)) {
        const actual = STONE_EXPOSURE.find(r => tile >= r.first && tile <= r.last);
        expect(actual, 'block ' + block.id + ' tile ' + tile).toBe(expected);
      }
    }
  });
});
