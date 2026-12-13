import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Defence } from '../src/game/defence';
import { ZOMBIE, ZOMBIE_SCENES } from '../src/game/battle-data';
import { manualQuestReady,parseQuestBook,type QuestContext,type QuestPhases } from '../src/game/quests';
import { zombieEpisode,zombiesDefeated,zombieBattle,ZOMBIE_EVENT } from '../src/game/zombie-event';

it('opens after q74 and keeps both follow-up quests locked until three event deaths',()=>{
  const book=parseQuestBook(JSON.parse(readFileSync('public/assets/real/tables/quests_all.json','utf8')));
  const q=book.get(77)!;
  const phases:QuestPhases=new Map();
  const claimed=new Set<string>();
  const ctx:QuestContext={
    inventoryCount:()=>0,craftedCount:()=>0,roomEnclosed:false,roomMatchId:null,lenientRoom:false,
    manualStartAllowed:id=>manualQuestReady(id,phases),
    defeatedCount:id=>id===88?zombiesDefeated(claimed):0,
  };
  expect(book.accept(q,phases,ctx)).toBe(false);
  phases.set(74,'completed');
  expect(book.accept(q,phases,ctx)).toBe(true);
  for(const [i,start] of [1922,2042,2012,1354,1380,1415].entries()){
    const episode=zombieEpisode(new Set([...claimed]));
    expect(episode.start).toBe(start);
    expect(episode.lines.length).toBeGreaterThan(1);
    expect(episode.fight).toBe(i>=3);
    expect(book.turnIn(q,phases,ctx)).toBeNull();
    expect(book.condition(q,ctx,phases)).toMatchObject({kind:'zombie',have:Math.max(0,i-3),need:3,satisfied:false});
    if(episode.fight) {
      const fight=new Defence(zombieBattle());
      expect(fight.wave.id).toBe(ZOMBIE_EVENT);
      expect(fight.tick(.01)?.monsters).toEqual([{id:88,count:1,group:0}]);
      fight.loading=false;
      expect(fight.defeated(310)).toBe(false);
      expect(fight.defeated(88)).toBe(true);
    }
    claimed.add(episode.claim);
  }
  for(const id of [49,51])expect(book.get(id)!.prerequisites).toContain(77);
  expect(zombieEpisode(claimed)).toMatchObject({start:2072,final:true,fight:false});
  expect(book.evaluate(q,phases,ctx)).toBe('ready');
  expect(book.turnIn(q,phases,ctx)).not.toBeNull();
  expect(phases.get(77)).toBe('completed');
  expect(book.turnIn(q,phases,ctx)).toBeNull();
});
it('uses the event monster, not its wave-model lookalike',()=>{
  expect(ZOMBIE).toMatchObject({id:88,glb:'character:monster_m026_e001',hp:216,attack:32,defence:0});
  expect(ZOMBIE_SCENES[1922][0]).toContain('啊');
  expect(ZOMBIE_SCENES[4360].at(-1)).toContain('天亮');
  for(const lines of Object.values(ZOMBIE_SCENES))expect(lines.join('')).not.toContain('<');
});
