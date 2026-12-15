// Deterministic QA in a fresh profile. Only place the test observer and
// supply stacks for storage/food. Aim, E, UI, rewards, saves and travel are live.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {closeEdge} from './close-edge.mjs';
import {blockDevReload} from './plant-banner.mjs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-w25/actions';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
 headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:810}});
await blockDevReload(page,base);
const log={browser:browser.version(),base,errors:[],steps:[]};
page.on('pageerror',e=>{console.warn(String(e));log.errors.push(e.message);});
page.on('response',r=>{
 if(r.status()>=400&&!r.url().endsWith('favicon.ico'))log.errors.push(r.url());
 if(/assets\/index-.*\.js$/.test(r.url()))log.bundle=r.url().split('/').at(-1);
});
page.setDefaultTimeout(8000);
const wait=(fn,arg,timeout=8500)=>page.waitForFunction(fn,arg,{timeout});
const key=k=>page.keyboard.press(k);
const snap=name=>page.screenshot({path:join(out,name+'.png')});
const ready=async()=>{
 await page.locator('#loading').waitFor({state:'hidden',timeout:50000});
 await wait(()=>window.dqbPlay&&!dqbPlay.menuOpen&&dqbPlayer.grounded);
};
const open=async(c,l)=>{
 await page.goto(new URL('?chapter='+c+'&level='+l+'&lang=zh&qa=1&field=1&seed=12345&video=off',base).href);
 await ready();assert.equal(await page.evaluate(()=>dqbPlay.options.levelName),l);
};
const record=async tag=>{
 const data=await page.evaluate(tag=>{
  const g=dqbPlay;
  return {tag,location:g.options.levelName,prompt:g.promptText,seed:g.options.chapterMap?.seed,life:g.inventory.count(13),
    stash:[...g.storage.values()].map(b=>b.count(438)),wood:g.inventory.count(438),food:g.survival.fullness,
    day:g.options.clock.day,visited:[...g.visited],position:dqbPlayer.position.toArray(),wild:g.stream?.wilderness.size,
    target:g.waypoint?.level};
 },tag);console.log(JSON.stringify(data));log.steps.push(data);return data;
};
async function face(id){
 const result=await page.evaluate(async id=>{
  const g=dqbPlay,p=dqbPlayer;
  const m=g.localMarkers.find(x=>x.kind==='bgpart'&&x.id===id);
  if(!m)return 'missing '+id;
  const owner=g.partAtCell.at(m.x,m.y,m.z);
  for(const dst of owner.cells){
   for(const [a,b] of [[1,0],[0,1],[-1,0],[0,-1],[1,1],[1,-1],[-1,-1],[-1,1]]){
    const x=dst.x+a,z=dst.z+b,y=m.y;
    if(g.partAtCell.at(x,y,z)||dqbStore.getBlock(x,y,z)||dqbStore.getBlock(x,y+1,z)||
       !dqbStore.isSolidAt(x,y-1,z,g.options.blockTable))continue;
    p.teleport(x+.5,y,z+.5);
    p.yaw=Math.atan2(a,b);
    p.pitch=Math.atan2(.42-g.options.config.eyeHeight,Math.hypot(a,b));
    await new Promise(r=>setTimeout(r,130));
    const h=g.hover;
    if(h&&g.partAtCell.at(h.x,h.y,h.z)?.key===owner.key)return 'ok';
   }
  }
  return 'no face '+id;
 },id);
 assert.equal(result,'ok');await record('face '+id);
}
try{
 const entry='stage01_01_contents01';
 await open(1,entry);
 await face(215);await snap('treasure');await key('e');
 await wait(()=>dqbPlay.inventory.count(13)===1);
 await key('e');await page.waitForTimeout(200);
 assert.equal((await record('opened twice')).life,1);
 await page.reload();await ready();await face(215);await key('e');await page.waitForTimeout(180);
 assert.equal((await record('reloaded')).life,1);
 await key('t');
 await page.locator('[data-key="stage01_01_town"]').click();
 await wait(()=>dqbPlay.waypoint?.id===38);
 const before=await record('marked');assert.equal(before.location,entry);
 await key('m');await page.locator('.field-map[open]').waitFor();await snap('marked');
 await key('Escape');
 await page.evaluate(()=>{
   const site=dqbWorld.chapterMap.site('stage01_01_town'),p=site.spawn;
   dqbManager.warmup(p.x,p.z,98);
   dqbPlayer.teleport(p.x,p.y,p.z);
 });
 await wait(()=>dqbPlay.options.levelName==='stage01_01_town'&&!dqbPlay.waypoint);
 await record('arrived');
 await page.mouse.move(720,405);
 const soil=await page.evaluate(async()=>{
   const g=dqbPlay,p=dqbPlayer,site=g.activeSite;
   g.inventory.add(29,1);g.afterInventoryChange();
   const empty=(x,y,z)=>!dqbStore.getBlock(x,y,z)&&!g.partAtCell.at(x,y,z);
   for(let dx=2;dx<29;dx++)for(let dz=2;dz<27;dz++){
     const w=site.toWorld(dx+.5,2,dz+.5);
     const x=Math.floor(w.x),z=Math.floor(w.z),y=w.y-1;
     const original=dqbStore.getBlock(x,y,z);
     if(![2,3,4,6,7,81,82].includes(original)||!dqbStore.isSolidAt(x,y,z+2,g.options.blockTable))continue;
     if(![0,1,2].every(d=>empty(x,y+1,z+d)&&empty(x,y+2,z+d)))continue;
     p.teleport(x+.5,y+1,z+2.5);p.yaw=0;p.pitch=-Math.atan2(g.options.config.eyeHeight,2);
     await new Promise(r=>setTimeout(r,130));
     if(g.hover?.x===x&&g.hover.y===y&&g.hover.z===z&&g.hover.ny===1)
       return {x,y,z,original,slot:g.inventory.slots.findIndex(s=>s?.item===29)};
   }
 });
 assert.ok(soil&&soil.slot>=0);
 await key(String(soil.slot+1));
 await wait(()=>dqbPlay.inventory.selectedSlot?.item===29);
 // The first canvas click after a menu may be used to acquire pointer lock.
 for(let i=0;i<2;i++){
   console.log('till',soil,await page.evaluate(()=>[!!document.pointerLockElement,dqbPlay.hover,dqbPlay.inventory.selectedSlot]));
   await page.mouse.click(720,405,{button:'right'});
   if(await wait(({x,y,z})=>dqbStore.getBlock(x,y,z)===5,soil,800).then(()=>true,()=>false))break;
 }
 await wait(({x,y,z})=>dqbStore.getBlock(x,y,z)===5,soil,1200);
 log.tilled=soil;
 await snap('farm');
 await page.reload();await ready();
 assert.equal(await page.evaluate(({x,y,z})=>dqbStore.getBlock(x,y,z),soil),5);
 assert.equal(await page.evaluate(()=>dqbPlay.inventory.count(29)),1);
 log.tilled.reload=true;
 const url=page.url();
 await key('t');await page.locator('[data-key="'+entry+'"]').click();
 await wait(level=>!dqbPlay.travelling&&dqbPlay.options.levelName===level,entry,24000);
 assert.equal(url,page.url());assert.equal((await record('returned')).life,1);
 await open(2,'stage02_02_roof01');
 await page.evaluate(()=>{
   const g=dqbPlay;g.inventory.add(438,7);g.inventory.add(102,1);
   g.survival.fullness=3000;g.afterInventoryChange();
 });
 await face(210);await key('e');
 await page.locator('[data-key="store-438-7"]').click();await snap('stored');
 await key('Escape');
 assert.equal((await record('stored')).wood,0);
 await page.reload();await ready();await face(210);await key('e');
 await page.locator('[data-key="take-438-7"]').click();
 await key('Escape');assert.equal((await record('withdrawn')).wood,7);
 await face(98);const d=await record('rest');await key('e');
 await wait(day=>dqbPlay.options.clock.day===day+1,d.day);
 const slot=await page.evaluate(()=>dqbPlay.inventory.slots.findIndex(s=>s?.item===102));
 assert.ok(slot>=0);await key(String(slot+1));await key('i');await page.waitForTimeout(300);await snap('meal');
 await page.getByText('食用',{exact:true}).first().click();
 await wait(()=>!dqbPlay.inventory.count(102));
 const eaten=await record('ate');assert.ok(eaten.food>4800);
 assert.deepEqual(log.errors,[]);log.ok=true;
}catch(e){
 log.errors.push(String(e));console.error(e);await record('failure').catch(()=>{});await snap('failure').catch(()=>{});
}finally{
 writeFileSync(join(out,'actions.json'),JSON.stringify(log,null,2));await closeEdge(browser,log.ok);
}
process.exit(log.ok?0:1);
