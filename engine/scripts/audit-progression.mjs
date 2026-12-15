/**
 * Read-only reachability audit. Run with Node 22.18+ after asset sync.
 * Simulates inventory, recipes, activation, acceptance, turn-in and gated
 * grants. Builds synthetic rooms using the real door detector and item costs.
 * Assumes accessible maps, events and successful defence and boss battles.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bgPartFootprint } from '../src/game/bgpart-geometry.ts';
import { defenceLevel } from '../src/game/defence.ts';
import { Inventory } from '../src/game/inventory.ts';
import { isProtectedCell, miningTool, MAGIC_BALL, MAGIC_BALL_HIT, surveyHarvest } from '../src/game/mining.ts';
import { readBreakRules } from '../src/game/gameplay-config.ts';
import { parseItemTable } from '../src/game/items.ts';
import { parseRecipeBook } from '../src/game/recipes.ts';
import { parseRoomTable } from '../src/game/rooms.ts';
import { parseRoomParts } from '../src/game/room-parts.ts';
import { detectDoorRoom } from '../src/game/room-detector.ts';
import {
  manualQuestReady, nextTownScore, parseQuestBook, questBoss, townLevelForScore, travelDoorForPart,
} from '../src/game/quests.ts';
import { fieldTasks, applyFieldTask, taskKey, taskItem, curedCount } from '../src/game/quest-field.ts';
import { CHEST_MARKER } from '../src/game/field-rules.ts';
import { questGrants } from './quest-grants.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../public/assets/real');
const pipeline = join(here, '../../pipeline/out');
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const table = (name) => read(join(root, 'tables', name + '.json'));
const parts = new Map(read(join(root, 'bgp/index.json')).parts.map((p) => [p.key, p]));
const defenceStages = table('stages_all').stages;
const chapterList = table('chapters').chapters.filter((c) => c.kind === 'story');
const data = table('quests_all');
const { waves: waveRows, monsters } = table('monsters');
const { grants } = await questGrants(pipeline, data.quests);
const staged = process.argv.includes('--preview');
if (!staged) {
  assert.equal(JSON.stringify(data.grants) === JSON.stringify(grants), true,
    'quests_all.grants is out of date. Run sync-real-assets.mjs first, or --preview for a dry run.');
}
const book = parseQuestBook({ ...data, grants });
const items = parseItemTable(table('items'));
const rooms = parseRoomTable(table('rooms'));
const roomParts = parseRoomParts(table('room_parts'));
const blocks = new Map(table('blocks').blocks.map((b) => [b.id, b]));
const rules = readBreakRules(table('config'));
const miningTarget = (part) => ({...part,drops:part.drops.map(([item,count])=>({item,count}))});
function harvestTool(target) {
  if (!target?.mining) throw Error('Missing synced mining profile');
  const level = target.mining.level;
  // Use a readily craftable representative per tier. Physical hits and
  // travel may also use any other item satisfying the same gate.
  const id = level <= rules.fistLevel ? 0 : level <= 50 ? 316 : level <= 60 ? 317 : level <= 70 ? 304 : MAGIC_BALL;
  const tool = id === MAGIC_BALL ? MAGIC_BALL_HIT : miningTool(rules, items.get(id)?.weapon);
  assert(tool.level >= level && target.hp > 0, 'Unobtainable mining tier ' + level);
  return { id, tool, level };
}
// Match the runtime's first item per block or prop in previewBlueprint.
const supply=new Map();
for(const i of items.all()){
  const code=i.block||-i.bgPart;
  if(code&&!supply.has(code))supply.set(code,i.id);
}
function planCost(plan){
  const count=new Map();
  for(const [,,,code] of plan.cells){
    assert(supply.has(code),'unmapped blueprint code '+code);
    add(count,supply.get(code));
  }
  // The in-game plan converts one earth per field cell using a reusable rake.
  if(count.has(1004)){
    add(count,1001,count.get(1004));
    count.delete(1004);
  }
  return count;
}
const recipes = parseRecipeBook(table('recipes'), table('stations'), items);
const emitGuide = process.argv.includes('--guide');
const guide = { quests: {} };
const verbose = !emitGuide && process.argv.includes('--trace');
const log = (...args) => { if (!emitGuide) console.log(...args); };
const message = (value) => { if (verbose) console.log('   ' + value); };
const describeItem = (id) => id + ' ' + items.name(id);
const add = (counts, id, amount = 1) => counts.set(id, (counts.get(id) ?? 0) + amount);

// Only ranked predicates need an explicit representative. Other targets
// are direct RoomObjectAsset → BGParts → item joins or bucket-only tiles.
const representatives = new Map([
  [61, 1108], [80, 1112], [552, 1297], [555, 1278], [556, 1279],
  [561, 1407], [570, 1422], [571, 703],
]);
function roomPlan(id) {
  return rooms.get(id).objects.map((obj) => {
    const item = representatives.get(obj.id) ??
      items.all().find((i) => i.bgPart > 0 && obj.bgParts.includes(i.bgPart))?.id;
    assert(item, 'No item for room ' + id + ' object ' + obj.id);
    return [item, obj.count];
  });
}

// Flat, already-levelled ground. This checks the actual frame, light,
// footprint, room matching and scoring rules on a synthetic 8×8 interior.
// Each room is charged its full cost, even if another could be upgraded.
function buildRoom(stage, target, ensure, inventory) {
  const doorItem = stage === 4 ? 1269 : 1404;
  const decorItem = stage % 2 ? 1305 : 1428;
  const decorCount = [0, 34, 20, 44, 28][stage];
  const furnishings = target ? roomPlan(target) : [[1278, 1], [decorItem, decorCount]];
  const lights = furnishings.some(([id]) => roomParts.isLight(items.get(id).bgPart));
  if (!lights) furnishings.push([1278, 1]);
  const walls = 2 * (10 * 4 - 4 - 2);
  const plan = [[1001, walls], [doorItem, 1], ...furnishings];
  for (const [id, n] of plan) {
    if (!ensure(id, n) || !inventory.remove(id, n)) {
      throw new Error('Ch.' + stage + ' room ' + target + ' requires ' + n + ' × ' + describeItem(id));
    }
  }
  const door = { x: 4, y: 1, z: 0, dir: 0, width: 2, partId: items.get(doorItem).bgPart };
  assert(roomParts.door(door.partId) && parts.get(door.partId).cell.x === 2);
  const anchors = new Map([['4,1,0', door.partId]]);
  const tiles = new Map();
  const taken = new Set();
  const key = ({ x, y, z }) => [x, y, z].join(',');
  const partAt = (x, y, z) => anchors.get([x, y, z].join(','));
  for (const [id, n] of furnishings) {
    const item = items.get(id);
    const size = item.bgPart ? parts.get(item.bgPart).cell : { x: 1, y: 1, z: 1 };
    let left = n;
    // Keep a free aisle in front of the two-cell door.
    for (let z = 2; z <= 8 && left; z++) {
      for (let x = 1; x <= 8 && left; x++) {
        const anchor = { x, y: 1, z };
        const { cells } = bgPartFootprint(anchor, size, 0);
        if (cells.some((p) => p.x > 8 || p.z > 8 || taken.has(key(p)))) continue;
        for (const p of cells) taken.add(key(p));
        if (item.bgPart) anchors.set(key(anchor), item.bgPart);
        else {
          assert(blocks.get(item.block)?.putEnableTop, 'Cannot place block ' + item.block);
          tiles.set(key(anchor), item.block);
        }
        left--;
      }
    }
    assert.equal(left, 0, 'No room to place item ' + id);
  }
  const grid = {
    isLoaded: () => true,
    getBlock(x, y, z) {
      if (partAt(x, y, z)) return 255;
      if (y === 0) return 2;
      if (z === 0 && (x === 4 || x === 5)) return 0;
      if ((x === 0 || x === 9 || z === 0 || z === 9) && (y === 1 || y === 2)) return 2;
      return tiles.get([x, y, z].join(',')) ?? 0;
    },
  };
  const room = detectDoorRoom(grid, blocks, door,
    { rooms, parts: roomParts, partAt, lightApproximation: false }, 1);
  assert(room.ok && room.light && room.area === 64, room.reason);
  const counts = new Map(room.objects.map((o) => [o.objectId, o.count]));
  const matched = rooms.match(counts).filter((r) => r.satisfied).map((r) => r.room.id);
  if (target) assert(matched.includes(target), 'Room ' + target + ' only matched ' + matched.join(', '));
  message('Room ' + target + ' → ' + room.match?.room.id + ', score ' + room.score +
    ', uses ' + plan.map(([item, n]) => describeItem(item) + ' ×' + n).join(', '));
  return room;
}

// Extra dependencies come from stage events. 111 and 112 give access to
// the Princess' strength ring. q128 must be accepted before 116/117/118.
function mainPath(chapter) {
  const selected = new Set();
  function visit(id) {
    if (!id || selected.has(id)) return;
    const quest = book.get(id);
    assert(quest && !quest.placeholder && quest.stage === chapter.id, 'Broken quest reference ' + id);
    selected.add(id);
    quest.prerequisites.forEach(visit);
    if (quest.type === 3) quest.completeArgs.forEach(visit);
    if (quest.conditionItems.includes(377)) visit(112);
    if (id === 112) visit(111);
    if (id === 67) visit(75);
    if (id === 77) visit(74);
  }
  visit(chapter.endQuest);
  return selected;
}

function audit(chapter) {
  const stage = chapter.id;
  const path = mainPath(chapter);
  const quests = book.forChapter(stage).filter((q) => !q.placeholder);
  const levels = chapter.levels.filter((l) => l.present);
  const inventory = new Inventory();
  const known = new Set();
  const gates = new Set();
  const defeated = new Set();
  const waves = new Set();
  const built = new Set();
  const phases = new Map();
  const crafted = new Map();
  const claimed = new Set();
  const surveys = new Map();
  const completed = [];
  const flags=new Set(),plans=new Set();
  let doses=0,installed=0;
  const available = recipes.openAtStage(stage);
  const ctx = {
    inventoryCount: (id) => inventory.count(id),
    deliver: (id, n) => inventory.remove(id, n),
    everHadItem: (id) => known.has(id),
    hasTravelDoor: (id) => gates.has(id),
    craftedCount: (id) => crafted.get(id) ?? 0,
    manualStartAllowed: (id) => manualQuestReady(id, phases),
    townLevel: 1,
    lenientRoom: false, roomEnclosed: false, roomMatchId: null,
    hasRoom: (id) => built.has(id),
    achievedDiorama: (id) => levels.some((l) => l.dioramaIds.includes(id)),
    defeatedCount: (id) => defeated.has(id) ? (id===88 ? 3 : 1) : 0,
    waveCleared: (id) => waves.has(id),
    hasBlueprint:id=>plans.has(id),rescued:id=>flags.has('rescued:'+id),inTreatment:id=>flags.has('bed:'+id),
    get curedCount(){return curedCount(phases,flags);},
  };
  const give = ({ item, count }) => {
    inventory.add(item, count);
    known.add(item);
  };
  const sources = new Map();
  const stations = new Set();
  const hasStation = station => stations.has(items.get(station.item)?.bgPart);
  const index = (level, grant, field) => {
    const [survey, kind, id] = grant.source.split('/');
    if (survey === 'Survey' && (kind === 'Block' || kind === 'BGParts')) {
      const target = kind === 'Block' ? blocks.get(+id) : miningTarget(parts.get(+id));
      const harvest = harvestTool(target);
      assert.deepEqual(surveyHarvest(grant, target, harvest.tool), {item:grant.item,count:grant.count});
      grant = { ...grant, harvest };
    }
    if (!sources.has(grant.item)) sources.set(grant.item, []);
    sources.get(grant.item).push({ level, grant, field });
  };
  let earth = 0;
  const salvage = new Map([
    ['stage01_03_quest01', 132], ['stage02_04_seed03', 166],
    ['stage01_cutscene_03', 55], ['stage04_01_iwayama2', 113],
  ]);
  const quarry = new Map([
    ['stage01_02_wall', 6], ['stage02_02_ladder01', 6], ['stage03_01_town', 11],
  ]);
  for (const { name } of levels) {
    const header = read(join(root, 'world', name + '.header.json'));
    const field = readFileSync(join(root, 'world', name + '.blocks.bin'));
    const cells = field.subarray(32, 32 + header.sizeX * header.sizeY * header.sizeZ);
    earth += cells.filter((b) => b === 2).length;
    const id = quarry.get(name);
    if (id) {
      const block = blocks.get(id);
      const harvest = harvestTool(block);
      const {item,count} = block.drops[0];
      const layer = header.sizeX * header.sizeZ;
      for (let i=0; i<cells.length; i++) {
        if (cells[i] !== id) continue;
        const x=i%header.sizeX, z=Math.floor(i/header.sizeX)%header.sizeZ, y=Math.floor(i/layer);
        if (isProtectedCell(header.indestructible,{x,y,z})) continue;
        index(name,{source:'Block/'+id+'/'+i,item,count,harvest,pos:[x,y,z].join(',')},false);
      }
    }
    for (const g of book.fieldGrants(stage, name)) index(name, g, true);
    // Only count critical breakable fixtures, once per actual placed part.
    // Do not use arbitrary placed decor as a source of resources.
    for (const [i, marker] of header.bgParts.entries()) {
      stations.add(marker.bgPartsId);
      if (salvage.get(name) !== marker.bgPartsId) continue;
      const {posX:x,posY:y,posZ:z} = marker;
      assert(!isProtectedCell(header.indestructible, {x,y,z}));
      assert.equal(cells[x + header.sizeX * (z + header.sizeZ * y)], 255);
      const part = parts.get(marker.bgPartsId);
      const harvest = harvestTool(part);
      assert(part.drops.length > 0);
      const [item, count] = part.drops[0];
      index(name, { source: 'Part/' + marker.bgPartsId + '/' + i, item, count, harvest,
        pos: [marker.posX, marker.posY, marker.posZ].join(',') }, false);
    }
  }
  if (emitGuide) {
    for (const q of quests) guide.quests[q.id] = questGuide(chapter, q, path.has(q.id), sources, available);
  }
  chapter.startItems.forEach(give);
  const problems = new Map();
  function craft(recipe, stack = []) {
    if (!recipe || !available.includes(recipe)) return false;
    if (recipe.stations.length && !recipe.stations.some(id => hasStation(recipes.station(id)))) {
      for (const id of recipe.stations) {
        const item = recipes.station(id).item;
        const key = items.get(item)?.bgPart;
        if (!key || !parts.has(key) || !ensure(item, 1, stack) || !inventory.remove(item,1)) continue;
        stations.add(key);
        message('place station ' + describeItem(item));
        break;
      }
      if (!recipe.stations.some(id => hasStation(recipes.station(id)))) return false;
    }
    // A nested recipe can consume a material also needed by the parent.
    // Hold each input until the full batch is ready, then let the engine
    // perform the actual atomic transaction.
    const reserved = [];
    try {
      for (const { item, count } of recipe.materials) {
        if (!ensure(item, count, stack) || !inventory.remove(item, count)) return false;
        reserved.push({ item, count });
      }
    } finally {
      reserved.forEach(give);
    }
    if (!recipes.craft(recipe, inventory, { stage, requireStation: true, stationAvailable:hasStation }).ok) return false;
    known.add(recipe.item);
    add(crafted, recipe.id);
    message('craft #' + recipe.id + ' → ' + describeItem(recipe.item) + ' ×' + recipe.count);
    return true;
  }
  function ensure(item, count, stack = []) {
    if (inventory.count(item) >= count) return true;
    if (stack.includes(item)) return false;
    if (item === 1001) {
      const need = count - inventory.count(item);
      assert(harvestTool(blocks.get(2)).id === 0 && blocks.get(2).drops.some((g) => g.item === 1001 && g.count === 1));
      assert(earth >= need, 'Too little earth in chapter');
      earth -= need;
      give({ item, count: need });
      return true;
    }
    const chain = [...stack, item];
    for (const { level, grant, field } of sources.get(item) ?? []) {
      const key = level + '/' + grant.source;
      if (claimed.has(key)) continue;
      if (field && !book.fieldGrants(stage, level, phases).some(g => g.source === grant.source)) continue;
      if (grant.requiresItem && !ensure(grant.requiresItem, 1, chain)) continue;
      const times = grant.repeatable ? Math.ceil((count - inventory.count(item)) / grant.count) : 1;
      const tool = grant.harvest?.id;
      if (tool && !ensure(tool, tool === MAGIC_BALL ? times : 1, chain)) continue;
      if (tool === MAGIC_BALL && !inventory.remove(tool, times)) continue;
      if (grant.repeatable) add(surveys, key, times);
      else claimed.add(key);
      give({ item, count: times * grant.count });
      message(key + ' → ' + describeItem(item) + ' ×' + times * grant.count);
      if (inventory.count(item) >= count) return true;
    }
    const options = available.filter((r) => r.item === item);
    for (const recipe of options) {
      const times = Math.ceil((count - inventory.count(item)) / recipe.count);
      for (let i = 0; i < times && craft(recipe, chain); i++) {
        if (inventory.count(item) >= count) return true;
      }
    }
    if (!options.length) problems.set(item, chain.map(describeItem).join(' → '));
    return false;
  }
  const doors = items.all().filter((i) => travelDoorForPart(i.bgPart));
  const room = buildRoom(stage, 0, ensure, inventory);
  ctx.townLevel = townLevelForScore(stage, room.score);
  ctx.roomEnclosed = room.ok;
  ctx.roomMatchId = room.match?.room.id ?? null;
  for (let pass = 0; pass <= quests.length * 2; pass++) {
    const before = phases.size + completed.length;
    problems.clear();
    for (const q of quests) {
      if (phases.get(q.id) === 'completed') continue;
      if (!phases.has(q.id)) {
        if (q.prerequisites.some((id) => id && phases.get(id) !== 'completed')) continue;
        for (const id of q.conditionItems.filter(Boolean)) if (!known.has(id)) ensure(id, 1);
        const gate = q.conditionTravelDoor;
        if (gate && !gates.has(gate)) {
          const door = doors.find((i) => travelDoorForPart(i.bgPart) === gate);
          if (door && ensure(door.id, 1) && inventory.remove(door.id, 1)) gates.add(gate);
        }
        if (!book.accept(q, phases, ctx)) continue;
        message('accept q' + q.id);
        book.grants(q.id, 'begin').forEach(give);
      }
      if(q.blueprint&&!plans.has(q.blueprint.id)){
        if(q.blueprint.cells.some(c=>c[3]===5)&&!ensure(29,1)){message('farm needs rake');continue;}
        const cost=planCost(q.blueprint),held=[];
        for(const [item,count] of cost){
          if(!ensure(item,count)||!inventory.remove(item,count)){
            message('plan '+q.id+' needs '+item+' x'+count);break;
          }
          held.push({item,count});
        }
        if(held.length===cost.size){
          plans.add(q.blueprint.id);
          installed+=q.blueprint.cells.length;
        }else held.forEach(give);
      }
      for(let n=0;n<40;n++){
        const tasks=fieldTasks(q,flags);
        if(!tasks.length)break;
        const task=tasks[0];
        const item=taskItem(task,id=>inventory.count(id));
        if(item&&!ensure(item,1)){message('treatment '+q.id+' needs '+item);break;}
        const canUse=t=>t.kind==='find'?levels.some(l=>l.dioramaIds.includes(t.target.site))
          :t.kind!=='admit'||plans.has(22);
        if(!applyFieldTask(q,taskKey(task),flags,phases,canUse,inventory))break;
        if(task.kind==='treat')doses++;
      }
      const pending = book.condition(q, ctx, phases);
      if (pending.kind === 'room' && !pending.satisfied) {
        const builtRoom = buildRoom(stage, pending.roomId, ensure, inventory);
        ctx.roomMatchId = builtRoom.match?.room.id;
        built.add(pending.roomId);
      }
      if (pending.kind === 'gather') ensure(pending.itemId, pending.need);
      if (pending.kind === 'craft' && !pending.satisfied) craft(recipes.get(pending.recipeId));
      if (pending.kind === 'wave' && !waves.has(pending.waveId)) {
        waves.add(pending.waveId); // assumes successful defence
        // Count only the guaranteed sticky liquid used by the transmutation
        // table. This is the same per-kill drop which PlaySession awards.
        const wave = waveRows.find(w => w.id === pending.waveId);
        for (const spawn of wave.phases.flatMap(r => r.monsters)) {
          const drop = monsters.find(m => m.id === spawn.id)?.drops.find(d=>d.item===754 && d.rate===255);
          if (drop) give({item:drop.item,count:drop.min*spawn.count});
        }
      }
      if (pending.kind === 'zombie') defeated.add(88); // assumes all three patient encounters
      if (pending.kind === 'boss') {
        const boss = questBoss(q.id);
        assert(levels.some((l) => l.name === boss.level && l.dioramaIds.includes(boss.diorama)));
        assert(ensure(stage === 4 ? 307 : 303, 1), 'Missing equipment for q' + q.id);
        const kit = [0,1397,1373,1364,0][stage];
        if (kit) assert(ensure(kit, stage === 1 ? 3 : 1), 'Missing boss item ' + kit + ' for q' + q.id);
        if (stage === 1) assert(inventory.remove(1397,3));
        defeated.add(boss.monster); // assumes a win, without simulating combat
      }
      const result = book.turnIn(q, phases, ctx);
      if (!result) continue;
      if (result.reward) give(result.reward);
      book.grants(q.id, 'turnIn').forEach(give);
      completed.push(q.id);
      message('turn in q' + q.id + ' (' + pending.kind + ')');
    }
    if (before === phases.size + completed.length || completed.length === quests.length) break;
  }
  log('Ch.' + stage + ' → q' + chapter.endQuest + '  ' + completed.length + '/' + quests.length +
    ' quests (' + path.size + ' required), rooms [' + [...built].join(',') + '], ' + [...crafted.values()].reduce((a, b) => a + b, 0) +
    ' crafts, ' + claimed.size + ' one-shot drops, ' +
    [...surveys.values()].reduce((a, b) => a + b, 0) + ' repeatable drops, room score ' + room.score +
    ', ' + waves.size + ' waves, '+installed+' plan cells, '+doses+' doses');
  log('  ' + completed.join(' → '));
  if (completed.length === quests.length) return true;
  for (const q of quests) {
    if (phases.get(q.id) === 'completed') continue;
    const blockers = book.gates(q, phases, ctx).blockers;
    if (blockers.some((text) => text.startsWith('needs quest'))) continue;
    console.error('  blocked q' + q.id, phases.has(q.id)
      ? book.condition(q, ctx, phases).label : blockers.join(', '));
  }
  for (const failure of problems.values()) console.error('  missing ' + failure);
  return false;
}

log((staged ? 'PREVIEW' : 'SYNCED') + ' — inventory + synthetic rooms + blueprint and treatment costs. Assumes reachable sites, successful builds, rescues and combat wins.');
assert.deepEqual(chapterList.map((c) => c.endQuest), [204, 53, 177, 125]);
const results = chapterList.map(audit);
if (!results.every(Boolean)) process.exitCode = 1;
else if (emitGuide) {
  assert.equal(Object.keys(guide.quests).length, chapterList.reduce((n, c) => n + c.questCount, 0));
  process.stdout.write(JSON.stringify(guide));
}

// Player-facing hints describe a fresh batch. The audit may reuse existing
// stock, but a player consulting one entry needs all of its inputs.
function questGuide(chapter, q, required, sources, available) {
  const stage = chapter.id;
  const zh = (id) => ({ 1108: '温泉水方块 #1108', 1112: '水方块 #1112' })[id] ?? items.name(id, 'zh');
  const list = (pairs) => pairs.map(([id, count]) => zh(id) + '×' + count).join('、');
  const levelName = (id) => chapter.levels.find((l) => l.present && l.dioramaIds.includes(id))?.name;
  const location = (name) => {
    const key = chapter.levels.find((l) => l.name === name)?.dioramaIds[0];
    const title = name === chapter.townLevel ? '据点' : name === chapter.startLevel ? '出发地' : name;
    return key ? '#' + key + ' ' + title : title;
  };
  const prefix = required ? '主线' : '支线';
  const manual = { 77: 74, 67: 75, 112: 111 };
  const previous = [...new Set([...q.prerequisites, manual[q.id]].filter(Boolean))];
  const lines = [prefix + ' · 委托 #' + q.id +
    (previous.length ? '　先完成 #' + previous.join('、#') : '') +
    (q.conditionTownLv > 1 ? '　据点 ' + q.conditionTownLv + ' 级' : '')];
  const addHint = (line) => { if (line && !lines.includes(line)) lines.push(line); };
  const [target, count] = q.completeArgs;
  const batch = new Map();
  const gather = new Map();
  const given = new Map();
  for (const gift of book.grants(q.id, 'begin')) add(given, gift.item, gift.count);
  if (given.size) addHint('接取时获得' + list([...given]) + '。');
  if (q.conditionTravelDoor) {
    const gate = items.all().find((i) => travelDoorForPart(i.bgPart) === q.conditionTravelDoor);
    const gift = book.forChapter(stage).find((r) => book.grants(r.id, 'turnIn').some((g) => g.item === gate.id));
    addHint('先放置' + zh(gate.id) + '。' + (gift ? '完成 #' + gift.id + ' 后获得。' : '完成 #15 的制作目标后使用。'));
  }
  if (q.conditionItems.includes(377)) addHint('完成 #112 后，到据点调查取得' + zh(377) + '。');
  if (q.conditionItems.includes(1394)) addHint('先接取 #128，取得' + zh(1394) + '。');
  if (q.conditionItems.includes(67)) addHint('完成 #118 时取得过' + zh(67) + '即可。');

  const boss = questBoss(q.id);
  if (boss) {
    const gear = stage === 4 ? 307 : 303;
    addHint('在 ' + location(boss.level) + ' 打开旅行面板迎战首领。建议装备' + zh(gear) + '。');
    add(batch, gear);
    if (stage === 1) {
      add(batch,1397,3);
      addHint('带上至少 3 枚魔法炸弹。巨像兵摇晃时近身攻击三次，倒地后按 Y 使用一枚。');
    }
    if (stage === 2) {
      add(batch,1373);
      addHint('携带大弓，按 Y 击落地狱兀鹫，再近身攻击。');
    }
    if (stage === 3) {
      add(batch,1364);
      addHint('携带超撞击机，按 Y 先破坏手臂再撞击头部。');
    }
    if (stage === 4) addHint('接取 #125 后按 T 使用彩虹之露，抵达 #606 后按 M 标记 #658 龙王城。再次使用可返回据点。');
    if (stage === 4) addHint('击败龙王两种形态。近身攻击或按住 Y 蓄力，按 H 用药。');
  } else if (q.id === 77) {
    addHint('在据点使用床或按 T 调查异变。找艾儿与肯洛瓦，探视三位病人，战斗后听完翌日的对白。');
  } else if (q.type === 6 && q.startWave) {
    const arena = defenceLevel(waveRows.find(w => w.id === q.startWave),chapter.townLevel,defenceStages.find(r=>r.id===stage));
    addHint('前往 ' + location(arena) + '，在旅行面板发起防御战，击退本轮敌人后交付。');
    addHint('提前装备护甲和盾。近身按住 Y 蓄力攻击，按 H 使用随身药品。');
  } else if (q.blueprint) {
    for(const [item,count] of planCost(q.blueprint))add(batch,item,count);
    if(q.blueprint.cells.some(c=>c[3]===5)){add(batch,29);addHint('随身携带耙子，按图施工时每份土可耕作一块旱田。');}
    addHint('到据点按 J 查看设计图 #' + q.blueprint.id + '。备好材料后在空地施工，也可手动按图摆放，完成后重新检查委托。');
  } else if (q.rescue) {
    addHint('按 M 查看 #' + q.rescue.site + '，到达后靠近' + q.rescue.name + '按 E。回据点按 J ' + (q.type===14?'安排病床。':'接应。'));
    if (q.id===118) { addHint('还需到 #630 取得' + zh(67) + '。'); add(batch,67); }
  } else if (q.patients) {
    addHint('建好病房。按 M 定位野外病人，在据点按 J 安置后依次治疗。');
    for (const {target:p} of fieldTasks(q,new Set())) {
      const drugs=q.patients.find(a=>a.npc===p.npc).treatment.map(id=>id===1079?481:id);
      addHint((p.site?'#'+p.site+'　':'据点　') + p.name + '需要' + drugs.map(zh).join(' → ') + '。');
      for (const id of drugs) add(batch,id);
    }
  } else if (q.type === 7) {
    const door = stage === 4 ? 1269 : 1404;
    addHint('用两层高的墙围出 4～100 格，留两格宽的门口，装' + zh(door) + '。在室内放好光源，按 R 检查。');
    if (target) {
      const plan = roomPlan(target);
      const name = rooms.get(target).name;
      addHint((name.zh ?? name.en ?? name.ja) + '的一种布置为' + list(plan) + '。');
      for (const [id, n] of plan) add(batch, id, n);
    } else {
      addHint('任意一间照明充足的房间都可以。');
      add(batch, 1278);
    }
    add(batch, door);
  } else if (q.type === 9) {
    const area = location(levelName(target));
    addHint(q.id === 1 ? '前往 ' + area + '，补齐破屋墙上的五个缺口。从低处开始，每补对一格会有提示音。' :
      '在旅行面板前往 ' + area + '，选择调查任务地点。');
  } else if (q.type === 11) {
    const score = nextTownScore(stage, target - 1);
    const id = stage % 2 ? 1305 : 1428;
    const unit = rooms.score(new Map([[roomParts.roomObject(items.get(id).bgPart), 1]]), null, 0, 0);
    addHint('在据点建造有门、有光源的房间，按 R 复查。达到 ' + score + ' 分可升至 ' + target + ' 级。');
    addHint('可在室内摆放' + zh(id) + '，每件增加 ' + unit + ' 分。已有得分可抵扣。');
    add(batch, id);
  } else if (q.type === 4 || q.type === 5) {
    const id = target;
    const amount = count || 1;
    addHint('接取后收集' + list([[id, amount]]) + '，交付之前留在背包中。');
    add(batch, id, amount);
  } else if (q.type === 13) {
    const product = recipes.get(target);
    addHint('在制作菜单选择' + zh(product.item) + '，完成配方 #' + target + ' 共 ' + (count || 1) + ' 次。');
    add(batch, product.item, (count || 1) * product.count);
  } else if (q.type === 3) {
    addHint('先接取本委托，再分别完成 #' + q.completeArgs.filter(Boolean).join('、#') + '，最后回来交付。');
  } else {
    const refs = data.quests.find((row) => row.id === q.id)?.markers?.dioramas ?? [];
    const names = refs.map(levelName).filter(Boolean).map(location);
    if (names.length) addHint('故事相关地点为 ' + names.join('、') + '。');
    addHint('此事件在移植版中由委托面板代办。接取后回到委托面板交付。');
  }

  const recipesUsed = new Map();
  const spare = new Map(given);
  const tools = new Set();
  function need(item, n, stack = [], forcedRecipe) {
    if (stack.includes(item)) return;
    if (!forcedRecipe && spare.has(item)) {
      const used = Math.min(spare.get(item), n);
      n -= used;
      add(spare, item, -used);
      if (!n) return;
    }
    if (item === 1001) { addHint('挖掘地面的土块可取得土。'); return; }
    const path = [...stack, item];
    const candidates = sources.get(item) ?? [];
    const source = candidates.find((r) => r.grant.activeQuest === q.id) ??
      candidates.find((r) => r.grant.repeatable) ?? candidates[0];
    const recipe = forcedRecipe ?? available.find((r) => r.item === item);
    if (!forcedRecipe && source && (source.grant.repeatable || !recipe || source.grant.activeQuest === q.id)) {
      const { level, grant } = source;
      const tool = grant.harvest?.id;
      if (tool && (!tools.has(tool) || tool === MAGIC_BALL)) {
        tools.add(tool);
        const amount = tool === MAGIC_BALL ? Math.ceil(n / grant.count) : 1;
        need(tool, amount, path);
        addHint(tool === MAGIC_BALL ?
          '矿石硬度 ' + grant.harvest.level + '，在旅行面板消耗' + zh(tool) + '×' + amount + '采集。' :
          '按 G 装备' + zh(tool) + '，按 X 切到该工具，可采集硬度 ' + grant.harvest.tool.level + ' 及以下的材料。');
      }
      if (!source.field) {
        const targets = candidates.filter((r) => r.level === level).slice(0, n);
        addHint('在 ' + location(level) + ' 拆取' + zh(item) + '，坐标 ' +
          targets.map((r) => '(' + r.grant.pos + ')').join('、') + '。');
      } else {
        let action = CHEST_MARKER.has(grant.source.slice(0,grant.source.lastIndexOf('/')+1))
          ? '靠近宝箱按 E 开启' : '按 T 调查';
        if (grant.requiresItem) {
          action = '用' + zh(grant.requiresItem) + (grant.requiresItem === 31 ? '取水' : '垂钓');
          if (!tools.has(grant.requiresItem)) {
            tools.add(grant.requiresItem);
            need(grant.requiresItem, 1, path);
          }
        }
        const line = location(level) + ' ' + action;
        if (!gather.has(line)) gather.set(line, new Map());
        add(gather.get(line), item, n);
      }
      return;
    }
    if (recipe) {
      const times = Math.ceil(n / recipe.count);
      for (const m of recipe.materials) need(m.item, m.count * times, path);
      add(spare, item, times * recipe.count - n);
      add(recipesUsed, recipe, times);
      return;
    }
    const donor = book.forChapter(stage).find((r) => r.id !== q.id &&
      (r.rewardItem === item || book.grants(r.id, 'turnIn').some((g) => g.item === item)));
    if (donor) addHint('完成 #' + donor.id + ' 后获得' + zh(item) + '。');
  }
  for (const [id, amount] of batch) need(id, amount, [], q.type === 13 ? recipes.get(target) : null);
  const trips = [...gather].map(([where, found]) => where + '，收集' + list([...found]) + '。');
  for (let i = 0; i < trips.length; i += 2) addHint(trips.slice(i, i + 2).join(' '));
  if (recipesUsed.size > 2) {
    const order = [...recipesUsed].map(([r, n]) => zh(r.item) + (n > 1 ? ' ' + n + ' 次' : ''));
    addHint('制作顺序可选 ' + order.join(' → ') + '。');
  } else {
    for (const [r, n] of recipesUsed) {
      const input = r.materials.map((m) => [m.item, m.count * n]);
      addHint('制作' + zh(r.item) + (n > 1 ? ' ' + n + ' 次' : '') + '需' + list(input) + '。');
    }
  }
  if (q.id === chapter.endQuest) addHint('交付后进入本章结算。若要完成支线，请先处理剩余委托。');
  return lines;
}
