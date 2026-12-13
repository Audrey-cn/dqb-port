// Isolated chapter 2 checkpoint at the wave-16 handoff.
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??import.meta.url)('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-zombie';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const browser=await chromium.launch({headless:true,executablePath:process.env.DQB_EDGE??
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',args:['--use-angle=metal']});
const page=await browser.newPage({viewport:{width:1366,height:768}});
if (new URL(base).port==='5197')await page.routeWebSocket(/127\.0\.0\.1:5197/,()=>{});
const report={errors:[],steps:[],primed:true};
page.on('pageerror',e=>report.errors.push(e.message));
const ready=async()=>page.waitForFunction(()=>window.dqbPlay&&getComputedStyle(document.querySelector('#loading')).display==='none',null,{timeout:60000});
const state=()=>page.evaluate(()=>{
  const p=dqbPlay,d=p.dialogue;
  return {phase:p.questPhases.get(77),hp:p.playerHp,day:p.options.clock.day,
    kills:p.questContext().defeatedCount(88),lines:d?.lines.length,index:d?.index,action:d?.action?.label,
    active:p.battling,actors:p.cast.monsters.filter(m=>m.event).map(m=>[m.monsterId,m.maxHp,m.hp])};
});
const start=async()=>{await page.keyboard.press('KeyT');await page.locator('[data-key="zombie-77"]').click({timeout:3500});};
try{
 await page.goto(base+'?qa=1&lang=zh&chapter=2&field=1&seed=42&level=stage02_01_town&video=off');
 await ready();
 await page.evaluate(()=>{
  const p=dqbPlay;
  p.qaSkipScene(); p.questPhases.set(74,'completed'); p.claimed.add('wave:16');
  for(const id of [303,351,341]){p.qaGiveItem(id,1); p.inventory.equipment.equip(id);}
  p.qaGiveItem(2,6);p.afterInventoryChange();
 });
 await start();
 let reloaded=false;
 for(let n=0;n<230;n++){
   await page.waitForTimeout(115);
   const snap=await state();
   if(snap.phase==='completed'){report.final=snap;break;}
   if(snap.active){
     await page.waitForFunction(()=>dqbPlay.cast.monsters.some(m=>m.alive&&m.event),null,{timeout:6000});
     const foe=await state();
     report.steps.push(foe);
     assert.deepEqual(foe.actors,[[88,216,216]]);
     if(snap.kills===0)await page.screenshot({path:out+'/patient.png'});
     if(snap.kills===1 && reloaded && !report.retry) {
       await page.waitForFunction(()=>!dqbPlay.battling,null,{timeout:38000});
       report.retry=await state();
       assert.equal(report.retry.kills,1);assert.equal(report.retry.phase,'active');
       assert.equal(report.retry.hp,50);
       await start();
       continue;
     }
     await page.keyboard.down('KeyY');
     if (snap.hp<38)await page.keyboard.press('KeyH',{delay:55});
     await page.waitForFunction(()=>!dqbPlay.battling,null,{timeout:28000});
     await page.keyboard.up('KeyY');
     const after=await state();
     assert.equal(after.kills,snap.kills+1);
     console.log('Defeated',after.kills,'HP',after.hp);

     if(!reloaded){
       await page.reload();await ready();report.reloaded=await state();
       assert.equal(report.reloaded.kills,1);assert.equal(report.reloaded.phase,'active');
       reloaded=true; await start();
     }
     continue;
   }
   if(!snap.lines) throw Error('missing event dialogue');
   if(snap.index===0)report.steps.push(snap);
   if(snap.index===snap.lines-1)
     await page.getByRole('button',{name:snap.action,exact:true}).first().click({timeout:3500});
   else await page.keyboard.press('KeyE');
 }
 assert.equal(report.retry.kills,1);
 assert.equal(report.final?.phase,'completed');
 assert.equal(report.final?.kills,3);
 assert.equal(report.final?.day,report.reloaded?.day+1);
 assert.deepEqual(report.errors,[]);
 report.ok=true;
 console.log(report.final);
}catch(e){
 console.error(await state(),(await page.locator('body').innerText()).slice(-560));
 await page.screenshot({path:out+'/failure.png'});
 throw e;
}finally{
 writeFileSync(out+'/zombie.json',JSON.stringify(report,null,2));
 await browser.close();
}
