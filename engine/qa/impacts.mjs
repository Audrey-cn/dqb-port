// Isolated Edge. Only positioning, item seeding and tool choice use QA hooks.
// The ray, mouse clicks, material checks, inventory and WebAudio are live.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const url = new URL('?chapter=1&level=stage01_01_town&qa=1&lang=zh', process.env.DQB_BASE ?? 'http://127.0.0.1:4188/');
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-impacts';
mkdirSync(out, {recursive:true});
const browser = await chromium.launch({
  headless:true, executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  args:['--use-angle=metal','--no-first-run','--autoplay-policy=document-user-activation-required'],
});
const page = await browser.newPage({viewport:{width:1366,height:768}});
page.setDefaultTimeout(6000);
const report = { url:url.href, version:browser.version(), errors:[], checks:[] };
page.on('pageerror', e => report.errors.push(e.message));
page.on('response', r => {
  const path = new URL(r.url()).pathname;
  if (r.status() >= 400 && path !== '/favicon.ico') report.errors.push([path,r.status()]);
  if (/\/assets\/index-.*\.js$/.test(path)) report.bundle=path.split('/').at(-1);
});

await page.addInitScript(() => {
  const trace = window.impactTrace = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(...args) {
    const result = start.apply(this,args);
    const time = this.context.currentTime;
    queueMicrotask(() => {
      // SoundSystem adds its voice immediately after source.start(). Match
      // identity, so prefetches and denied requests cannot become evidence.
      const audio = window.dqbAudio, v = audio?.voices.find(v => v.source === this);
      if (!v || !/^se_(?:hit_|break_|locate_|error$|Item$|item_pickup$)/.test(v.slot.cue)) return;
      const row = {cue:v.slot.cue, time, context:this.context.state, duration:this.buffer.duration,
        gain:v.gain.gain.value, bus:audio.seBus.gain.value, master:audio.master.gain.value, peak:0};
      trace.push(row);
      // Side tap after the individual gain, no extra path to the destination.
      const meter = this.context.createAnalyser();
      meter.fftSize = 4096;
      v.gain.connect(meter);
      const samples = new Float32Array(meter.fftSize);
      const measure = () => {
        meter.getFloatTimeDomainData(samples);
        for (let i = 0; i < samples.length; i++) row.peak = Math.max(row.peak,Math.abs(samples[i]));
      };
      const handle = setInterval(measure,20);
      this.addEventListener('ended', () => { measure(); clearInterval(handle); meter.disconnect(); }, {once:true});
    });
    return result;
  };
});

