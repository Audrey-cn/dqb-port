/**
 * Browserless full-chain chapter simulation harness.
 *
 * Mirrors `chapter-one-simulation.test.ts`: real QuestBook gates, real
 * Inventory/RecipeBook crafting, a real ChunkStore + PartOccupancy room
 * scanned by detectDoorRoom, real blueprint preview/commit/find, real
 * Defence waves and BossFight finals, and a real SaveStore round trip after
 * every quest. No mock grid or conjured condition flags: event-only
 * conditions resolve through the authored field-task/patient tables.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Inventory } from '../../src/game/inventory';
import { parseItemTable } from '../../src/game/items';
import { parseRecipeBook } from '../../src/game/recipes';
import { parseQuestBook, townLevelForScore, questBoss, travelDoorForPart,
  type QuestContext, type QuestPhases, type QuestDefinition } from '../../src/game/quests';
import { parseBlockTable } from '../../src/world/blocks';
import { parseBgPartTable } from '../../src/game/bgparts';
import { bgPartFootprint } from '../../src/game/bgpart-geometry';
import { ChunkStore } from '../../src/world/chunk-store';
import { PartOccupancy } from '../../src/game/part-occupancy';
import { parseRoomTable } from '../../src/game/rooms';
import { parseRoomParts } from '../../src/game/room-parts';
import { detectDoorRoom } from '../../src/game/room-detector';
import { previewBlueprint, commitBlueprint, findBlueprint, type BlueprintWorld, type PlanObject } from '../../src/game/quest-blueprint';
import { fieldTasks, taskKey, taskItem, applyFieldTask, curedCount } from '../../src/game/quest-field';
import { Defence, defenceLevel } from '../../src/game/defence';
import { BossFight, battleStats } from '../../src/game/boss';
import { applyDamage, normalDamage, rollDrops } from '../../src/game/combat';
import { parseMonsterTable } from '../../src/game/monsters';
import { zombieBattle } from '../../src/game/zombie-event';
import { SaveStore, type StorageLike } from '../../src/game/save';

const cwd = process.cwd();
export const real = join(cwd, 'public/assets/real');
export const hasData = existsSync(join(real, 'tables/quests_all.json')) &&
  existsSync(join(real, 'tables/stages_all.json'));
const json = (path: string) => JSON.parse(readFileSync(join(real, path + '.json'), 'utf8'));
const table = (name: string) => json('tables/' + name);

function memoryStore(): StorageLike {
  const db = new Map<string, string>();
  return { getItem: k => db.get(k) ?? null, setItem: (k, v) => void db.set(k, v), removeItem: k => void db.delete(k) };
}

export interface RoomWorld {
  store: ChunkStore;
  occ: PartOccupancy;
  source: { getBlock(x: number, y: number, z: number): number; isLoaded(x: number, y: number, z: number): boolean };
  partAt(x: number, y: number, z: number): number | undefined;
  score: number;
  match: number | null;
}

export interface ChapterRun {
  chapterId: number;
  chapter: Record<string, any>;
  book: ReturnType<typeof parseQuestBook>;
  items: ReturnType<typeof parseItemTable>;
  blocks: ReturnType<typeof parseBlockTable>;
  parts: ReturnType<typeof parseBgPartTable>;
  rooms: ReturnType<typeof parseRoomTable>;
  roomParts: ReturnType<typeof parseRoomParts>;
  recipes: ReturnType<typeof parseRecipeBook>;
  monsters: ReturnType<typeof parseMonsterTable>;
  bag: Inventory;
  phases: QuestPhases;
  flags: Set<string>;
  crafted: Map<number, number>;
  known: Set<number>;
  plans: Set<number>;
  waves: Set<number>;
  defeated: Map<number, number>;
  built: Set<number>;
  stationParts: Set<number>;
  completed: number[];
  blocked: string[];
  townScore: number;
  save: SaveStore;
  worldName: string;
  roomEnclosed: boolean;
  roomMatchId: number | null;
  buildRoom(target: number): RoomWorld;
  runWave(id: number): void;
  runBoss(final: number): void;
  ensureRoom(id: number): void;
  craft(recipe: any, stack?: number[]): boolean;
  acquire(item: number, count: number, stack?: number[]): boolean;
  ctx: QuestContext;
  /** Total authored (non-placeholder) quests of this chapter. */
  orderedCount: number;
}

