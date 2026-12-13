import {closeEdge} from './close-edge.mjs';
// Regression for a v4 checkpoint outside the tutorial cell door, followed by real inputs.
// Position/inventory are fixtures in a private profile. Do not set the destination position or trigger.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-door';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
 headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:810}});
if(base.includes(':5196'))await page.routeWebSocket(/127\.0\.0\.1:5196/,()=>{});
const log={browser:browser.version(),input:process.argv.includes('--manual')?'e':'forward',errors:[],steps:[]};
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
const listen=process.argv.includes('--listen');
async function readScene(id){
 if(!listen)return key('Escape');
 const lines=[],limit=Date.now()+75000;
 while(Date.now()<limit) {
   const step=await page.evaluate(()=>({scene:dqbPlay.scenePlayer?.script.id,line:dqbPlay.scenePlayer?.currentStep?.line?.id,
     attached:dqbPlay.qaCutsceneState.bgAttachment}));
   if(step.scene!==id)break;
   if(step.line){
     if(lines.at(-1)!==step.line) lines.push(step.line);
     if(step.attached)log.attachment=step.attached;
     await key('e');
   }
   await pause(155);
 }
 log['scene'+id]=lines;console.log('played',id,lines);
 assert.ok(lines.length>=2);
 assert.equal(lines[0],id===14168?14171:14201);
 if(id===14168)assert.equal(lines.at(-1),14190);
 else {
   assert.ok(lines.includes(14221));
   assert.equal(log.attachment?.kind,'model');
   assert.equal(log.attachment.id,205);
 }
}
const state=async label=>{
 const row=await page.evaluate(label=>{
   const p=dqbPlay,d=p.doors.get('5,18,8'),pos=dqbPlayer.position;
   return {label,step:p.tutorial,scene:p.scenePlayer?.script.id,open:d?.open,lock:d&&!!p.lockFor(d.owner),
    pos:pos.toArray(),mode:dqbPlayer.mode,yaw:dqbPlayer.yaw,auto:dqbPlayer.autoClimb,soil:p.inventory.count(1001),
    flag:p.inventory.count(1403),hp:p.playerHp,marker:p.tutorialGuide?.root.position.toArray(),
    prompt:p.promptText,text:document.querySelector('.target-line')?.textContent,
    distance:+Math.hypot(pos.x-5.5,pos.z-7.5,pos.y-18).toFixed(3)};
 },label);
 console.log(JSON.stringify(row));log.steps.push(row);return row;
};
try {
 await page.goto(new URL('?chapter=1&lang=zh&qa=1&video=off'+(process.env.DQB_WEBGL?'&webgl=1':''),base).href);
 await ready();
 await scene(1);await key('Escape');await scene(14011);await pause(250);await key('Escape');
 await wait(()=>window.dqbPlay?.tutorial===14051&&!dqbPlay.inFilm);
 log.fixture=await page.evaluate(()=>{
   const p=dqbPlay;
   p.tutorial=14168;p.playerHp=30;
   for(const [id,n] of [[406,6],[1001,4],[310,1]])p.inventory.add(id,n);
   p.inventory.equipment?.equip(310);p.selectTutorialItem(1001);
   dqbPlayer.teleport(5.5,18,10.35);dqbPlayer.yaw=0;dqbPlayer.pitch=-.36;
   return {saved:p.saveNow('manual'),markers:p.options.bgMarkers.filter(m=>m.kind==='npc')};
 });
 assert.ok(log.fixture.saved);await page.reload();await ready();await pause(300);
 const initial=await state('old checkpoint');
 assert.equal(initial.step,14168);assert.equal(initial.open,false);
 assert.equal(initial.lock,false);assert.equal(initial.soil,4);
 await page.screenshot({path:join(out,'door.png')});
 if(log.input==='e'){
   await key('e');await pause(250);
   assert.equal((await state('manual')).open,true);
 }
 await page.keyboard.down('w');
 try {await wait(()=>dqbPlay.inFilm,null,1050).catch(()=>{});} finally {await page.keyboard.up('w');}
 const gate=await state('walked');
 assert.equal(gate.open,true,'door #71 did not open with forward input');
 assert.equal(gate.scene,14168,'walk did not reach marker 7');
 assert.ok(gate.distance<=1.2);assert.equal(gate.soil,4);
 await wait(()=>dqbPlay.scenePlayer?.currentStep?.line?.id===14171);
 assert.equal(await page.evaluate(()=>dqbPlay.fade.opacity),1);
 await readScene(14168);await scene(14201);
 const outside=await state('stage intro');assert.deepEqual(outside.pos,[16.5,18,4.5]);assert.equal(outside.hp,50);
 await readScene(14201);await wait(()=>!dqbPlay.inFilm);await pause(200);
 const result=await state('outside');assert.equal(result.flag,1);assert.equal(result.step,0);
 await key('b');await pause(150);await page.reload();await ready();await pause(250);
 const restored=await state('reload');assert.equal(restored.flag,1);assert.equal(restored.step,0);
 assert.match(restored.prompt,/E.*据点/);
 await key('e');await page.waitForURL(/level=stage01_01_town/);await ready();await pause(300);
 const arrived=await state('town');assert.equal(arrived.flag,1);
 assert.match(arrived.prompt,/插下希望旗帜|台座/);
 assert.deepEqual(log.errors,[]);log.ok=true;
}finally{
 writeFileSync(join(out,'door.json'),JSON.stringify(log,null,2));
 await closeEdge(browser,log.ok);
}
setTimeout(()=>process.exit(),1000).unref();
