// Run in a clean profile. Fixture positions, gear and monster AI are controlled.
// Every swing is sent to the real canvas. Inspect world edits and started audio.
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {closeEdge} from './close-edge.mjs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-ground';
mkdirSync(out,{recursive:true});
const url=new URL('?chapter=1&level=stage01_01_town&standalone=1&qa=1&flight=off&lang=zh&video=off',process.env.DQB_BASE??'http://127.0.0.1:4188/');
const browser=await chromium.launch({headless:true,executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',args:['--use-angle=metal']});
const page=await browser.newPage({viewport:{width:1280,height:720}});
const report={url:url.href,version:browser.version(),samples:[],errors:[]};
let ok=false;
page.on('pageerror',e=>report.errors.push(e.message));
page.on('response',r=>{
  if(r.status()>=400&&!r.url().endsWith('/favicon.ico'))report.errors.push(r.url());
  if(r.url().includes('/assets/index-')&&r.url().endsWith('.js'))report.bundle=r.url().split('/').at(-1);
});
await page.addInitScript(()=>{
  const started=window.started=[];
  const start=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(...args){
    const value=start.apply(this,args), at=performance.now();
    queueMicrotask(()=>{
      const voice=window.dqbAudio?.voices.find(v=>v.source===this);
      if(!voice || !voice.slot.cue.startsWith('se_'))return;
      const row={cue:voice.slot.cue,at,peak:0,state:this.context.state};
      started.push(row);
      const meter=this.context.createAnalyser(),samples=new Float32Array(4096);
      meter.fftSize=samples.length;
      voice.gain.connect(meter);
      function measure(){
        meter.getFloatTimeDomainData(samples);
        for(const value of samples)row.peak=Math.max(row.peak,Math.abs(value));
      }
      const timer=setInterval(measure,15);
      this.addEventListener('ended',()=>{measure();clearInterval(timer);meter.disconnect()},{once:true});
    });
    return value;
  };
});
const sample=async label=>{
 const info=await page.evaluate(()=>{
   const p=dqbPlay,h=p.hover;
   let floor=[];
   for(let x=5;x<=8;x++)for(let z=4;z<=8;z++)floor.push(dqbStore.getBlock(x,1,z));
   return {at:performance.now(),shots:[...p.shots??[]].map(s=>({...s.shot.point,time:s.shot.time})),floor,damage:[...p.damage],foes:foes.map(m=>[m.hp,m.alive,m.hitRecovery]),
     positions:foes.map(m=>[m.x,m.y,m.z]),clip:dqbChase.clip,marks:p.cast.impacts?.marks.size,
     aim:h&&[h.x,h.y,h.z],tool:p.inventory.equippedToolId,feet:dqbPlayer.position.toArray(),sounds:started};
 });
 report.samples.push({label,...info});
 console.log(label,info.aim,info.foes.map(r=>r[0]),info.damage.length,info.clip,info.sounds.slice(-5).map(s=>s.cue).join(' '));
 return info;
};
const swing=async()=>{await page.mouse.down();await page.mouse.up()};
try{
 await page.goto(url.href);
 await page.waitForFunction(()=>window.dqbPlay&&!dqbPlay.menuOpen&&!dqbPlay.inFilm&&window.dqbManager?.meshedChunks,null,{timeout:60000});
 await page.keyboard.press('Digit1');
 await page.waitForFunction(()=>window.dqbAudio?.status.unlocked);
 await page.mouse.move(640,360);
 await page.evaluate(async()=>{
   const p=dqbPlay,player=dqbPlayer;
   document.body.classList.remove('diagnostics');
   p.qaGiveItem(310,1);
   p.inventory.equipment.equip(310);
   p.changedGear();
   player.teleport(6.5,2,7.5);
   player.yaw=0;player.pitch=-.79;
   const m=await p.cast.spawnMonster({kind:'monster',id:1,x:6,y:2,z:4,dir:0});
   m.attackCooldown=90;m.frozen=true;m.z=4.5;
   window.foes=[m];
 });
 await page.waitForFunction(()=>dqbPlayer.grounded&&dqbPlay.hover?.y===1);
 await swing();
 await page.waitForTimeout(650);
 const start=await sample('ready');
 assert.equal(start.tool,310);
 await swing();
 await page.waitForTimeout(550);
 const miss=await sample('outside');
 assert.deepEqual(miss.foes[0][0],start.foes[0][0]);
 assert.deepEqual(miss.damage,[],'a flat swing while looking down damaged the floor');
 assert.deepEqual(miss.floor,start.floor);
 const cues=(since,after)=>after.sounds.slice(since.sounds.length).map(r=>r.cue);
 assert.deepEqual(cues(start,miss),['se_slash']);
 const setup=async(gear,hp=250,side=false)=>page.evaluate(async({gear,hp,side})=>{
   const p=dqbPlay;
   if(!p.inventory.count(gear))p.qaGiveItem(gear,1);
   if(p.inventory.equippedToolId!==gear){
     p.inventory.equipment.equip(gear);
     if(p.inventory.equippedToolId!==gear)p.inventory.equipment.switchHand();
     p.changedGear();
   }
   const points=[[6.5,6],[7.9,7.35],[6.5,8.8]];
   for(let i=0;i<(side?3:1);i++){
     const [x,z]=points[i];
     const m=foes[i]??=await p.cast.spawnMonster({kind:'monster',id:1,x:Math.floor(x),y:2,z:Math.floor(z),dir:0});
     Object.assign(m,{x,y:2,z,attackCooldown:90,frozen:true,hp,maxHp:hp,hitRecovery:0,stagger:0});
   }
   if(!side)for(const m of foes.slice(1))m.z=4.5;
   if(p.inventory.equippedToolId!==gear)throw Error('Equipment '+gear);
 },{gear,hp,side});
 await setup(310,250,true);
 await page.waitForTimeout(180);
 await swing();
 await page.waitForFunction(()=>foes[0].hp<250,null,{timeout:2500});
 const hit=await sample('two at impact');
 await page.screenshot({path:out+'/sword.png'});
 await page.waitForTimeout(420);
 const slash=await sample('side');
 assert(hit.foes[1][0]<250&&hit.foes[2][0]===250&&hit.marks>0,JSON.stringify(hit));
 assert.deepEqual(slash.damage,[]);
 assert.deepEqual(slash.floor,start.floor);
 assert(cues(miss,slash).some(c=>['se_slash_hit_S','se_kaishin'].includes(c)));
 assert(!cues(miss,slash).some(c=>/soil/.test(c)));
 for(const [gear,sound,impact] of [[317,'se_blow','se_blow_hit_L'],[326,'se_blow','se_slash_hit_L'],[308,'se_slash','se_slash_hit_S']]){
   await setup(gear);
   await page.waitForTimeout(180);
   const before=await sample('gear '+gear);
   await swing();
   await page.waitForTimeout(650);
   const after=await sample('hit '+gear);
   assert(after.foes[0][0]<250);
   const played=cues(before,after);
   assert.equal(played[0],sound);
   assert.equal(played.filter(c=>[impact,'se_kaishin'].includes(c)).length,gear===308?2:1);
   assert.deepEqual(after.damage,[]);
 }
 // #26 grants the charged sword attack. Keep this actor outside the
 // primary spin and verify it is damaged by the traveling effect alone.
 await setup(306);
 await page.evaluate(()=>{
   dqbPlay.questPhases.set(26,'completed');
   // At z=3 the native map contains solid masonry. Keep both capsules
   // entirely in the open lane. The grass at z=4 has no walking volume.
   dqbPlayer.teleport(6.5,2,7.96);
   Object.assign(foes[0],{x:6.5,z:4.42});
   foes[1].x=9.5;foes[2].x=3.5;
 });
 await page.waitForTimeout(180);
 const fire=await sample('before fire');
 await page.mouse.down();
 await page.waitForTimeout(520);
 console.log('charging',await page.evaluate(()=>({phase:dqbPlay.questPhases.get(26),holding:dqbPlay.holdingCharge,charge:dqbPlay.charge,
    mouse:dqbPlay.options.input.pointer.attacking,locked:!!document.pointerLockElement,active:dqbPlay.strikes.current?.action.id,
    grounded:dqbPlayer.grounded,cues:started.slice(-3).map(s=>s.cue)})));
 await page.waitForFunction(()=>dqbPlay.charge>=1.2,null,{timeout:3600});
 await page.waitForTimeout(60);
 const charged=await sample('charged');
 assert.equal(charged.foes[0][0],250);
 await page.mouse.up();
 await page.waitForFunction(()=>[...dqbPlay.shots].some(s=>s.shot.exploded&&s.sprite?.visible),null,{timeout:2000});
 const flare=await sample('exploded');
 console.log('flight',flare.shots,flare.positions);
 await page.screenshot({path:out+'/fire.png'});
 await page.waitForTimeout(820);
 const afterFire=await sample('after fire');
 assert(flare.foes[0][0]>=225&&flare.foes[0][0]<=230);
 assert.deepEqual(afterFire.damage,[]);
 assert.deepEqual(afterFire.floor,start.floor);
 assert.equal(afterFire.foes[0][0],flare.foes[0][0]);
 assert.equal(await page.evaluate(()=>dqbPlay.shots.size),0);
 for(const cue of ['se_charge','se_charge_ok','se_charge_atk','se_mera1','se_mera2','se_debuff_fire']){
   assert(cues(fire,afterFire).includes(cue),cue);
 }
 await page.evaluate(()=>dqbPlayer.teleport(6.5,2,7.5));
 await setup(310,1);
 await page.waitForTimeout(150);
 const lethal=await sample('before death');
 await swing();
 await page.waitForFunction(()=>!foes[0].alive,null,{timeout:2500});
 await page.screenshot({path:out+'/death.png'});
 for(let i=0;i<5;i++){await swing();await page.waitForTimeout(110)}
 await page.waitForTimeout(1600);
 const killed=await sample('after repeated presses');
 const death=cues(lethal,killed);
 assert(death.includes('se_slime_dead')&&death.includes('se_dead_mon'));
 assert(death.indexOf('se_slime_dead')<death.indexOf('se_dead_mon'));
 assert.deepEqual(killed.damage,[]);
 assert.deepEqual(killed.floor,start.floor);
 assert(!death.some(c=>/soil/.test(c)));
 // Player placement, an exposed side target and a second target behind
 // the new obstacle. The slash should hit both the soil and the side foe.
 const slot=await page.evaluate(()=>{
   const p=dqbPlay,bag=p.inventory;
   if(!bag.count(1001))bag.add(1001,1);
   const i=bag.overflow.findIndex(s=>s.item===1001);
   if(i>=0)bag.equipFromBag(i);
   p.afterInventoryChange();
   Object.assign(foes[1],{x:7.9,z:7.35,y:2,hp:250,hitRecovery:0});
   Object.assign(foes[2],{x:6.5,z:5.5,y:2,hp:250,hitRecovery:0});
   return bag.slots.findIndex(s=>s?.item===1001);
 });
 assert(slot>=0&&slot<9);
 await page.keyboard.press('Digit'+(slot+1));
 await page.waitForFunction(()=>dqbPlay.inventory.selectedSlot?.item===1001);
 await page.mouse.click(640,360,{button:'right'});
 await page.waitForFunction(()=>dqbStore.getBlock(6,2,6)===2,null,{timeout:2500});
 await page.waitForTimeout(390);
 const wall=await sample('cover in place');
 await swing();
 await page.waitForTimeout(540);
 const both=await sample('contact through same swing');
 assert(both.foes[1][0]<250&&both.foes[2][0]===250);
 assert.deepEqual(both.damage,[['6,2,6',3]]);
 assert.deepEqual(both.floor,start.floor);
 assert(cues(wall,both).includes('se_hit_soil'));
 assert(cues(wall,both).some(c=>['se_slash_hit_S','se_kaishin'].includes(c)));
 await swing();
 await page.waitForFunction(()=>!dqbStore.getBlock(6,2,6),null,{timeout:2000});
 await page.waitForTimeout(770);
 await page.evaluate(()=>{for(const m of foes.slice(1))m.z=4.5;});
 await page.keyboard.down('KeyQ');
 await swing();
 await page.waitForTimeout(460);
 await page.keyboard.up('KeyQ');
 const down=await sample('intentional down');
 assert.equal(down.damage.find(([key])=>key==='6,1,6')?.[1],3);
 assert(cues(both,down).includes('se_hit_soil'));
 await page.mouse.down({button:'middle'});await page.mouse.up({button:'middle'});
 await page.waitForTimeout(750);
 const explicit=await sample('explicit mining');
 assert(cues(down,explicit).includes('se_break_soil'));
 assert.equal(await page.evaluate(()=>dqbStore.getBlock(6,1,6)),0);
 assert(explicit.sounds.every(s=>s.state==='running'&&s.peak>1e-5));
 assert.deepEqual(report.errors,[]);
 report.ok=ok=true;
}catch(error){console.error(error);throw error;}finally{
 writeFileSync(out+'/attack.json',JSON.stringify(report,null,2));
 await closeEdge(browser,ok);
}
