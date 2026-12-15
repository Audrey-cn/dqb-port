import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertChapterEnd, hasData, runChapter } from './sim/chapter-harness';
import { PlaySession } from '../src/game/play';
import { ChunkStore } from '../src/world/chunk-store';
import { parseBlockTable } from '../src/world/blocks';
import { EditJournal } from '../src/game/save';
import { BossFight, battleStats } from '../src/game/boss';

describe.skipIf(!hasData)('chapter four simulation (Daradatomu, 21 quests)', () => {
  it('drives the authored chain to #125 through holy water, sages, legendary gear, dragon 120 and saves', () => {
    const run = runChapter(4);
    assertChapterEnd(run);
    expect(run.orderedCount).toBe(21);
    expect(run.completed.length).toBe(21);
    expect(run.crafted.has(340)).toBe(true);  // holy water recipe (q111)
    expect(run.completed).toEqual(expect.arrayContaining([116, 117, 118, 128]));
    expect(run.crafted.has(344)).toBe(true);  // forge (q120)
    expect(run.crafted.has(343)).toBe(true);  // defence room (q121)
    expect(run.crafted.has(341)).toBe(true);  // holy shrine (q124)
    expect(run.waves.size).toBe(4);
    expect(run.defeated.get(120)).toBe(1);
    const saved = run.save.load(run.worldName)!;
    expect(saved.chapter).toBe(4);
    expect(run.book.deserialize(saved.quests).get(125)).toBe('completed');
    expect(saved.journey?.townScore).toBe(run.townScore);
  }, 120_000);

  it('holy water converts authored ash (body/top) on a real ChunkStore', () => {
    const blocks = parseBlockTable(JSON.parse(readFileSync(join(process.cwd(), 'public/assets/real/tables/blocks.json'), 'utf8')));
    const store = new ChunkStore(16);
    store.ensureChunk(0, 0, 0);
    store.setBlock(0, 0, 0, 15);   // 灰岩 exposed
    store.setBlock(1, 0, 0, 15);
    store.setBlock(1, 1, 0, 15);   // covered by ash cap
    const journal = new EditJournal();
    const saved: string[] = [];
    const session = Object.create(PlaySession.prototype) as any;
    session.inventory = { remove: () => true };
    session.damage = new Map();
    session.voxels = { isLoaded: () => true };
    session.options = {
      store, blockTable: blocks, journal,
      manager: { invalidateBlock: () => {} },
      player: { position: { x: 0.5, y: 1, z: 0.5 } },
      protectedRegion: undefined,
      audio: { playSe: () => {} },
      hud: { toast: () => {} },
      onHeroAction: () => {},
      items: { name: () => '' },
    };
    session.saveNow = (reason: string) => { saved.push(reason); return true; };
    session.holyWaterSpread();
    expect(store.getBlock(0, 0, 0)).toBe(4);   // exposed → 草原の土
    expect(store.getBlock(1, 0, 0)).toBe(2);   // covered → 土
    expect(store.getBlock(1, 1, 0)).toBe(4);   // cap exposed → 草原の土
    expect(journal.get(0, 0, 0)).toBe(4);
    expect(saved).toEqual(['auto']);
  }, 120_000);

  it('dragon king 120 runs both models (115 → 120) and finishing quest 125 needs the final form', () => {
    const fight = new BossFight(120);
    expect(fight.stages).toEqual([[115], [120]]);
    for (let stage = 0; stage < fight.stages.length; stage++) {
      const head = fight.stages[stage][0];
      let hp = battleStats(head)!.hp;
      for (let guard = 0; guard < 400 && hp > 0; guard++) {
        const dealt = fight.damage(head, hp, 35, 500);
        expect(dealt).toBeGreaterThan(0);
        hp -= dealt;
        fight.tick(1);
      }
      expect(fight.advance(head, false)).toBe(true);
      if (stage === 0) {
        expect(fight.head).toBe(120);
        expect(fight.complete).toBe(false);
      }
    }
    expect(fight.complete).toBe(true);
  }, 120_000);
});
