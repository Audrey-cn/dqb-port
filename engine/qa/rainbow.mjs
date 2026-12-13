// A fresh profile with only item 37 and the chapter four prerequisite pre-set.
// Use real inventory, travel, confirmation and scene controls in Edge.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {closeEdge} from './close-edge.mjs';
import {blockDevReload} from './plant-banner.mjs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-w25/rainbow';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
 headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:810}});
await blockDevReload(page,base);
const report={browser:browser.version(),base,errors:[],rows:[]};
page.on('pageerror',e=>{console.warn(String(e));report.errors.push(e.message);});
page.on('response',r=>{
 if(r.status()>=400&&!r.url().endsWith('favicon.ico'))report.errors.push(r.url());
 if(/assets\/index-.*\.js$/.test(r.url()))report.bundle=r.url().split('/').at(-1);
});
const wait=(fn,arg,timeout=25000)=>page.waitForFunction(fn,arg,{timeout});
const key=k=>page.keyboard.press(k);
const snap=name=>page.screenshot({path:join(out,name+'.png')});
const open=async(chapter,seed)=>{
 await page.goto(new URL('?chapter='+chapter+'&lang=zh&qa=1&field=1&video=off&seed='+seed+(process.env.DQB_WEBGL?'&webgl=1':''),base).href);
 await page.locator('#loading').waitFor({state:'hidden',timeout:65000});
 await wait(()=>!!window.dqbPlay);
 for(let i=0;i<12;i++){
   await wait(()=>dqbPlay.inFilm || !dqbPlay.menuOpen);
   const film=await page.evaluate(()=>dqbPlay.inFilm);
   if(!film)break;
   await key('Escape');await page.waitForTimeout(320);
 }
 await wait(()=>!dqbPlay.menuOpen && !dqbPlay.fade.active);
 return page.evaluate(()=>{
   const g=dqbPlay,m=g.options.chapterMap;
   return {chapter:g.options.chapter,level:g.options.levelName,world:g.options.worldId,seed:m?.seed,
     coords:dqbPlayer.position.toArray(),sites:m?.sites.length,markers:g.options.bgMarkers.length,
     town:m?.site(g.chapterDefinition.townLevel)?.id,fingerprint:m?.sites.map(s=>[s.id,s.origin.x,s.origin.z,s.turn]).flat().reduce((a,b)=>(Math.imul(31,a)+b)>>>0,17),
     start:g.chapterDefinition.startLevel,step:g.tutorial};
 });
};
const state=async label=>{
 const r=await page.evaluate(label=>{
   const g=dqbPlay;
   return {label,site:g.activeSite?.id,seed:g.options.chapterMap.seed,count:g.inventory.count(37),
     flags:g.claimed.has('rainbow:arrival'),line:g.dialogue?.event?.pages[g.dialogue.index]?.id,
     position:dqbPlayer.position.toArray()};
 },label);console.log(r);report.rows.push(r);return r;
};
async function ask(number){
 await key('t');await page.locator('[data-key="rainbow"]').click();
 await wait(n=>dqbPlay.dialogue?.event?.pages[0].id===n,number,4000);
 await page.waitForTimeout(480);
}
async function confirm(){
 for(let i=0;i<3;i++){
   if(!await page.evaluate(()=>!!dqbPlay.dialogue?.event?.pages[0]?.choice))break;
   await key('y');await page.waitForTimeout(220);
 }
 await wait(()=>!dqbPlay.travelling);
}
try {
 await open(4,12345);
 await page.evaluate(()=>{const g=dqbPlay;g.inventory.add(37,1);g.afterInventoryChange();});
 await key('t');await page.locator('[data-key="rainbow"]').click();await page.waitForTimeout(400);
 assert.equal(await page.evaluate(()=>!!dqbPlay.dialogue),false);
 const from=await state('locked');
 await page.evaluate(()=>{dqbPlay.questPhases.set(127,'completed');dqbPlay.questPhases.set(125,'active');});
 await ask(3452);await snap('confirm');await key('n');await wait(()=>!dqbPlay.dialogue);
 assert.deepEqual((await state('cancel')).position,from.position);
 await ask(3452);await confirm();
 await wait(()=>dqbPlay.dialogue?.event?.pages[0].id===2051);
 const a=await state('arrival');assert.equal(a.site,606);assert.equal(a.count,1);assert.equal(a.flags,true);
 await page.waitForTimeout(2820);await snap('arrival');
 const ids=new Set();
 for(let i=0;i<16;i++){
   const id=await page.evaluate(()=>dqbPlay.dialogue?.event?.pages[dqbPlay.dialogue.index]?.id);
   if(!id)break;
   ids.add(id);await key('e');await page.waitForTimeout(160);
 }
 assert.deepEqual([...ids],[2051,2052,2054,2056]);report.pages=[...ids];
 await wait(()=>!dqbPlay.menuOpen);
 await page.reload();await wait(()=>window.dqbPlay&&!dqbPlay.menuOpen);
 assert.equal((await state('reload')).site,606);
 await ask(3453);await confirm();
 const b=await state('return');assert.equal(b.site,600);assert.equal(b.count,1);
 await ask(3452);await confirm();
 const c=await state('repeat');assert.equal(c.site,606);assert.equal(c.count,1);
 assert.ok(!c.line);
 await page.evaluate(()=>{dqbPlay.claimed.add('defeated:120');});
 await key('t');await page.locator('[data-key="rainbow"]').click();await page.waitForTimeout(360);
 assert.equal(await page.evaluate(()=>!!dqbPlay.dialogue),false);
 assert.equal((await state('won')).site,606);assert.deepEqual(report.errors,[]);report.ok=true;
}catch(e){
 console.error(e);report.errors.push(String(e));await state('failure').catch(()=>{});await snap('failure').catch(()=>{});
}finally{
 writeFileSync(join(out,'rainbow.json'),JSON.stringify(report,null,2));await closeEdge(browser,report.ok);
}
process.exit(report.ok?0:1);
