// Isolated chapter-2 fixture. Seed the observer with a bucket and rod, then
// place them on real dry terrain beside each water source. All item changes,
// casting, catching, confirmation and saves must flow through game input.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {closeEdge} from './close-edge.mjs';
import {blockDevReload} from './plant-banner.mjs';

const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const out=process.env.DQB_QA_OUT??'/tmp/dqb-w25/water';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:810}});
await blockDevReload(page,base);
const log={browser:browser.version(),base,errors:[],steps:[],catches:[],warnings:[]};
page.on('console',m=>{
  if(['error','warning'].includes(m.type())&&log.warnings.length<10)log.warnings.push(m.text().slice(0,350));
});
page.on('pageerror',e=>log.errors.push(e.message));
page.on('response',r=>{
  if(r.status()>=400&&!r.url().endsWith('favicon.ico'))log.errors.push(r.url());
  if(/assets\/index-.*\.js$/.test(r.url()))log.bundle=r.url().split('/').at(-1);
});
const wait=(fn,arg,timeout=8000)=>page.waitForFunction(fn,arg,{timeout});
const key=k=>page.keyboard.press(k);
const snap=name=>page.screenshot({path:join(out,name+'.png')});
const ready=async()=>{
  await page.locator('#loading').waitFor({state:'hidden',timeout:54000});
  await wait(()=>window.dqbPlay&&!dqbPlay.menuOpen&&dqbPlayer.grounded);
};
const state=async tag=>{
  const r=await page.evaluate(tag=>{
    const g=dqbPlay,p=dqbPlayer,b=g.inventory,world=dqbWorld.chapterMap;
    const x=Math.floor(p.position.x),z=Math.floor(p.position.z),y=Math.floor(p.position.y);
    const counts=Object.fromEntries([...b.slots,...b.overflow].filter(Boolean).map(s=>[s.item,b.count(s.item)]));
    return {tag,pos:p.position.toArray(),camera:dqbCamera.position.toArray(),mode:p.mode,level:g.options.levelName,
      area:world.map.flags[(x>>4)+(z>>4)*world.map.width],seed:world.seed,
      ground:dqbStore.getBlock(x,y-1,z),water:g.waterNearby(),selected:b.selectedSlot?.item,
      columnReady:dqbManager.columnReady(x>>4,z>>4),cameraReady:dqbManager.columnReady(dqbCamera.position.x>>4,dqbCamera.position.z>>4),
      prompt:g.promptText,fishing:g.fishing??null,counts};
  },tag);
  log.steps.push(r);console.log(JSON.stringify(r));return r;
};
async function select(item){
  const slot=await page.evaluate(id=>dqbPlay.inventory.slots.findIndex(s=>s?.item===id),item);
  assert.ok(slot>=0&&slot<9,'missing hotbar item '+item);
  await key(String(slot+1));
  await wait(id=>dqbPlay.inventory.selectedSlot?.item===id,item);
}
async function shore(x,y,z,yaw,water){
  await page.evaluate(({x,y,z,yaw,water})=>{
    dqbManager.warmup(x,z,98);
    dqbPlayer.teleport(x+.5,y,z+.5);
    dqbPlayer.yaw=yaw;
    dqbPlayer.pitch=water===1?-.48:-.53;
  },{x,y,z,yaw,water});
  await wait(()=>dqbPlayer.grounded&&!dqbManager.pendingLoadChunks&&!dqbManager.queuedJobs&&!dqbManager.activeJobs);
  await page.waitForTimeout(350);
  await select(31);
  await wait(()=>dqbPlay.promptText.includes('木桶'));
  const r=await state(water===1?'sea':'pond');
  assert.equal(r.mode,'walk');assert.equal(r.seed,12345);assert.equal(r.area,1);
  assert.deepEqual(r.pos,[x+.5,y,z+.5]);
  assert.equal(r.water,water);
  assert.ok(r.ground&&r.ground!==255&&![61,80,120].includes(r.ground));
  await snap(r.tag);
  return r;
}
async function catchOne(pool,options){
  await select(32);
  await wait(()=>dqbPlay.promptText.includes('抛出鱼竿'));
  const before=await state('rod '+pool);
  await key('e');
  await wait(()=>dqbPlay.fishing?.wait>0);
  const casting=await state('cast '+pool);
  assert.equal(casting.fishing.pool,pool);
  assert.ok(casting.fishing.wait<=10&&casting.fishing.window===1);
  await snap('cast-'+pool);
  await wait(()=>dqbPlay.fishing?.wait<=0&&dqbPlay.promptText.includes('咬钩了'),null,15500);
  await key('e');
  await wait(()=>!dqbPlay.fishing);
  const after=await state('reel '+pool);
  const gain=Object.keys(after.counts).filter(id=>after.counts[id]>(before.counts[id]??0)).map(Number);
  assert.equal(gain.length,1);const item=gain[0];
  assert.ok(options.includes(item),'not in pool '+pool+': '+item);
  assert.equal(after.counts[item],(before.counts[item]??0)+1);
  assert.equal(after.counts[32],1);assert.equal(after.counts[31],1);
  log.catches.push({pool,item});await snap('reel-'+pool);
}
try{
  await page.goto(new URL('?chapter=2&level=stage02_01_town&lang=zh&qa=1&field=1&seed=12345&video=off'+(process.env.DQB_WEBGL?'&webgl=1':''),base).href);
  await ready();
  await page.evaluate(()=>{
    const g=dqbPlay;
    for(const id of [31,32])if(!g.inventory.count(id))g.inventory.add(id,1);
    g.afterInventoryChange();
  });
  const pond=await shore(868,3,646,Math.PI,2);
  await key('e');
  await page.locator('[data-key="water-481"]').waitFor({timeout:3500});
  await snap('bucket-options');
  await page.locator('[data-key="water-481"]').click();
  await wait(n=>dqbPlay.inventory.count(481)===n,(pond.counts[481]??0)+1);
  assert.equal((await state('fresh bucket')).counts[31],1);
  await catchOne(11,[438,490,547,712]);
  // Aim across the shore, keeping both cliffs and the sea plane in view.
  const sea=await shore(913,5,512,1.25,1);
  await key('e');
  await wait(n=>dqbPlay.inventory.count(1112)===n,(sea.counts[1112]??0)+1);
  assert.equal((await state('sea bucket')).counts[31],1);
  await catchOne(10,[490,438,1437,712]);
  const final=await state('before reload');
  await page.reload();await ready();
  const after=await state('after reload');
  assert.deepEqual(after.counts,final.counts);
  assert.equal(after.fishing,null);
  assert.deepEqual(log.errors,[]);log.ok=true;
}catch(e){
  log.errors.push(String(e));console.error(e);
  await state('failure').catch(()=>{});await snap('failure').catch(()=>{});
}finally{
  writeFileSync(join(out,'water.json'),JSON.stringify(log,null,2));
  await closeEdge(browser,log.ok);
}
process.exit(log.ok?0:1);
