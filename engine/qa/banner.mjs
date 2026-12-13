import {closeEdge} from './close-edge.mjs';
// Start in a clean profile. After leaving the tutorial this exercises the entire
// town approach and first meeting through normal controls (no writes to the VM).
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-banner';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
 headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:810}});
if(base.includes(':5196'))await page.routeWebSocket(/127\.0\.0\.1:5196/,()=>{});
const log={browser:browser.version(),input:process.argv.includes('--restore')?'restore':'watch',errors:[],steps:[]};
page.on('pageerror',e=>log.errors.push(e.message));
page.on('response',r=>{
 if(r.status()>=400&&!r.url().endsWith('favicon.ico'))log.errors.push(r.url());
 if(/assets\/index-.*\.js$/.test(r.url()))log.bundle=r.url().split('/').at(-1);
});
const wait=(fn,arg,timeout=7000)=>page.waitForFunction(fn,arg,{timeout});
const pause=t=>page.waitForTimeout(t);
const key=k=>page.keyboard.press(k);
const ready=async()=>{await page.locator('#loading').waitFor({state:'hidden',timeout:45000});
 await wait(()=>window.dqbPlay&&window.dqbPlayer&&window.dqbStore);};
const scene=id=>wait(id=>window.dqbPlay?.scenePlayer?.script?.id===id,id,16000);

const shot=async label=>{
 const entry=await page.evaluate(label=>{
   const p=dqbPlay,d=p.dialogue,c=p.townCeremony,meshes=[];
   for(const root of p.bgRenderer.flagRoots) root.traverseVisible(m=>{if(m.isMesh)meshes.push(m.geometry.index.count);});
   return {label,pos:dqbPlayer.position.toArray(),yaw:dqbPlayer.yaw,flag:p.inventory.count(1403),prompt:p.promptText,
    meshes,phase:c?.phase,step:c?.currentLine?.id,line:d?.index,npc:d?.npc?.townNpcKey,
    pippas:p.cast.npcs.filter(n=>n.townNpcKey===10005).length,quest:p.qaChapterQuests().find(q=>q.id===1)?.phase,
    pillar:p.fx?.pillarActive,music:dqbAudio?.status.bgmCue,role:dqbAudio?.status.bgmBindingRole,
    input:p.menuOpen,claimed:[...p.claimed],pose:p.cinematicPose};
 },label);
 log.steps.push(entry);console.log(JSON.stringify(entry));await page.screenshot({path:join(out,label+'.png')});return entry;
};
const reload=async()=>{await page.reload();await ready();await key('Shift');await pause(350);};
const next=async(predicate,arg)=>{
 for(let i=0;i<3;i++){
  await key('e');await pause(180);if(await page.evaluate(predicate,arg))return;
 }
 await wait(predicate,arg,2500);
};
try{
 await page.goto(new URL('?chapter=1&lang=zh&qa=1&video=off'+(process.env.DQB_WEBGL?'&webgl=1':''),base).href);
 await ready();await scene(1);await key('Escape');await scene(14011);await pause(180);await key('Escape');
 await wait(()=>dqbPlay.tutorial===14051&&!dqbPlay.inFilm);
 await key('k');await scene(14201);await key('Escape');
 await wait(()=>dqbPlay.outsideRoute&&!dqbPlay.inFilm);await key('e');
 await page.waitForURL(/level=stage01_01_town/);await ready();await key('Shift');await pause(600);
 const start=await shot('arrival');
 assert.equal(start.quest,'locked');assert.equal(start.flag,1);assert.equal(start.pippas,0);
 assert.equal(start.role,'_FieldDaytimeBGM');
 if(log.input==='restore'){
   // Select the actual granted item. Using it away from the pedestal
   // cannot turn it into a placed prop or spend it.
   const slot=await page.evaluate(()=>dqbPlay.inventory.slots.findIndex(s=>s?.item===1403));
   assert.ok(slot>=0);await key('Digit'+(slot+1));await pause(140);
   await page.mouse.click(720,405,{button:'right'});await pause(160);
   assert.equal(await page.evaluate(()=>dqbPlay.inventory.count(1403)),1);
 }
 assert.equal(start.pillar,true);assert.deepEqual(start.meshes,[2316]);
 await page.keyboard.down('w');
 try{await wait(()=>dqbPlay.promptText.startsWith('E　插下'),null,5500);}finally{await page.keyboard.up('w');}
 const approach=await shot('pedestal');assert.equal(approach.flag,1);
 if(log.input==='restore') await page.mouse.click(720,405,{button:'right'});
 else await key('e');
 await wait(()=>dqbPlay.townCeremony?.phase==='pillar');
 if(log.input==='restore') {
   await reload();await wait(()=>dqbPlay.townCeremony?.phase==='pillar');
   assert.equal((await shot('restart')).flag,0);
 }
 await pause(1480);
 const show=await shot('ceremony');assert.equal(show.flag,0);assert.deepEqual(show.meshes,[2316]);assert.equal(show.quest,'locked');
 await wait(()=>dqbPlay.townCeremony?.phase==='reveal');await pause(1270);
 const town=await shot('founded');assert.deepEqual(town.meshes,[732,2514]);assert.equal(town.role,'_TownDaytimeBGM');assert.notEqual(town.music,start.music);assert.ok(town.music && start.music);
 await wait(()=>dqbPlay.townCeremony?.currentLine?.id===5000);await pause(700);
 const first=await shot('light');assert.equal(first.pippas,0);
 if(log.input==='restore'){
   await reload();assert.equal((await shot('resume')).step,5000);await key('Escape');
 }else{
   await next(()=>dqbPlay.townCeremony?.currentLine?.id===5001);
   await next(()=>!dqbPlay.townCeremony?.currentLine);
 }
 await wait(()=>dqbPlay.dialogue?.npc.townNpcKey===10005);await pause(550);
 const met=await shot('arrival-dialogue');assert.equal(met.pippas,1);assert.equal(met.quest,'locked');
 if(log.input==='restore')await reload();
 for(let i=0;i<3;i++){
   assert.equal(await page.evaluate(()=>dqbPlay.dialogue?.index),i);
   await next(index=>dqbPlay.dialogue?.index!==index,i);
 }
 await key('b');await pause(300);await reload();
 const final=await shot('saved');
 assert.equal(final.quest,'available');assert.equal(final.pippas,1);assert.equal(final.input,false);
 assert.equal(final.pillar,false);assert.equal(final.flag,0);assert.deepEqual(final.meshes,[732,2514]);
 assert.deepEqual(log.errors,[]);log.ok=true;
}catch(e){await shot('failure').catch(()=>{});throw e;}
finally{writeFileSync(join(out,'banner.json'),JSON.stringify(log,null,2));await closeEdge(browser,log.ok);}
setTimeout(()=>process.exit(),1000).unref();
