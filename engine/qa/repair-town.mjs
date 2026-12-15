// Isolated Edge profile. DQB_FIELD=1 walks from the cave exit to town.
// DQB_WALK_REPAIR=1 continues on foot through the door. Otherwise the
// five repair shots preset the standing spot. Both modes set aim directly.
// All placements require a live voxel ray hit and go through PlaySession.placeOnce.
import { createRequire } from 'node:module';
import { blockDevReload, reachTown, plantBanner } from './plant-banner.mjs';
import {walkToTown} from './field-town.mjs';
import {closeEdge} from './close-edge.mjs';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const field=process.env.DQB_FIELD==='1';
const full=field&&process.env.DQB_FULL_ROUTE==='1';
const onFoot=full||field&&process.env.DQB_WALK_REPAIR==='1';
const url = new URL('?chapter=1&level=stage01_01_tutorial01&qa=1&lang=zh&video=off&'+
  (field?'field=1&seed=12345':'standalone=1'), process.env.DQB_BASE ?? 'http://127.0.0.1:4188/');
const out = process.env.DQB_QA_OUT ?? (onFoot?'/tmp/dqb-w25-walk-repair':field?'/tmp/dqb-w25-field-repair':'/tmp/dqb-web');
const saveExport = process.env.DQB_SAVE_EXPORT;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
  args: ['--use-angle=metal', '--no-first-run'],
});
const page = await browser.newPage({ viewport: full?{width:1440,height:810}:{ width: 1366, height: 768 } });
page.setDefaultTimeout(10000);
const errors = [];
const log = { url: url.href, onFoot, errors, actions: [] };
page.on('pageerror', e => errors.push(e.message));
page.on('response', r => {
  if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errors.push(r.status() + ' ' + r.url());
});
const shot = (name) => page.screenshot({ path: join(out, 'repair-town-' + name + '.png') });
const ready = async () => {
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 55000 });
  await page.waitForFunction(() => window.dqbPlay?.qaDoorReport().doorsInWindow > 0);
  for (let i = 0; i < 30; i++) {
    const next = page.locator('.dialogue-box:not([hidden]) .dialogue-btn').first();
    if (!(await next.isVisible())) break;
    await next.click();
    await page.waitForTimeout(160);
  }
  await page.locator('.hud-btn').first().waitFor({ state: 'visible' });
};
const row = page.locator('.quest-row[data-quest="1"]');
const quests = async () => {
  await page.getByRole('button', { name: '委托 J' }).first().click();
  await row.waitFor({ state: 'visible' });
};
const status = async () => page.evaluate(() => {
  const play = window.dqbPlay;
  const site=play.options.chapterMap?.site('stage01_01_town');
  const door=site?.toWorld(8.5,2,9.5)??{x:8,z:9};
  return {
    q1: play.qaChapterQuests().find(q => q.id === 1),
    q2: play.qaChapterQuests().find(q => q.id === 2),
    door: play.qaDoorReport().results.find(r => r.side === -1 && r.x === Math.floor(door.x) && r.z === Math.floor(door.z)),
    repaired:play.townRepair().count,
    world:play.options.worldId,level:play.options.levelName,
    soil: play.inventory.count(1001),
    selected: play.inventory.selectedSlot,
  };
});
// Each target is supported by the ground or a remaining bottom wall block.
// Coordinates in the second column are player feet. No hover or edit injection.
let repairs = [
  [[4, 2, 7], [6.5, 2, 7.5]],
  [[4, 3, 7], [6.5, 2, 7.5]],
  [[9, 3, 3], [9.5, 2, 5.5]],
  [[11, 3, 5], [9.5, 2, 5.5]],
  [[6, 3, 10], [6.5, 2, 7.5]],
];
const cells = () => page.evaluate(targets => targets.map(t => window.dqbStore.getBlock(...t)), repairs.map(([t]) => t));
async function reachFieldTown(){
  await page.locator('#loading').waitFor({state:'hidden',timeout:60000});
  for(const id of [1,14011,14201]){
    if(id===14201){
      await page.waitForFunction(()=>dqbPlay.tutorial===14051&&!dqbPlay.inFilm);
      await page.keyboard.press('k');
    }
    await page.waitForFunction(id=>window.dqbPlay?.qaCutsceneState.sceneId===id&&!!dqbPlay.qaSceneState?.text,id,{timeout:35000});
    await page.keyboard.press('Escape');
  }
  await page.waitForFunction(()=>!dqbPlay.inFilm&&dqbPlay.fade.opacity<.01&&dqbPlay.inventory.count(1403)===1&&dqbPlayer.grounded);
  assert.equal(await page.evaluate(()=>dqbPlay.inventory.count(1001)),0);
  await walkToTown(page,log,out);
  assert.ok(log.town.ok);
  await projectRepairs();
}
async function projectRepairs(){
  repairs=await page.evaluate(rows=>{
    const site=dqbPlay.options.chapterMap.site('stage01_01_town');
    if(site.turn!==0)throw Error('Expected unrotated town for the fixed route');
    return rows.map(([[x,y,z],feet])=>{
      const cell=site.toWorld(x+.5,y,z+.5),pos=site.toWorld(...feet);
      return [[Math.floor(cell.x),cell.y,Math.floor(cell.z)],[pos.x,pos.y,pos.z]];
    });
  },repairs);
}
// Local (x,z) waypoints from the banner to the damaged house. Pass
// through the two-cell eastern door before entering either repair stance.
async function walkToShot(i){
  const path=[
    [[15.5,14.5],[15.5,15.5],[10.5,15.5],[10.5,9.5],[6.5,9.5],[6.5,7.5]],
    [],
    [[6.5,5.5],[9.5,5.5]],
    [],
    [[6.5,5.5],[6.5,7.5]],
  ][i];
  log.localWalk??=[];
  for(const at of path){
    const step=await page.evaluate(async([x,z])=>{
      const g=dqbPlay,p=dqbPlayer,site=g.options.chapterMap.site('stage01_01_town');
      const dest=site.toWorld(x,2,z);
      const input=type=>window.dispatchEvent(new KeyboardEvent(type,{key:'w',code:'KeyW',bubbles:true,cancelable:true}));
      const stop=performance.now()+4800,from=p.position.toArray(),start=dqbLoop.ticks;
      let held=false,opened=false;
      try{
        while(performance.now()<stop){
          const dx=p.position.x-dest.x,dz=p.position.z-dest.z;
          opened ||= [...g.doors.values()].some(d=>d.owner.target.key===69&&d.open);
          if(Math.hypot(dx,dz)<.11||g.menuOpen)break;
          p.yaw=Math.atan2(dx,dz);p.pitch=-.3;
          if(!held){input('keydown');held=true;}
          await new Promise(requestAnimationFrame);
        }
      }finally{input('keyup');}
      return {at:[x,z],from,to:p.position.toArray(),ticks:dqbLoop.ticks-start,opened,
        distance:Math.hypot(p.position.x-dest.x,p.position.z-dest.z)};
    },at);
    log.localWalk.push(step);
    console.log('walk-to-shot',JSON.stringify(step));
    assert.ok(step.distance<.11);
    await page.waitForFunction(()=>dqbPlayer.grounded);
  }
}
try {
  if(full){
    const {caveRoute}=await import('./cave-route.mjs');
    const route=await caveRoute({browser,page});
    assert.ok(route.ok&&route.town.ok);
    log.cavePlayed=true;log.bundle=route.bundle;log.url=page.url();
    await projectRepairs();
  }else{
    await blockDevReload(page,url);
    await page.goto(url.href);
    if(field)await reachFieldTown();
    else {
      await reachTown(page);
      log.banner = await plantBanner(page);
    }
  }
  log.initial = await status();
  if(field){
    assert.equal(log.initial.world,'real:field:v1:1');
    assert.equal(log.initial.soil,full?3:0);
  }
  assert.equal(log.initial.q1.phase, 'available');
  assert.ok(log.initial.door.progress < 6);
  assert.deepEqual(await cells(), [0, 0, 0, 0, 0]);
  await page.locator('.interact-prompt').filter({hasText:/交谈.*匹玲/}).waitFor();
  await page.keyboard.press('KeyE');
  const dialog=page.locator('.dialogue-box:visible').first();
  await dialog.waitFor();
  log.offer=[];
  for (let i=0;i<24;i++) {
    if(onFoot&&await dialog.locator('.dialogue-text[aria-busy="true"]').count())await page.keyboard.press('e');
    await dialog.locator('.dialogue-text[aria-busy="false"]').waitFor();
    log.offer.push(await dialog.locator('.dialogue-text').innerText());
    const accept=dialog.getByRole('button',{name:'接取委托'});
    if (await accept.isVisible()) {await accept.click(); break;}
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(130);
  }
  await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(()=>!dqbPlay.dialogue);
  log.accepted = await status();
  assert.equal(log.accepted.q1.phase, 'active');
  if (await row.isVisible()) await page.keyboard.press('Escape');
  await row.waitFor({ state: 'hidden' });
  assert.equal(log.accepted.soil,log.initial.soil+5);
  const slot=await page.evaluate(()=>window.dqbPlay.inventory.slots.findIndex(s=>s?.item===1001));
  assert.ok(slot>=0);
  await page.keyboard.press('Digit'+(slot+1));
  await page.waitForFunction(() => window.dqbPlay.inventory.selectedSlot?.item === 1001);

  for (const [target, feet] of repairs) {
    if(onFoot)await walkToShot(log.actions.length);
    await page.evaluate(({ target: [x,y,z], feet, onFoot }) => {
      const p = window.dqbPlayer;
      if(!onFoot)p.teleport(...feet);
      const {x:px,z:pz}=p.position;
      const dx = x + 0.5 - px, dz = z + 0.5 - pz;
      const dy = y - p.cameraPosition(p.position.clone(), 1).y;
      p.yaw = Math.atan2(-dx, -dz);
      p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }, { target, feet, onFoot });
    await page.waitForFunction(([x,y,z]) => {
      const h = window.dqbPlay.hover;
      return h && h.x + h.nx === x && h.y + h.ny === y && h.z + h.nz === z;
    }, target, { timeout: 3500 });
    const action = await page.evaluate(target => {
      const play = window.dqbPlay;
      const hit = { ...play.hover };
      const before = play.inventory.count(1001);
      return {target,hit,was:window.dqbStore.getBlock(...target),before};
    }, target);
    for (let attempt=0;attempt<2;attempt++) {
      await page.mouse.click(full?720:683,full?405:384,{button:'right'});
      if (await page.waitForFunction(t=>window.dqbStore.getBlock(...t)!==0,target,
          {timeout:1300}).then(()=>true,()=>false)) break;
    }
    const state=await status();
    action.now=await page.evaluate(t=>window.dqbStore.getBlock(...t),target);
    action.soilUsed=action.before-state.soil;
    action.phase=state.q1.phase;
    action.repaired=state.repaired;
    assert.equal(state.repaired,log.actions.length+1);
    assert.equal(action.phase,log.actions.length===4?'ready':'active');
    log.actions.push(action);
    assert.equal(action.was, 0);
    assert.equal(action.now, 2);
    assert.equal(action.soilUsed, 1);
  }
  if(onFoot)assert.ok(log.localWalk.some(s=>s.opened));
  await page.keyboard.press('KeyR');
  await page.waitForFunction(() => window.dqbPlay.qaChapterQuests().find(q => q.id === 1)?.phase === 'ready');
  log.repaired = await status();
  assert.equal(log.repaired.door.progress, 6);
  assert.equal(log.repaired.door.area, 27);
  assert.equal(log.repaired.soil, log.accepted.soil - repairs.length);
  await quests();
  log.handover = await row.innerText();
  await shot('ready');
  await row.getByRole('button', { name: '交付' }).click();
  await page.locator('.quest-row.completed[data-quest="1"]').waitFor({ state: 'attached' });
  log.delivered = await status();
  assert.equal(log.delivered.q1.phase, 'completed');
  await page.reload();
  await ready();
  log.resumed = await status();
  log.savedVoxels = await cells();
  assert.equal(log.resumed.q1.phase, 'completed');
  assert.equal(log.resumed.soil, log.delivered.soil);
  assert.deepEqual(log.savedVoxels, [2, 2, 2, 2, 2]);
  assert.equal(log.resumed.door.area, 27);
  await quests();
  assert.match(await row.getAttribute('class'), /completed/);
  await shot('resumed');
  assert.deepEqual(errors, []);
  log.ok = true;
  console.log(JSON.stringify({...log,town:undefined}, null, 2));
} catch (e) {
  log.failure = String(e);
  log.last = await status().catch(() => null);
  log.hover = await page.evaluate(() => window.dqbPlay?.hover).catch(() => null);
  log.screen = (await page.locator('body').innerText()).slice(0, 750);
  console.error({...log,town:undefined});
  await shot('failure').catch(() => {});
  throw e;
} finally {
  if (log.ok && saveExport) {
    try {
      const saves = await page.evaluate(() => {
        const out = {};
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('dqb.')) out[key] = localStorage.getItem(key);
        }
        return out;
      });
      writeFileSync(saveExport, JSON.stringify(saves, null, 2));
      log.saveExport = { path: saveExport, keys: Object.keys(saves) };
    } catch (e) {
      log.saveExport = { path: saveExport, error: String(e) };
    }
  }
  writeFileSync(join(out, 'repair-town.json'), JSON.stringify(log, null, 2));
  await closeEdge(browser,log.ok);
}
