import type { Inventory } from './inventory';
import type { QuestPhase } from './quests';
import type { SpawnMarker } from '../world/sources';
import { BGPART_DIRS } from './bgpart-geometry';

export const TOWN_ONE = 'stage01_01_town';
export const BANNER_ITEM = 1403;
export const BANNER_PART = 205; // Held model, not a freestanding decoration.
export const BANNER_BASE = 189;
export const BANNER_CLAIM = 'town:1:banner';
export const PIPPA_ARRIVAL = 'town:1:pippa-arriving';
export const PIPPA_ACTOR = 28;
export const PIPPA_OWNER = 10005;
export const REPAIR_CLAIM = 'diorama:38';
export const REPAIR_TOTAL = 5;

type Phases = ReadonlyMap<number, QuestPhase>;

/** W23 let players accept the first four quests before the flag existed.
 * Honour earned progress. Merely viewing an available quest never qualifies. */
export function bannerSet(claimed: ReadonlySet<string>, phases: Phases): boolean {
  return claimed.has(BANNER_CLAIM) || [1,2,3,5].some(id => {
    const phase = phases.get(id);
    return phase === 'active' || phase === 'ready' || phase === 'completed';
  });
}

/** W23 could use up the unique banner as an ordinary, unbreakable part 205.
 * Recover it only if the save records the original grant and no town yet. */
export function recoverBanner(
  bag: Pick<Inventory, 'count' | 'add'>, seen: ReadonlySet<number>,
  claimed: ReadonlySet<string>, phases: Phases,
): boolean {
  if (bannerSet(claimed, phases) || !seen.has(BANNER_ITEM) || bag.count(BANNER_ITEM)) return false;
  bag.add(BANNER_ITEM, 1);
  return true;
}

/** TownGimmick.CanExecItemTrigger (0x6B8A80). The location and target must
 * match before debiting the item. Save the pending arrival before the film. */
export function plantBanner(
  level: string | null, part: number, bag: Pick<Inventory, 'remove'>,
  claimed: Set<string>, phases: Phases,
): boolean {
  if (level !== TOWN_ONE || part !== BANNER_BASE || bannerSet(claimed, phases)) return false;
  if (!bag.remove(BANNER_ITEM, 1)) return false;
  claimed.add(BANNER_CLAIM);
  claimed.add(PIPPA_ARRIVAL);
  return true;
}

/** Stage1 contents 10091–10095 each test BLOCK_INSTALLATION (23) at
 * NPC marker 1–5. CheckCondition (0x3EA720) and OnPutBlockCallback
 * (0x3F27B0) both accept any block in [1,248], never the part mask 255.
 * The enclosing door and light test is separate (quest 3). */
export function repairProgress(
  markers: readonly SpawnMarker[], read: (x: number, y: number, z: number) => number,
  placed?: { x: number; y: number; z: number },
): { count: number; correct: boolean } {
  let count = 0, correct = false;
  for (let id = 1; id <= REPAIR_TOTAL; id++) {
    const cell = markers.find(m => m.kind === 'npc' && m.id === id);
    if (!cell) continue;
    const {x,y,z} = cell;
    const block = read(x,y,z);
    if (!(block >= 1 && block <= 248)) continue;
    count++;
    if (placed && x === placed.x && y === placed.y && z === placed.z) correct = true;
  }
  return { count, correct };
}

/** TownNpcStateTownIn.Setup (0x4A8EF0) heads for the town centre, stopping
 * at GameConfig 422 / 100. Standalone maps have no surrounding approach
 * grid. Try four points on that circle, starting in front of the pedestal. */
export function pippaSpots(base: SpawnMarker): SpawnMarker[] {
  if (base.kind !== 'bgpart' || base.id !== BANNER_BASE) return [];
  const {dx,dz,px,pz} = BGPART_DIRS[base.dir & 3];
  const midX = base.x + dx - px, midZ = base.z + dz - pz;
  return [0,1,3,2].map(offset => {
    const dir = (base.dir + offset) & 3;
    const {px, pz} = BGPART_DIRS[dir];
    return {kind:'npc', id:PIPPA_ACTOR, x:midX + 2 * px, y:base.y, z:midZ + 2 * pz, dir:(dir + 2) & 3};
  });
}

/** A hero arriving at the north lip of the plinth can be almost three
 * tiles from its centre. Prefer a clear point already in E range while
 * keeping two half-widths between actors. */
export function pippaArrival(
  base: SpawnMarker, player: {x:number; z:number}, clear: (spot:SpawnMarker)=>boolean,
): SpawnMarker | undefined {
  const places = pippaSpots(base).filter(clear);
  const distance = ({x,z}:SpawnMarker) => Math.hypot(x+.5-player.x,z+.5-player.z);
  return places.find(p=>distance(p) >= .9 && distance(p) < 3)
    ?? places.find(p=>distance(p) >= .5 && distance(p) < 3)
    ?? places.find(p=>distance(p) >= .9)
    ?? places[0];
}

/** TownNpc 10005 → TownNpcTalk 1 → EventScene1 10030–10032. The speaker
 * and pagination are handled by the dialogue view, outside the text. */
export function pippaLines(zh: boolean): string[] {
  return zh ? [
    '这究竟是什么旗子呢……',
    '不只是旗子，这个地方给人一种不可思议的感觉。\n既充满光明，又非常温暖……',
    '我是匹玲！你是……',
  ] : [
    "What's this funny flag doing here?",
    "There's something special about this place. It's so bright and inviting...",
    "My name's Pippa. What's yours?",
  ];
}