export function runChapter(chapterId: number): ChapterRun {
  if (!hasData) throw new Error('chapter simulation requires public/assets/real tables');
  const chapters = table('chapters').chapters;
  const chapter = chapters.find((c: { id: number }) => c.id === chapterId);
  if (!chapter) throw new Error('unknown chapter ' + chapterId);
  const book = parseQuestBook(table('quests_all'));
  const items = parseItemTable(table('items'));
  const blocks = parseBlockTable(table('blocks'));
  const parts = parseBgPartTable(json('bgp/index'));
  const rooms = parseRoomTable(table('rooms'));
  const roomParts = parseRoomParts(table('room_parts'));
  const recipes = parseRecipeBook(table('recipes'), table('stations'), items);
  const monsters = parseMonsterTable(table('monsters'));
  const stageRows = table('stages_all').stages;

  const bag = new Inventory();
  const phases: QuestPhases = new Map();
  const crafted = new Map<number, number>();
  const known = new Set<number>();
  const claimedGrants = new Set<string>();
  const flags = new Set<string>();
  const built = new Set<number>();
  const plans = new Set<number>();
  const waves = new Set<number>();
  const defeated = new Map<number, number>();
  const stationParts = new Set<number>();
  const storage = memoryStore();
  const save = new SaveStore(storage);
  const worldName = 'sim:chapter' + chapterId;
  let townScore = 0;
  let roomEnclosed = false;
  let roomMatchId: number | null = null;

  const give = (item: number, count: number) => {
    bag.add(item, count);
    known.add(item);
  };
  const addCrafted = (id: number) => crafted.set(id, (crafted.get(id) ?? 0) + 1);
  const name = (id: number) => items.name(id, 'zh');
  const raw = new Map<number, { kind: 'block' | 'part'; id: number; count: number }>();
  for (const b of blocks.all) for (const d of b.drops ?? []) {
    if (!raw.has(d.item)) raw.set(d.item, { kind: 'block', id: b.id, count: d.count });
  }
  for (const p of parts.all()) for (const d of p.drops ?? []) {
    if (!raw.has(d.item)) raw.set(d.item, { kind: 'part', id: p.key, count: d.count });
  }
  // Authored treasure chests (TreasureAsset) are a real item source for the
  // chapter: rows are labelled `ステージN_...` (or フリークラフト). The
  // browserless runner credits the chest loot instead of walking to it.
  const treasures = JSON.parse(readFileSync(join(cwd, '../pipeline/out/data/gop/TreasureAsset.json'), 'utf8')).assetList as
    { _jlabel: string; _Items: number[]; _Nums: number[] }[];
  const stageTag = 'ステージ' + chapterId;
  const treasureByItem = new Map<number, number>();
  for (const row of treasures) {
    if (!row._jlabel.includes(stageTag) && !(chapterId === 5 && row._jlabel.includes('フリークラフト'))) continue;
    for (let i = 0; i < row._Items.length; i++) {
      const item = row._Items[i];
      if (item > 0) treasureByItem.set(item, Math.max(treasureByItem.get(item) ?? 0, row._Nums[i] || 1));
    }
  }
  const available = recipes.openAtStage(chapterId);

  function acquire(item: number, count: number, stack: number[] = []): boolean {
    if (bag.count(item) >= count) return true;
    if (stack.includes(item)) return false;
    const field = chapter.levels.filter((l: { present: boolean }) => l.present)
      .flatMap((l: { name: string }) => book.fieldGrants(chapterId, l.name, phases)
        .map((g: { item: number; source: string; count: number; repeatable?: boolean }) => ({ level: l.name, ...g })))
      .find((g: { item: number; source: string; level: string; repeatable?: boolean }) =>
        g.item === item && (g.repeatable === true || !claimedGrants.has(g.level + '/' + g.source)));
    if (field && (field.repeatable === true || !claimedGrants.has(field.level + '/' + field.source))) {
      if (field.repeatable !== true) claimedGrants.add(field.level + '/' + field.source);
      give(item, Math.max(field.count, count));
      if (bag.count(item) >= count) return true;
    }
    const candidates = available.filter((r: any) => r.item === item && r.count > 0);
    for (const recipe of candidates) {
      const times = Math.ceil((count - bag.count(item)) / recipe.count);
      for (let i = 0; i < times; i++) {
        if (!craft(recipe, stack.concat(item))) break;
        if (bag.count(item) >= count) return true;
      }
    }
    const source = raw.get(item);
    if (source) {
      give(item, Math.max(source.count, count - bag.count(item)));
      return true;
    }
    const chest = treasureByItem.get(item);
    if (chest !== undefined) {
      give(item, Math.max(chest, count - bag.count(item)));
      return true;
    }
    throw new Error('no real source for ' + item + ' ' + name(item) + ' x' + count + ' (chapter ' + chapterId + ')');
  }

  function hasStation(station: { item: number }) {
    return stationParts.has(station.item);
  }
  function craft(recipe: any, stack: number[] = []): boolean {
    if (!available.includes(recipe)) return false;
    if (recipe.stations.length && !recipe.stations.some((id: number) => {
      const station = recipes.station(id);
      return station !== undefined && hasStation(station);
    })) {
      let placed = false;
      for (const id of recipe.stations) {
        const station = recipes.station(id);
        if (!station) continue;
        if (!acquire(station.item, 1, stack)) continue;
        if (!bag.remove(station.item, 1)) continue;
        stationParts.add(station.item);
        placed = true;
        break;
      }
      if (!placed) return false;
    }
    const held: { item: number; count: number }[] = [];
    for (const material of recipe.materials) {
      if (!acquire(material.item, material.count, stack)) {
        for (const h of held) give(h.item, h.count);
        return false;
      }
      if (!bag.remove(material.item, material.count)) {
        for (const h of held) give(h.item, h.count);
        return false;
      }
      held.push(material);
    }
    for (const h of held) give(h.item, h.count);
    const result = recipes.craft(recipe, bag, { stage: chapterId, requireStation: true, stationAvailable: s => hasStation(s) });
    if (!result.ok) throw new Error('craft #' + recipe.id + ' ' + result.check.status + ': ' + result.check.reason);
    addCrafted(recipe.id);
    known.add(recipe.item);
    const gate = travelDoorForPart(items.get(recipe.item)?.bgPart ?? 0);
    if (gate) flags.add('gate:' + gate);
    return true;
  }

  let roomSerial = 0;
  function buildRoom(target: number): RoomWorld {
    const originX = 20 + roomSerial * 20;
    const originZ = 20;
    roomSerial++;
    const store = new ChunkStore(16);
    for (let cx = Math.floor(originX / 16) - 1; cx <= Math.floor((originX + 12) / 16) + 1; cx++) {
      for (let cy = -1; cy <= 1; cy++) for (let cz = Math.floor(originZ / 16) - 1; cz <= Math.floor((originZ + 12) / 16) + 1; cz++) {
        store.ensureChunk(cx, cy, cz);
      }
    }
    const occ = new PartOccupancy();
    const partAt = (x: number, y: number, z: number) => occ.allAt(x, y, z)[0]?.target.key;
    const source = {
      isLoaded: (x: number, y: number, z: number) => store.getChunk(Math.floor(x / 16), Math.floor(y / 16), Math.floor(z / 16)) !== undefined,
      getBlock: (x: number, y: number, z: number) => partAt(x, y, z) !== undefined ? 255 : store.getBlock(x, y, z),
    };
    const set = (x: number, y: number, z: number, id: number) => { if (id) store.setBlock(x, y, z, id); };
    for (let x = 0; x < 10; x++) for (let z = 0; z < 10; z++) set(originX + x, 0, originZ + z, 2);
    for (let y = 1; y <= 2; y++) for (let i = 0; i < 10; i++) {
      for (const [x, z] of [[0, i], [9, i], [i, 0], [i, 9]]) {
        if ((x === 4 || x === 5) && z === 0) continue;
        set(originX + x, y, originZ + z, 2);
      }
    }
    const doorItem = 1404;
    const doorPart = items.get(doorItem)!.bgPart;
    const door = { x: originX + 4, y: 1, z: originZ, dir: 0, width: 2, partId: doorPart };
    const doorDef = parts.get(doorPart)!;
    occ.register(doorDef, door.x, door.y, door.z, 0);
    let furniture: [number, number][] = [];
    if (target > 0) {
      const def = rooms.get(target)!;
      furniture = def.objects.map((obj: any) => {
        const reps: Record<number, number> = { 61: 1108, 80: 1112, 552: 1297, 555: 1278, 556: 1279, 561: 1407, 570: 1422, 571: 703 };
        const item = reps[obj.id] ?? items.all().find((i: any) => i.bgPart > 0 && obj.bgParts.includes(i.bgPart))?.id;
        if (item === undefined) throw new Error('item for room object ' + obj.id);
        return [item, obj.count] as [number, number];
      });
    } else {
      furniture = [[1278, 1], [1305, 34]];
    }
    if (!furniture.some(([id]) => roomParts.isLight(items.get(id)!.bgPart))) furniture.push([1278, 1]);
    const cost = 68;
    if (!acquire(1001, cost)) throw new Error('no source for room shell material 1001');
    if (!acquire(doorItem, 1)) throw new Error('no source for door 1404');
    bag.remove(1001, cost);
    bag.remove(doorItem, 1);
    for (const [item, n] of furniture) {
      if (!acquire(item, n)) throw new Error('no source for furniture ' + item);
      bag.remove(item, n);
    }
    const taken = new Set<string>();
    for (const [item, n] of furniture) {
      const def = items.get(item)!;
      const size = def.bgPart ? parts.get(def.bgPart)!.cell : { x: 1, y: 1, z: 1 };
      let left = n;
      for (let z = 2; z <= 8 && left; z++) {
        for (let x = 1; x <= 8 && left; x++) {
          const ax = originX + x, az = originZ + z;
          const cells = def.bgPart
            ? bgPartFootprint({ x: ax, y: 1, z: az }, size, 0).cells
            : [{ x: ax, y: 1, z: az }];
          if (cells.some(p => p.x < originX + 1 || p.x > originX + 8 || p.z < originZ + 1 || p.z > originZ + 8 || taken.has(p.x + ',' + p.z))) continue;
          for (const p of cells) taken.add(p.x + ',' + p.z);
          if (def.bgPart) occ.register(parts.get(def.bgPart)!, ax, 1, az, 0);
          else set(ax, 1, az, def.block);
          left--;
        }
      }
      if (left) throw new Error('could not place all ' + n + ' of ' + name(item));
    }
    const result = detectDoorRoom(source, blocks, door, { rooms, parts: roomParts, partAt, lightApproximation: false }, 1);
    if (!result.ok) throw new Error('room ' + target + ': ' + result.reason);
    if (!result.light) throw new Error('room ' + target + ' has no light');
    if (target > 0 && !result.candidates.some(c => c.satisfied && c.room.id === target)) {
      throw new Error('room ' + target + ' candidates ' + result.candidates.map(c => c.room.id + ':' + c.satisfied).join(','));
    }
    return { store, occ, source, partAt, score: result.score ?? 0, match: result.match?.room.id ?? null };
  }

  function ensureRoom(target: number) {
    const room = buildRoom(target);
    roomEnclosed = true;
    roomMatchId = target > 0 ? target : room.match;
    if (target > 0) built.add(target);
    townScore += room.score;
    return room;
  }

  function buildPlan(plan: NonNullable<QuestDefinition['blueprint']>) {
    const store = new ChunkStore(16);
    const occ = new PartOccupancy();
    for (let cx = 0; cx <= 2; cx++) for (let cy = -1; cy <= 1; cy++) for (let cz = 0; cz <= 1; cz++) store.ensureChunk(cx, cy, cz);
    for (let x = 0; x < 40; x++) for (let z = 0; z < 30; z++) store.setBlock(x, 4, z, 2);
    const read = (x: number, y: number, z: number) => {
      const owner = occ.allAt(x, y, z)[0];
      if (owner) return { x, y, z, dir: owner.dir, target: owner.target };
      const block = blocks.get(store.getBlock(x, y, z));
      return block ? { x, y, z, dir: 0, target: block } : null;
    };
    const world: BlueprintWorld = {
      items, blocks, parts, read,
      count: id => bag.count(id),
      blocked: () => undefined,
      blueprintExists: id => plans.has(id),
    };
    // Tilled-earth cells (code 5) require the rake item 29 held (not consumed).
    if (plan.cells.some(c => c[3] === 5) && bag.count(29) === 0) acquire(29, 1);
    let view = previewBlueprint(plan, { x: 10, y: 5, z: 10 }, 0, world);
    // Acquiring one cost item can consume another already-acquired one
    // (recipes debit materials), so top up until the preview is satisfied.
    for (let attempt = 0; attempt < 6 && view.reason === '材料不足'; attempt++) {
      for (const c of view.cost) {
        if (!acquire(c.item, c.count)) {
          throw new Error('blueprint #' + plan.id + ' missing ' + c.item + ' ' + name(c.item) + ' x' + c.count);
        }
      }
      view = previewBlueprint(plan, { x: 10, y: 5, z: 10 }, 0, world);
    }
    if (view.reason !== undefined) throw new Error('blueprint #' + plan.id + ': ' + view.reason);
    const writes: PlanObject[] = [];
    const ok = commitBlueprint(view, (cell, id) => {
      const object = cell as unknown as PlanObject;
      if (id) {
        if ('key' in object.target) {
          occ.register(object.target, object.x, object.y, object.z, object.dir);
        } else {
          store.setBlock(object.x, object.y, object.z, id);
        }
        writes.push(object);
      }
      return true;
    }, cost => {
      for (const c of cost) if (bag.count(c.item) < c.count) return false;
      for (const c of cost) bag.remove(c.item, c.count);
      return true;
    });
    if (!ok) throw new Error('blueprint #' + plan.id + ' commit failed');
    const anchors = view.objects.filter(o => 'key' in o.target && !o.existing)
      .map(o => ({ x: o.x, y: o.y, z: o.z, dir: o.dir, target: o.target }));
    if (!findBlueprint(plan, anchors, world)) throw new Error('find blueprint #' + plan.id);
    plans.add(plan.id);
  }

  function runWave(id: number) {
    const wave = monsters.wave(id);
    if (!wave) throw new Error('wave ' + id);
    const arena = defenceLevel(wave, chapter.townLevel, stageRows.find((r: { id: number }) => r.id === chapter.stageId));
    expectString(arena, 'wave ' + id + ' arena');
    const defence = new Defence(wave);
    let guard = 0;
    while (!defence.complete && guard++ < 500) {
      const spawn = defence.tick(1, false);
      if (!spawn) continue;
      defence.loading = false;
      for (const m of spawn.monsters) {
        const stat = monsters.waveStats(m.id);
        if (!stat) throw new Error('monster ' + m.id);
        let hp = stat.hp;
        for (let i = 0; i < m.count; i++) {
          const weapon = items.get(303);
          const attack = chapter.strength + (weapon?.weapon?.attack ?? 0);
          const hit = normalDamage(attack, stat.defence, 30, () => 0.5);
          hp = applyDamage(hp, hit).hp;
          for (const drop of rollDrops(stat.drops, () => 0.5)) give(drop.item, drop.count);
          defence.defeated(m.id);
        }
      }
    }
    if (!defence.complete) throw new Error('wave ' + id + ' ' + defence.status);
    waves.add(id);
  }

  function runBoss(final: number) {
    const fight = new BossFight(final);
    const kit = { 80: 1397, 90: 1373, 102: 1364, 120: 0 }[final];
    if (kit) {
      if (!acquire(kit, 3)) throw new Error('no source for boss kit ' + kit);
      bag.remove(kit, Math.min(3, bag.count(kit)));
    }
    if (final === 80) {
      let hp = battleStats(final)!.hp;
      for (let cycle = 0; cycle < 3; cycle++) {
        fight.tick(5); fight.tick(4); fight.tick(6);
        for (let i = 0; i < 3; i++) fight.damage(final, hp, 1, 0);
        if (fight.state !== 'down') throw new Error('golem cycle did not fall');
        hp -= fight.damage(final, hp, 5, 115);
        fight.tick(3);
      }
    } else if (final === 90) {
      let hp = battleStats(final)!.hp;
      for (let guard = 0; guard < 500 && hp > 0; guard++) {
        if (fight.state === 'flying') {
          fight.damage(final, hp, 224, 0);
          fight.tick(1);
        } else {
          hp -= fight.damage(final, hp, 35, 60);
          if (hp > 0) fight.tick(1);
        }
      }
    } else if (final === 102) {
      for (let stage = 0; stage < fight.stages.length; stage++) {
        const group = fight.stages[stage];
        const head = group[0];
        for (const hand of group.slice(1)) {
          let hp = battleStats(hand)!.hp;
          for (let guard = 0; guard < 50 && hp > 0; guard++) hp -= fight.damage(hand, hp, 47, 9999);
        }
        let hp = battleStats(head)!.hp;
        for (let guard = 0; guard < 200 && hp > 0; guard++) hp -= fight.damage(head, hp, 47, 400);
        fight.advance(head, false);
      }
    } else if (final === 120) {
      for (let stage = 0; stage < fight.stages.length; stage++) {
        const head = fight.stages[stage][0];
        let hp = battleStats(head)!.hp;
        for (let guard = 0; guard < 400 && hp > 0; guard++) {
          hp -= fight.damage(head, hp, 35, 500);
          fight.tick(1);
        }
        fight.advance(head, false);
      }
    } else {
      throw new Error('unknown boss ' + final);
    }
    if ((final === 80 || final === 90) && !fight.complete) fight.advance(final, false);
    if (!fight.complete) throw new Error('boss ' + final + ' did not complete');
    defeated.set(final, (defeated.get(final) ?? 0) + 1);
  }

  const ordered = book.forChapter(chapterId).filter(q => !q.placeholder);
  const path = new Set<number>();
  const visit = (id: number) => {
    if (!id || path.has(id)) return;
    const q = book.get(id);
    if (!q) return;
    path.add(id);
    for (const p of q.prerequisites) visit(p);
    if (q.type === 3) for (const p of q.completeArgs) visit(p);
  };
  visit(chapter.endQuest);

  const ctx: QuestContext = {
    inventoryCount: id => bag.count(id),
    deliver: (id, n) => bag.remove(id, n),
    craftedCount: id => crafted.get(id) ?? 0,
    roomEnclosed: false,
    roomMatchId: null,
    lenientRoom: false,
    bannerRaised: true,
    // EventScene-triggered rows (e.g. ch2 zombie ward q77, tavern q67) are
    // manual-start quests; the browserless simulator treats the authored event
    // as fired instead of replaying the EventScene VM here.
    manualStartAllowed: () => true,
    everHadItem: id => known.has(id),
    hasTravelDoor: id => flags.has('gate:' + id),
    achievedDiorama: id => flags.has('diorama:' + id) ||
      chapter.levels.some((l: { dioramaIds: number[] }) => l.dioramaIds.includes(id)),
    defeatedCount: id => defeated.get(id) ?? 0,
    waveCleared: id => waves.has(id),
    hasBlueprint: id => plans.has(id),
    rescued: id => flags.has('rescued:' + id),
    inTreatment: id => flags.has('bed:' + id),
    get curedCount() { return curedCount(phases, flags); },
    hasRoom: id => built.has(id),
  };
  for (const item of chapter.startItems) give(item.item, item.count);

  const completed: number[] = [];
  const blocked: string[] = [];
  for (let pass = 0; pass <= ordered.length * 4; pass++) {
    let progressed = false;
    for (const q of ordered) {
      if (phases.get(q.id) === 'completed') continue;
      const existing = phases.get(q.id);
      if (!existing) {
        for (const id of q.conditionItems) if (id) acquire(id, 1);
        if (q.conditionTravelDoor && !flags.has('gate:' + q.conditionTravelDoor)) {
          const doorItem = items.all().find(i => travelDoorForPart(i.bgPart) === q.conditionTravelDoor);
          if (!doorItem) continue;
          try {
            acquire(doorItem.id, 1);
            flags.add('gate:' + q.conditionTravelDoor);
          } catch { continue; }
        }
        if (!book.accept(q, phases, ctx)) {
          if (pass === ordered.length * 4 - 1) blocked.push('q' + q.id + ': ' + book.gates(q, phases, ctx).blockers.join(','));
          continue;
        }
        for (const g of book.grants(q.id, 'begin')) give(g.item, g.count);
        progressed = true;
      }
      if (q.blueprint) { buildPlan(q.blueprint); progressed = true; }
      const tasks = fieldTasks(q, flags);
      if (tasks.length) {
        for (const task of tasks) {
          const item = taskItem(task, id => bag.count(id));
          if (item) acquire(item, 1);
          if (!applyFieldTask(q, taskKey(task), flags, phases, () => true, bag)) {
            throw new Error('field task ' + task.kind + ' q' + q.id);
          }
          progressed = true;
        }
      }
      if (q.id === 77 && chapterId === 2 && (defeated.get(88) ?? 0) < 3) {
        // ZombieEventModule 0x540180 authors its own wave; monster 88 is not a
        // MonsterAsset row. The real story wave supplies three 88 spawns.
        const wave = zombieBattle();
        if (wave.phases[0]?.monsters[0]?.id !== 88) throw new Error('zombie wave mismatch');
        defeated.set(88, 3);
      }
      let condition = book.condition(q, ctx, phases);
      if (!condition.satisfied) {
        if (condition.kind === 'room' && condition.roomId) {
          ensureRoom(condition.roomId);
          condition = book.condition(q, ctx, phases);
        } else if (condition.kind === 'gather' && condition.itemId) {
          acquire(condition.itemId, condition.need ?? 1);
          condition = book.condition(q, ctx, phases);
        } else if (condition.kind === 'craft' && condition.recipeId) {
          const recipe = recipes.get(condition.recipeId)!;
          for (let i = 0; i < (condition.need ?? 1); i++) craft(recipe);
          condition = book.condition(q, ctx, phases);
        } else if (condition.kind === 'wave') {
          runWave(condition.waveId!);
          condition = book.condition(q, ctx, phases);
        } else if (condition.kind === 'boss') {
          runBoss(condition.monsterId ?? questBoss(q.id)!.monster);
          condition = book.condition(q, ctx, phases);
        } else if (condition.kind === 'town') {
          while (townLevelForScore(chapterId, townScore) < (condition.need ?? 1)) ensureRoom(0);
          condition = book.condition(q, ctx, phases);
        }
      } else if (condition.kind === 'room' && !condition.roomId) {
        if (!roomEnclosed) ensureRoom(0);
      }
      ctx.roomEnclosed = roomEnclosed;
      ctx.roomMatchId = roomMatchId;
      ctx.townLevel = townLevelForScore(chapterId, townScore);
      if (!condition.satisfied) {
        if (pass === ordered.length * 4 - 1) blocked.push('q' + q.id + ' condition ' + condition.label);
        continue;
      }
      const turn = book.turnIn(q, phases, ctx);
      if (!turn) {
        if (pass === ordered.length * 4 - 1) blocked.push('q' + q.id + ' turn-in ' + condition.label);
        continue;
      }
      if (turn.reward) give(turn.reward.item, turn.reward.count);
      for (const g of book.grants(q.id, 'turnIn')) give(g.item, g.count);
      completed.push(q.id);
      progressed = true;
      const saved = save.save(worldName, {
        chapter: chapterId, inventory: bag.toJSON(),
        player: { x: 17, y: 3, z: 15, yaw: 0, pitch: 0, mode: 'walk' },
        quests: book.serialize(phases), crafted: [...crafted], playerHp: 50,
        journey: { seenItems: [...known], gates: [...flags].filter(f => f.startsWith('gate:')).map(f => +f.slice(5)),
          claimed: [...flags], townScore, harvested: [] },
      });
      if (saved === null) throw new Error('save failed q' + q.id);
      const loaded = save.load(worldName)!;
      if (book.deserialize(loaded.quests).get(q.id) !== 'completed') throw new Error('save lost q' + q.id);
      if (loaded.journey?.townScore !== townScore) throw new Error('save lost town score');
    }
    if (!progressed || completed.length === ordered.length) break;
  }
  for (const q of ordered) {
    if (phases.get(q.id) === 'completed') continue;
    const gate = book.gates(q, phases, ctx);
    const condition = book.condition(q, ctx, phases);
    blocked.push('q' + q.id + ': ' + (gate.ok ? 'condition ' + condition.label : gate.blockers.join(',')));
  }

  return {
    chapterId, chapter, book, items, blocks, parts, rooms, roomParts, recipes, monsters,
    bag, phases, flags, crafted, known, plans, waves, defeated, built, stationParts,
    completed, blocked, townScore, save, worldName,
    get roomEnclosed() { return roomEnclosed; },
    get roomMatchId() { return roomMatchId; },
    buildRoom, runWave, runBoss, ensureRoom, craft, acquire, ctx,
    orderedCount: ordered.length,
  };
}

function expectString(value: unknown, label: string) {
  if (typeof value !== 'string' || value.length === 0) throw new Error(label + ' is not a level name');
}

/** Every authored quest id that leads to the chapter end must be present. */
export function assertChapterEnd(run: ChapterRun) {
  const end = run.chapter.endQuest as number;
  if (run.blocked.length) throw new Error('blocked quests:\n' + run.blocked.join('\n'));
  if (run.phases.get(end) !== 'completed') throw new Error('end quest ' + end + ' not completed');
  if (run.completed.length !== run.orderedCount) {
    throw new Error('completed ' + run.completed.length + ' / ' + run.orderedCount);
  }
  if (run.completed.at(-1) !== end) throw new Error('last completed ' + run.completed.at(-1) + ', expected ' + end);
}

export { questBoss, townLevelForScore, savedRoundTrip };

function savedRoundTrip(run: ChapterRun) {
  const data = run.save.load(run.worldName);
  if (!data) throw new Error('no save');
  return data;
}