const cell = [6,2,5], feet = [6.5,2,7.5];
const read = (at=cell) => page.evaluate(at => {
  const p = dqbPlay;
  return {raw:dqbStore.getBlock(...at), part:p.partAtCell.at(...at)?.target.key ?? 0,
    damage:p.damage.get(at.join(',')) ?? 0, tool:p.inventory.equippedToolId,
    item:p.inventory.selectedSlot?.item, count:p.inventory.selectedSlot?.count};
},at);
async function aim(at=cell, place=false, from=feet) {
  if (!await page.evaluate(()=>!!document.pointerLockElement)) await page.mouse.move(683,384);
  await page.evaluate(({at:[x,y,z],place,from:[px,py,pz]}) => {
    const p=dqbPlayer;
    p.teleport(px,py,pz);
    const low = dqbPlay.partAtCell.at(x,y,z)?.target.key === 1;
    const dx=x+.5-px, dz=z+.5-pz, dy=y+(place ? 0 : low ? .125 : .5)-p.cameraPosition(p.position.clone(),1).y;
    p.yaw=Math.atan2(-dx,-dz);
    p.pitch=Math.atan2(dy,Math.hypot(dx,dz));
  }, {at,place,from});
  await page.waitForFunction(({at:[x,y,z],place}) => {
    const h=dqbPlay.hover;
    if (!place && h && dqbPlay.partAtCell.at(h.x,h.y,h.z)?.key===[x,y,z].join(',')) return true;
    return h && h.x+(place?h.nx:0)===x && h.y+(place?h.ny:0)===y && h.z+(place?h.nz:0)===z;
  },{at,place});
}
async function select(id) {
  const index=await page.evaluate(id=>{
    const bag=dqbPlay.inventory;
    if (!bag.count(id)) bag.add(id,4);
    const move=bag.overflow.findIndex(s=>s.item===id);
    if (move>=0) bag.equipFromBag(move);
    dqbPlay.afterInventoryChange();
    return bag.slots.findIndex(s=>s?.item===id);
  },id);
  assert(index>=0 && index<9, 'Missing quick slot '+id);
  await page.keyboard.press('Digit'+(index+1));
  await page.waitForFunction(id=>dqbPlay.inventory.selectedSlot?.item===id,id);
}
async function equip(id) {
  await page.evaluate(id=>{
    const bag=dqbPlay.inventory;
    if (!bag.count(id)) bag.add(id,1);
    bag.equipment.equip(id);
    dqbPlay.changedGear();
  },id);
  assert.equal((await read()).tool,id);
}
async function act(label, button, expected, at=cell) {
  report.current=label;
  const before=await read(at);
  const offset=await page.evaluate(()=>impactTrace.length);
  if(button==='left')button='middle'; // explicit one-cell harvest, separate from a swing
  await page.mouse.down({button}); await page.mouse.up({button});
  if (report.checks.length===0) {
    // Edge can consume the first mouse down for pointer lock alone.
    await page.waitForTimeout(400);
    if (!(await read(at)).raw && !await page.evaluate(()=>impactTrace.length)) {
      await page.mouse.down({button}); await page.mouse.up({button});
    }
  }
  await page.waitForFunction(([offset,count])=>{
    const rows=impactTrace.slice(offset);
    return rows.length>=count && rows.every(r=>r.peak>0.00001);
  },[offset,expected.length],{timeout:4000});
  await page.waitForTimeout(160);
  const after=await read(at), events=await page.evaluate(i=>impactTrace.slice(i),offset);
  const cues=events.map(e=>e.cue);
  report.checks.push({label,button,before,after,events});
  console.log(label, cues.join(' '), 'peak', events.map(e=>e.peak.toFixed(3)).join(' '));
  assert.deepEqual([...cues].sort(),[...expected].sort(),label);
  for(const e of events) {
    assert.equal(e.context,'running');
    assert(e.gain>0 && e.master>0 && e.bus>0 && e.duration>0 && e.peak>0.00001,JSON.stringify(e));
  }
  if (cues.includes('se_Item')) {
    assert.ok(cues.findIndex(c=>c.startsWith('se_break_'))>=0 && cues.findIndex(c=>c.startsWith('se_break_'))<cues.indexOf('se_item_pickup'),label+' pickup before impact');
    const elapsed=events.find(e=>e.cue==='se_Item').time-events.find(e=>e.cue==='se_item_pickup').time;
    assert(elapsed>.3 && elapsed<2, 'pickup interval '+elapsed);
  }
  return after;
}
async function place(label, item, cue, raw, part=0, at=cell) {
  report.current=label;
  await select(item); await aim(at,true);
  const before=await read(at);
  const after=await act(label,'right',[cue],at);
  assert.deepEqual([after.raw,after.part,after.count],[raw,part,before.count-(raw?1:0)]);
}
async function strike(label,cue,damage,at=cell,from=feet) {
  report.current=label;
  await aim(at,false,from);
  const before=await read(at);
  const after=await act(label,'left',[cue],at);
  assert.deepEqual([after.raw,after.damage],[before.raw,damage]);
}
async function destroy(label,cue,pickup=true,from=feet,stump=0) {
  report.current=label;
  await aim(cell,false,from);
  const after=await act(label,'left',[cue,...(pickup?['se_item_pickup','se_Item']:[])].flat());
  assert.deepEqual([after.raw,after.damage,after.part],[stump?255:0,0,stump]);
  if (!pickup) {
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(()=>impactTrace.at(-1).cue),cue);
  }
}
try {
  await page.goto(url.href);
  await page.locator('#loading').waitFor({state:'hidden',timeout:55000});
  await page.waitForFunction(()=>window.dqbPlay && !dqbPlay.menuOpen && !dqbPlay.inFilm && dqbManager.meshedChunks);
  await page.keyboard.press('Digit1');
  await page.waitForFunction(()=>window.dqbAudio?.status.unlocked);
  report.backend=await page.evaluate(()=>dqbRenderer.backend.isWebGPUBackend?'WebGPU':'WebGL2');
  assert.equal((await read()).tool,0);
  await place('soil',1001,'se_locate_block',2);
  await strike('soil-hit-1','se_hit_soil',2);
  await strike('soil-hit-2','se_hit_soil',4);
  await destroy('soil-break','se_break_soil');
  await place('rock',1007,'se_locate_door',8);
  await strike('rock-denied','se_hit_invincible',0);
  await equip(317);
  await strike('rock-weak-hit','se_hit_stone_L',12);
  await destroy('rock-break','se_break_stone');
  await place('barrel',1253,'se_locate_block',255,53);
  await equip(316);
  await strike('barrel-weak-hit','se_hit_soil_L',6);
  await destroy('barrel-break','se_break_barrel');
  await place('pot',1254,'se_locate_block',255,54);
  await equip(302);
  await strike('pot-hit','se_hit_stone',1);
  await equip(317);
  await destroy('pot-break','se_break_pot');
  await place('grass',1201,'se_locate_grass',255,1);
  await destroy('grass-no-drop','se_break_grass',false);
  await place('sand',1010,'se_locate_block',11);
  await equip(302);
  await strike('sand-hit','se_hit_sand',1);
  await equip(317);
  await destroy('sand-break','se_break_sand');
  await place('copper',1062,'se_locate_door',63);
  await strike('copper-weak-hit','se_hit_stone_L',12);
  await destroy('copper-break','se_break_metal');
  await place('mithril',1068,'se_locate_door',69);
  await equip(302);
  await strike('mithril-hit','se_hit_metal',1);
  await equip(317);
  await strike('mithril-weak-hit-1','se_hit_metal_L',13);
  await strike('mithril-weak-hit-2','se_hit_metal_L',25);
  await destroy('mithril-break','se_break_metal');
  await place('retro',1075,'se_locate_psg',76);
  await destroy('retro-break','se_break_soil');
  await place('sign-no-wall',1263,'se_locate_error',0);
  await place('ore-not-placeable',426,'se_error',0);
  await place('support',1001,'se_locate_block',2);
  await place('torch',1278,'se_locate_fire',255,78,[6,3,5]);
  await destroy('support-children',['se_break_soil','se_break_soil'],true,[8.5,2,5.5]);
  assert.equal((await read([6,3,5])).raw,0);
  await place('tree',1229,'se_locate_grass',255,29);
  await strike('tree-weak-hit','se_hit_soil_L',12);
  await destroy('tree-break','se_break_soil',true,feet,30);
  await destroy('stump-break','se_break_soil');
  await place('shield',1365,'se_locate_shield',255,165);
  await equip(320);
  await strike('shield-hit','se_hit_metal_L',12);
  await destroy('shield-break','se_break_stone');
  await place('creation-stone',1415,'se_locate_block',255,217);
  await strike('unbreakable','se_hit_invincible',0);
  await strike('protected','se_hit_invincible',0,[16,2,15],[16.5,3,16.5]);
  report.audio=await page.evaluate(()=>dqbAudio.status);
  assert.deepEqual(report.audio.missingStreams,[]);
  assert.deepEqual(report.errors,[]);
  report.ok=true;
  delete report.current;
} catch (error) {
  report.error=String(error.stack);
  report.last=await page.evaluate(()=>({hover:dqbPlay.hover, toast:document.body.innerText.slice(-300),
    audio:window.dqbAudio?.status, trace:window.impactTrace.slice(-5), player:dqbPlayer.position})).catch(()=>null);
  console.error(report.current,report.last);
  await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  throw error;
} finally {
  report.starts=report.checks.flatMap(c=>c.events).length;
  report.cues=[...new Set(report.checks.flatMap(c=>c.events.map(e=>e.cue)))];
  writeFileSync(join(out,'impacts.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
