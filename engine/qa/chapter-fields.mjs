// Isolated Edge context. Opens each real chapter, skips intro films through the UI,
// reads map metadata, saves via B and resumes with a different requested seed.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {closeEdge} from './close-edge.mjs';
import {blockDevReload} from './plant-banner.mjs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-w25/fields';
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
try{
 for(const c of [1,2,3,4,5]){
   const a=await open(c,12345);console.log(JSON.stringify(a));report.rows.push(a);
   assert.equal(a.world,'real:field:v1:'+c);assert.equal(a.seed,12345);assert.equal(a.level,a.start);
   assert.ok(a.town&&a.sites>=35);
   if(c===1)assert.equal(a.step,14051);
   await key('m');await page.locator('.field-map[open]').waitFor({timeout:4000});
   await page.getByRole('button',{name:'定位'}).click();
   await snap('map'+c);
   await key('Escape');await wait(()=>!dqbPlay.menuOpen);
   await key('b');await wait(world=>Object.keys(localStorage).some(k=>k.endsWith(world)),a.world);
   await snap('entry'+c);
   const b=await open(c,77);
   assert.equal(a.seed,b.seed);assert.equal(a.fingerprint,b.fingerprint);
   assert.equal(b.level,a.level);assert.equal(b.step,a.step);
   assert.ok(Math.hypot(...a.coords.map((v,i)=>v-b.coords[i]))<.1);
   a.reload=true;
 }
 assert.deepEqual(report.errors,[]);report.ok=true;
}catch(e){
 console.error(e);report.errors.push(String(e));await snap('failure').catch(()=>{});
}finally{
 writeFileSync(join(out,'fields.json'),JSON.stringify(report,null,2));
 await closeEdge(browser,report.ok);
}
process.exit(report.ok?0:1);
