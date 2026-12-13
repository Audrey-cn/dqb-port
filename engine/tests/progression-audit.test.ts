import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// This integration check needs the owner's local source tables. Distribution
// archives and the fixture-only checkout do not contain them.
const real = join(process.cwd(), 'public/assets/real');
const hasPack = existsSync(join(real, 'tables/quests_all.json')) &&
  existsSync(join(process.cwd(), '../pipeline/out/data/gop/ItemAsset.json'));

describe.skipIf(!hasPack)('offline inventory + room progression audit', () => {
  it('reaches all 146 story rows and emits a guide with chapter-specific gate instructions', () => {
    const body = execFileSync(process.execPath, ['scripts/audit-progression.mjs', '--guide'], { encoding: 'utf8' });
    const { quests } = JSON.parse(body) as { quests: Record<number, string[]> };
    expect(Object.keys(quests)).toHaveLength(146);
    expect(Object.entries(quests).filter(([, lines]) => lines[0].startsWith('支线')).map(([id]) => +id))
      .toEqual([59, 123, 178, 187]);
    for (const id of [204, 53, 177, 125]) expect(quests[id].join('')).toContain('结算');
    expect(quests[118].join('')).toContain('stage04_03_refugees02_2');
    expect(quests[185].join('')).toContain('stage01_03_quest01');
    expect(quests[56].join('')).toContain('stage02_01_water');
    expect(quests[80].join('')).toContain('#1108×12');
    expect(quests[62].join('')).toContain('stage02_04_seed03');
    expect(body).not.toMatch(/undefined|\bNaN\b/);
  });
});
