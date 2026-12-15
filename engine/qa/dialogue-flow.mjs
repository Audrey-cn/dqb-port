// Run in an isolated desktop profile. Only the NPC proximity fixture uses teleport.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const out=process.env.DQB_QA_OUT??'/tmp/dqb-dialogue';
mkdirSync(out,{recursive:true});
const headless=!process.argv.includes('--headed');
const options={headless,args:['--use-angle=metal','--no-first-run','--mute-audio'],
 executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'};
const viewport={width:1366,height:768};
// Use a fresh temporary, non-incognito main window for desktop pointer lock.
// Edge on macOS rejects pointer lock on the detached automation context.
const browser=headless?await chromium.launch(options):await chromium.launchPersistentContext('',{...options,viewport});
const page=headless?await browser.newPage({viewport}):browser.pages()[0];
await page.bringToFront();
const log={browser:(headless?browser:browser.browser()).version(),headless,errors:[],lines:[],mouse:[]};
page.on('pageerror',e=>log.errors.push(e.message));
page.on('response',r=>{
 if(r.status()>=400&&!r.url().endsWith('favicon.ico'))log.errors.push(r.url());
 if(/assets\/index-.*\.js$/.test(r.url()))log.bundle=r.url().split('/').at(-1);
});
await page.addInitScript(force=>{
 if(force)HTMLCanvasElement.prototype.requestPointerLock=()=>Promise.reject(new Error('Restricted embed'));
 const q=window.trace={sounds:[],fade:[],locks:[],chars:[],map:[],denied:[]};
 const request=HTMLCanvasElement.prototype.requestPointerLock;
 if(request)HTMLCanvasElement.prototype.requestPointerLock=function(...args){
  const promise=request.apply(this,args);
  promise?.catch(e=>q.denied.push([e.name,e.message]));
  return promise;
 };
 const start=AudioBufferSourceNode.prototype.start;
 AudioBufferSourceNode.prototype.start=function(...args){
  const res=start.apply(this,args);
  const ms=Math.round(performance.now());
  queueMicrotask(()=>{
   const a=window.dqbAudio,v=a?.voices.find(v=>v.source===this);
   if(!v||!/^se_(moji|kettei)/.test(v.slot.cue))return;
   const item={ms,cue:v.slot.cue,id:window.dqbPlay?.scenePlayer?.currentLine?.id,peak:0,state:this.context.state};
   q.sounds.push(item);
   const m=this.context.createAnalyser(); m.fftSize=4096; v.gain.connect(m);
   const samples=new Float32Array(m.fftSize);
   const measure=()=>{m.getFloatTimeDomainData(samples);for(const x of samples)item.peak=Math.max(item.peak,Math.abs(x));};
   const timer=setInterval(measure,25);
   this.addEventListener('ended',()=>{measure();clearInterval(timer);m.disconnect();},{once:true});
  });
  return res;
 };
 for(const e of ['pointerlockchange','pointerlockerror'])document.addEventListener(e,()=>q.locks.push([e,!!document.pointerLockElement]));
 function read(){
  const t=Math.round(performance.now()),box=document.querySelector('.dialogue-text');
  const curtain=document.querySelector('.chapter-curtain'),map=document.querySelector('.map-fade');
  if(curtain){
   const n=curtain.hidden?0:+Number(curtain.style.opacity).toFixed(2);
   if(q.fade.at(-1)?.[1]!==n)q.fade.push([t,n]);
  }
  if(map)q.map.push([t,+Number(getComputedStyle(map).opacity).toFixed(2)]);
  if(window.dqbPlay?.scenePlayer?.currentStep?.line?.id===9 && box?.textContent.length!==q.chars.at(-1)?.[1])
    q.chars.push([t,box?.textContent.length]);
  requestAnimationFrame(read);
 }
 requestAnimationFrame(read);
},process.argv.includes('--deny-lock'));
const wait=(f,arg,timeout=18000)=>page.waitForFunction(f,arg,{timeout});
const press=k=>page.keyboard.press(k);
const pause=ms=>page.waitForTimeout(ms);
const click=()=>page.mouse.click(600,348);
const load=async query=>{
 await page.goto(new URL('?chapter=1&lang=zh&qa=1&video=off'+query,base).href);
 await wait(()=>!!window.dqbPlay,null,45000);
 await page.locator('#loading').waitFor({state:'hidden',timeout:45000});
 await press('Shift');
};
const line=()=>page.evaluate(()=>({id:dqbPlay.scenePlayer?.currentStep?.line?.id,
 busy:document.querySelector('.dialogue-text')?.getAttribute('aria-busy'),
 opacity:window.trace.fade.at(-1)?.[1],ms:Math.round(performance.now())}));
const state=()=>page.evaluate(()=>{
 const {locked,fallback,mode,wanted}=dqbPlay.options.input.pointer;
 return {yaw:dqbPlayer.yaw,clip:dqbChase.clip,locked,fallback,mode,wanted};
});
async function look(label){
 await pause(180);
 const before=await state();
 await page.mouse.move(802,348,{steps:5});await pause(120);
 const after=await state();
 await press('Escape');await pause(100);
 const free=await state();
 await page.mouse.move(504,321,{steps:4});await pause(120);
 const moved=await state();
 log.mouse.push({label,before,after,free,moved});
 assert.equal(before.mode,'world');
 assert.ok(before.wanted&&(before.fallback||before.locked));
 if(process.argv.includes('--expect-lock'))assert.equal(before.locked,true,'native lock expected');
 if(process.argv.includes('--deny-lock'))assert.equal(before.fallback,true,'fallback expected');
 assert.ok(!/attack/i.test(before.clip));
 assert.ok(Math.abs(after.yaw-before.yaw)>.01,'camera did not resume');
 assert.ok(!free.locked&&!free.wanted);
 assert.ok(Math.abs(moved.yaw-free.yaw)<.001,'Esc did not release');
}
const box=page.locator('.dialogue-box:visible');
try{
 if(!process.argv.includes('--npc-only')){
  await load('');
  for(const id of [9,10,11,14,15,16,19,20,21,22,24,14022,14024,14026,14027,14028,14030]){
   await wait(id=>window.dqbPlay.scenePlayer?.currentStep?.line?.id===id,id);
   if(id===9)await box.locator('[aria-busy=false]').waitFor();
   else await pause([19,14022].includes(id)?330:50);
   const row=await line();log.lines.push(row);console.log(row);
   assert.equal(row.id,id);
   assert.equal(row.opacity,id>=19&&id<=24?1:0);
   if(row.busy==='true'){
    await click();
    await wait(()=>document.querySelector('.dialogue-text')?.getAttribute('aria-busy')==='false');
    assert.equal((await line()).id,id,'one press skipped text and page');
   }
   await click();
  }
  await wait(()=>!dqbPlay.inFilm&&dqbPlay.tutorial===14051);
  await look('opening');
  log.opening=await page.evaluate(()=>window.trace);
  const {sounds,chars,fade}=log.opening;
  assert.ok(chars.length>=4);
  assert.ok(fade.filter(([,o])=>o>0&&o<1).length>100);
  for(const [id,cue] of [[9,'se_moji_man'],[19,'se_moji_woman'],[14022,'se_moji_woman']]){
   assert.ok(sounds.filter(s=>s.id===id&&s.cue===cue&&s.peak>0&&s.state==='running').length>1,'missing '+cue+' at '+id);
  }
  assert.ok(sounds.some(s=>s.cue.endsWith('_skip')&&s.peak>0));
  assert.ok(sounds.some(s=>s.cue==='se_kettei'&&s.peak>0));
 }
 await load('&level=stage01_01_refugees01');
 for(let i=0;i<5&&await page.evaluate(()=>dqbPlay.menuOpen);i++){await press('Escape');await pause(220);}
 await wait(()=>!dqbPlay.menuOpen&&dqbPlay.cast?.npcs.some(n=>n.actorId===28));
 await page.evaluate(()=>{
  const q=dqbPlay.cast.npcs.find(n=>n.actorId===28);
  dqbPlayer.teleport(q.x,q.y,q.z+.95);dqbPlayer.yaw=0;
 });
 await pause(220);await click();await pause(100);await press('e');
 await box.waitFor({timeout:3000});await pause(300);
 assert.equal((await state()).mode,'dialogue');
 await click();await pause(120);
 assert.equal(await page.evaluate(()=>dqbPlay.dialogue.index),0);
 const next=box.locator('button').first();
 await next.focus();await press('Enter');await pause(140);
 assert.equal(await page.evaluate(()=>dqbPlay.dialogue.index),1);
 assert.equal((await line()).busy,'true','Enter fired twice');
 await press('Space');await pause(110);
 assert.equal((await line()).busy,'false');
 await box.locator('button').last().click();await box.waitFor({state:'hidden'});
 await look('npc');
 log.npc=await page.evaluate(()=>window.trace);
 assert.ok(log.npc.sounds.some(s=>s.cue==='se_moji_woman'&&s.peak>0));
 // The external NPC fixture isn't a chapter travel destination. Use a listed level.
 await load('&level=stage01_01_town');
 for(let i=0;i<5&&await page.evaluate(()=>dqbPlay.menuOpen);i++){await press('Escape');await pause(220);}
 await press('t');
 await page.locator('[data-key="stage01_01_tutorial01"]').first().click({timeout:3000});
 await pause(540);
 log.depart=await page.evaluate(()=>window.trace.map.at(-1));
 assert.ok(log.depart[1]>.2&&log.depart[1]<.9);
 await page.waitForURL(/level=stage01_01_tutorial01/);
 await wait(()=>!!window.dqbPlay&&!document.querySelector('.map-fade'),null,45000);
 log.arrive=await page.evaluate(()=>window.trace.map);
 assert.ok(log.arrive.some(([,n])=>n>.9)&&log.arrive.some(([,n])=>n<.2));
 assert.deepEqual(log.errors,[]);log.ok=true;
 console.log(log.bundle,log.mouse,log.depart,log.arrive.at(-1));
} finally {
 log.last=await page.evaluate(()=>({text:document.querySelector('.dialogue-box')?.innerText.slice(0,150),
  tutorial:window.dqbPlay?.tutorial,step:window.dqbPlay?.scenePlayer?.currentStep?.kind,
  sounds:window.trace.sounds.slice(-5),locks:window.trace.locks})).catch(()=>null);
 if(!log.ok)console.log(log.last,log.errors);
 writeFileSync(join(out,'flow.json'),JSON.stringify(log,null,2));
 await browser.close();
}
