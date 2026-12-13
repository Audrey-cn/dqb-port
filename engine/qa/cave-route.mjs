import {closeEdge} from './close-edge.mjs';
import {walkToTown} from './field-town.mjs';
// Full new-game control replay. Only the view angles are assigned by QA.
// Movement uses keyboard events, crafting uses E and all edits use mouse buttons.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-cave-route';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const field=!!process.env.DQB_FIELD;
export async function caveRoute({browser,page}){
let offset;
function world(x,y,z){
 if(!offset)return [x,y,z];
 const [a,b,c]=offset;
 return [a+z,b+y,c-x];
}
function cell(x,y,z){return world(x+.5,y,z+.5).map(Math.floor);}
if(base.includes(':5196'))await page.routeWebSocket(/127\.0\.0\.1:5196/,()=>{});
const log={browser:browser.version(),base,errors:[],steps:[],scenes:[],edits:[]};
page.on('pageerror',e=>{console.error(e);log.errors.push(e.message)});
if(field)page.on('console',m=>{
 if(['warning','error'].includes(m.type())&&/palette unavailable|Shader Error|Shader Compilation|Invalid ShaderModule|GPUValidationError|WGSL parsing error/i.test(m.text())){
   log.errors.push(m.text().slice(0,400));console.error(log.errors.at(-1));
 }
});
page.on('response',r=>{
 if(r.status()>=400&&!r.url().endsWith('favicon.ico'))log.errors.push(r.url());
 if(/assets\/index-.*\.js$/.test(r.url()))log.bundle=r.url().split('/').at(-1);
});
const wait=(fn,arg,timeout=5000)=>page.waitForFunction(fn,arg,{timeout});
const key=k=>page.keyboard.press(k);
const snap=name=>page.screenshot({path:join(out,name+'.png')});
const state=async label=>{
 const row=await page.evaluate(label=>{
   const g=dqbPlay,p=dqbPlayer,b=g.inventory,h=g.hover;
   return {label,step:g.tutorial,scene:g.scenePlayer?.script.id,open:[...g.doors.values()].find(d=>d.owner.target.key===71 &&
     (!g.options.chapterMap||g.options.chapterMap.at(d.owner.x,d.owner.z)?.id===7))?.open,
    pos:p.position.toArray(),mode:p.mode,hp:g.playerHp,walk:g.tutorialWalked,
    petals:b.count(406),salve:b.count(1),branch:b.count(438),club:b.count(310),tool:b.equippedToolId,
    soil:b.count(1001),flag:b.count(1403),hover:h&&[h.x,h.y,h.z,h.nx,h.ny,h.nz],prompt:g.promptText};
 },label);
 console.log(JSON.stringify(row));log.steps.push(row);return row;
};
// Escape only once a cinematic has actually taken control.
async function advance(step){
 for(let i=0;i<8;i++){
   await wait(id=>window.dqbPlay&&(dqbPlay.scenePlayer?.script?.id||
      (dqbPlay.tutorial===id&&!dqbPlay.inFilm&&!dqbPlay.menuOpen)),step,14000);
   const id=await page.evaluate(()=>dqbPlay.scenePlayer?.script?.id);
   if(!id)return state('ready '+step);
   log.scenes.push(id);
   if(id===14168){
     await wait(()=>dqbPlay.scenePlayer?.currentStep?.line?.id===14171);
     assert.equal(await page.evaluate(()=>dqbPlay.fade.opacity),1);
   }
   if(id===14201){
     const intro=await state('surface');
     assert.deepEqual(intro.pos,world(16.5,18,4.5));assert.equal(intro.hp,50);
   }
   await key('Escape');
   await wait(old=>dqbPlay.scenePlayer?.script?.id!==old,id);
 }
 throw Error('did not reach '+step);
}
async function walk(x,y,z,interrupt=false){
 [x,y,z]=world(x,y,z);
 const ok=await page.evaluate(async([x,z])=>{
   const p=dqbPlayer,g=dqbPlay;
   const send=type=>window.dispatchEvent(new KeyboardEvent(type,{key:'w',code:'KeyW',bubbles:true,cancelable:true}));
   const deadline=performance.now()+11000;
   let best=Infinity,progress=performance.now(),held=false;
   try{
     while(performance.now()<deadline){
       if(g.inFilm)return 'scene';
       const dx=p.position.x-x,dz=p.position.z-z,d=Math.hypot(dx,dz);
       if(d<=.075)return 'arrived';
       if(d<best-.01){best=d;progress=performance.now();}
       if(performance.now()-progress>850)return 'stuck';
       p.yaw=Math.atan2(dx,dz);p.pitch=-.36;
       if(!held){send('keydown');held=true;}
       await new Promise(requestAnimationFrame);
     }
     return 'timeout';
   }finally{if(held)send('keyup');}
 },[x,z]);
 await wait(()=>dqbPlayer.grounded||dqbPlay.inFilm);
 const row=await state('walk '+[x,y,z]+' '+ok);
 assert.equal(row.mode,'walk');
 if(ok==='scene'&&interrupt)return row;
 assert.equal(ok,'arrived');
 assert.ok(Math.hypot(row.pos[0]-x,row.pos[2]-z,row.pos[1]-y)<.13);
 return row;
}
async function aim(x,y,z){
 if(!await page.evaluate(()=>!!document.pointerLockElement))await page.mouse.move(720,405);
 await page.evaluate(([x,y,z])=>{
   const p=dqbPlayer,eye=p.cameraPosition(p.position.clone(),1);
   p.yaw=Math.atan2(eye.x-x,eye.z-z);
   p.pitch=Math.atan2(y-eye.y,Math.hypot(x-eye.x,z-eye.z));
 },[x,y,z]);
}
async function bench(){
 await walk(4.5,5,5.5);
 const m=log.markers[10];
 // Aim inside the bench, not the exact grid seam shared with (2,5,5).
 await aim(m.x+(field?.35:1),m.y+.5,m.z+(field?-.0:.35));
 await wait(()=>{const h=dqbPlay.hover;return h&&dqbPlay.partAtCell.at(h.x,h.y,h.z)?.target.key===145;});
 await state('bench');
 await key('e');
}
async function edit(at,place=false){
 if(!place)at=cell(...at);
 const [x,y,z]=at;
 const read=()=>page.evaluate(t=>({id:dqbStore.getBlock(...t),soil:dqbPlay.inventory.count(1001),
   damage:dqbPlay.damage.get(t.join(','))??0}),at);
 const before=await read();
 assert.equal(before.id,place?0:2);
 const button=place?'right':'left';
 const hits=[];
 for(let i=0;i<4;i++){
   await aim(x+.5,y+(place?0:.5),z+.5);
   await wait(({at:[x,y,z],place})=>{
     const h=dqbPlay.hover;
     return h&&h.x===x&&h.z===z&&h.y===y-(place?1:0)&&(!place||h.ny===1);
   },{at,place},1200);
   await page.mouse.down({button});await page.mouse.up({button});
   // A first focus click may only capture the cursor. Count applied hits.
   const old=hits.at(-1)??before;
   const changed=await wait(([t,prev])=>dqbStore.getBlock(...t)!==prev.id||
     (dqbPlay.damage.get(t.join(','))??0)!==prev.damage,[at,old],650).then(()=>true,()=>false);
   if(!changed)continue;
   const result=await read();hits.push(result);
   if(result.id!==before.id)break;
 }
 const after=await read();
 log.edits.push({button,at,before,hits,after});console.log(log.edits.at(-1));
 assert.equal(hits.length,place?1:2);
 if(!place)assert.ok(hits[0].id===2&&hits[0].damage>0&&hits[0].soil===before.soil);
 assert.equal(after.id,place?2:0);
 assert.equal(after.soil,before.soil+(place?-1:1));
}
async function fill(id){
 const {x,y,z}=log.markers[id];
 await edit([x,y,z],true);
 await snap('fill-'+id);
}
try{
 await page.goto(new URL('?chapter=1&lang=zh&qa=1&video=off'+(field?'&field=1&seed=12345':'')+(process.env.DQB_WEBGL?'&webgl=1':''),base).href);
 await page.locator('#loading').waitFor({state:'hidden',timeout:45000});
 await wait(()=>window.dqbPlay&&window.dqbPlayer&&window.dqbStore);
 if(field)offset=await page.evaluate(()=>{
   const s=dqbPlay.options.chapterMap.site('stage01_01_tutorial01');
   if(s.turn!==3) throw Error('unexpected placement');
   const {x,y,z}=s.toWorld(0,0,0);
   return [x,y,z];
 });
 log.offset=offset;
 log.markers=await page.evaluate(()=>Object.fromEntries(dqbPlay.localMarkers.filter(m=>m.kind==='npc').map(m=>[m.id,m])));
 console.log(log.markers);
 const wake=await advance(14051);
 assert.deepEqual(wake.pos,world(16.5,1,15.5));
 assert.equal(wake.soil,0);assert.equal(wake.tool,0);assert.equal(wake.flag,0);
 await walk(16.5,3,5.5);
 await walk(6,5,5.5,true);
 const petals=await advance(14082);
 assert.ok(petals.walk>=20);assert.equal(petals.petals,3);
 await bench();
 assert.equal((await advance(14095)).salve,1);
 await key('e');
 const healed=await advance(14117);
 assert.equal(healed.salve,0);assert.equal(healed.hp,30);
 await walk(6.5,5,5.5,true);
 assert.equal((await advance(14125)).branch,1);
 await bench();
 assert.equal((await advance(14143)).club,1);
 await key('e');
 assert.equal((await advance(14160)).tool,310);
 for(const at of [[2,5,5],[3,5,4],[3,5,9],[4,5,2],[5,5,1]])await edit(at);
 assert.equal((await advance(14168)).soil,5);
 await snap('five-soil');
 await walk(4.5,5,6.5);await walk(26.5,5,6.5);await walk(26.5,3,19.5);
 await fill(5);
 await walk(26.5,10,27.5);await walk(4.5,12,27.5);await walk(4.5,12,24.5);await walk(3.5,12,24.5);
 await fill(6);
 await walk(3.5,18,10.5);
 const gate=await walk(5.5,18,10.5);
 assert.equal(gate.soil,3);assert.equal(gate.open,false);await snap('gate');
 const crossed=await walk(5.5,18,7.5,true);
 assert.equal(crossed.open,true);assert.equal(crossed.scene,14168);
 const done=await advance(0);
 assert.equal(done.hp,50);assert.equal(done.flag,1);assert.equal(done.soil,3);
 assert.deepEqual(log.scenes,[1,14011,14051,14065,14072,14078,14082,14095,14113,14117,14125,14143,14160,14165,14168,14201]);
 if(field)await wait(()=>dqbPlay.fade.opacity<.01);
 await snap('outside');
 if(field)await walkToTown(page,log,out);
 assert.deepEqual(log.errors,[]);log.ok=true;
}catch(e){
 log.errors.push(String(e));console.error(e);
 await state('failure').catch(()=>{});await snap('failure').catch(()=>{});
}finally{
 writeFileSync(join(out,'cave-route.json'),JSON.stringify(log,null,2));
 }
 return log;
}
if(import.meta.main){
 const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
   headless:true,args:['--use-angle=metal','--no-first-run']});
 const page=await browser.newPage({viewport:{width:1440,height:810}});
 const log=await caveRoute({browser,page});
 await closeEdge(browser,log.ok);
 process.exit(log.ok?0:1);
}
