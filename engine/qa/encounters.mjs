// Isolated combat checkpoints, not a campaign replay. Prime an active quest and
// chapter gear, then use the T menu, real keyboard/mouse attacks and healing.
// --bosses, --waves, --quest=203,65 and --field select smaller / overworld runs.
import {closeEdge} from './close-edge.mjs';
import { createRequire } from 'node:module';
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { strict as assert } from 'node:assert';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? import.meta.url)('playwright');
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-web';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const browser=await chromium.launch({headless:true,executablePath:process.env.DQB_EDGE ??
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',args:['--use-angle=metal']});
const page=await browser.newPage({viewport:{width:1280,height:720}});
if(new URL(base).port==='5197') await page.routeWebSocket(/127\.0\.0\.1:5197/,()=>{});
const errors=[],receipts=[];
let passed=false;
page.on('pageerror',e=>errors.push(e.message));
page.on('response',r=>{if(r.status()>=400)errors.push(r.url())});
const table=name=>JSON.parse(readFileSync(new URL('../public/assets/real/tables/'+name+'.json',import.meta.url),'utf8'));
const {waves}=table('monsters');
const {chapters}=table('chapters');
const only=process.argv.find(a=>a.startsWith('--quest='))?.slice(8).split(',').map(Number);
const equipment=[[],[304,363,339],[303,351,341],[305,365,340],[307,366,342]];
const kit=[[],[1397,3],[1373,1],[1364,1],[]];
const bosses=[null,[203,80],[65,90],[176,102],[125,120]];
// --fast-waves advances the running encounter and cast at 20 Hz in batches
// between rendered frames. Healing remains an H keypress. The report marks
// these simulated seconds separately from the normal real-time runs.
const fast=process.argv.includes('--fast-waves');
const field=process.argv.includes('--field');
const shot=name=>page.screenshot({path:out+'/'+name+'.png'});
const key=code=>page.keyboard.press(code,{delay:40});
const observe=q=>page.evaluate(q=>{
  const p=window.dqbPlay, player=window.dqbPlayer,b=p.boss,d=p.defence;
  const enemies=p.cast.monsters.filter(m=>m.alive&&m.event);
  const foes=enemies.map(m=>[m.monsterId,m.hp,...[m.x,m.y,m.z].map(Math.round)]);
  const m=enemies[0];
  if(m && (b?.state==='dizzy'||(b?.head===90&&b.state==='down')))player.yaw=Math.atan2(player.position.x-m.x,player.position.z-m.z);
  return {hp:p.playerHp,max:p.playerMaxHp,stock:p.inventory.count(2),bombs:p.inventory.count(1397),
    phase:p.questPhases.get(q),state:b?.state,points:b?.points,stage:b?.index??d?.index,elapsed:d?.elapsed,
    active:!!(b||d),distance:m&&Math.hypot(m.x-player.position.x,m.z-player.position.z),foes,player:player.position.toArray().map(Math.round)};
},q);
const save=()=>writeFileSync(out+'/encounters.json',JSON.stringify({primed:true,field,fast,receipts,errors},null,2));
const fight=async(chapter,level,rows)=>{
 // Each fixture starts in its own arena. A continuous chapter otherwise
 // resumes the previous test's saved position (notably #601 before #600).
 const url=new URL('?qa=1&flight=off&fresh=1&video=off&lang=zh&chapter='+chapter+'&level='+level+(field?'&field=1&seed=42':'&standalone=1'),base);
 await page.goto(url.href,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.dqbPlay && getComputedStyle(document.querySelector('#loading')).display==='none',null,{timeout:60000});
 assert.equal(await page.evaluate(()=>dqbPlay.options.levelName),level);
 await page.evaluate(({gear,kit,chapter})=>{
   const p=window.dqbPlay;
   p.qaSkipScene();
   p.claimed.add('town:'+chapter+':banner');
   for(const id of gear) {
     if(!p.inventory.count(id))p.qaGiveItem(id,1);
     if(p.inventory.equippedId(p.options.items.get(id).equipment.slot)!==id && !p.inventory.equipment.equip(id))
       throw Error('Unable to equip '+id);
   }
   if(kit.length)p.qaGiveItem(...kit);
   p.afterInventoryChange();
 },{gear:rows[0].quest===112&&field ? [310] : equipment[chapter],kit:kit[chapter],chapter});
 for(const {quest,id,boss} of rows) {
   await page.evaluate(q=>{
     const p=window.dqbPlay;
     p.questPhases.set(q,'active'); p.refreshQuests();
     if(p.inventory.count(2)<36)p.qaGiveItem(2,36-p.inventory.count(2));
   },quest);
   await key('KeyT');
   const selector='[data-key="'+(id?'defend-'+id:'boss-'+boss)+'"]';
   await page.locator(selector).click({timeout:6000});
   const started=Date.now(),seen=new Set(),states=new Set();
   const result={quest,id,boss,gear:quest===112&&field ? [310] : equipment[chapter],samples:[]};
   receipts.push(result);
   await page.keyboard.down('KeyY');
   let snap=false;
   const simulate=id&&fast;
   let extraSeconds=0;
   for(let tick=0;tick<1000 && extraSeconds<260;tick++) {
     await page.waitForTimeout(simulate ? 18 : 255);
     if(simulate)extraSeconds+=await page.evaluate(()=>{
       const p=window.dqbPlay;
       let n=0;
       for(;n<25 && p.defence && !p.defence.loading && !p.menuOpen;n++){
         if(p.playerHp<=p.playerMaxHp-15 && p.inventory.count(2))break;
         p.advanceDefence(.05);
         p.cast.update(.05,window.dqbPlayer.position,'day',(d,m)=>p.onPlayerHit(d,m));
       }
       return n*.05;
     });
   
     const status=await observe(quest);
     for(const [id] of status.foes)seen.add(id);
     if(status.state)states.add(status.state);
     if(tick%4===0||!status.active)result.samples.push(status);
     if(status.foes.length&&!snap&&(id===4||boss)){await shot('fight-'+quest);snap=true;}
     if(!status.active)break;
     if(status.state==='dizzy')await page.mouse.click(630,350);
     // The fallen condor has half its normal radius and may be a ledge
     // above us. Close the distance on foot, then aim up and slash.
     if(boss===90&&status.state==='down'){
       if(status.distance>3.2)await page.keyboard.press('KeyW',{delay:180});
       await page.keyboard.down('KeyF');
       await page.mouse.click(630,350);
       await page.waitForTimeout(45);
       await page.keyboard.up('KeyF');
     }
     if(status.stock && status.hp<=status.max-15)await key('KeyH');
     if(tick%40===0){console.log(quest,Math.round((Date.now()-started)/1000),status.state,status.foes,status.player);save();}
   }
   await page.keyboard.up('KeyY');
   const last=await observe(quest);
   Object.assign(result,{last,extraSeconds,ids:[...seen],states:[...states],seconds:Math.round((Date.now()-started)/1000)});
   console.log('result',quest,last.phase,last.hp,result.ids,result.states,result.seconds);
   save();
   assert.equal(last.phase,'ready');
   assert(last.foes.length===0 && !last.active);
   if(boss===80)assert.equal(last.bombs,0);
   if(boss===102)assert.deepEqual([...seen].sort(),[100,101,102,103,104,105]);
   if(boss===120)assert.deepEqual([...seen],[115,120]);
   if(boss)await shot('won-'+quest);
 }
};
try{
 for(const chapter of [1,2,3,4]){
   const town=chapters.find(c=>c.id===chapter).townLevel;
   const rows=waves.filter(w=>w.chapter===chapter && !process.argv.includes('--bosses') && (!only||only.includes(w.quest)));
   const [quest,boss]=bosses[chapter];
   const hasBoss=!process.argv.includes('--waves')&&(!only||only.includes(quest));
   if(chapter<4 && hasBoss)rows.push({quest,boss});
   if(field && chapter===4 && rows.some(w=>w.id===26)) {
     await fight(4,'stage04_01_town',rows.splice(rows.findIndex(w=>w.id===26),1));
   }
   if(rows.length)await fight(chapter,town,rows);
   if(chapter===4 && hasBoss)await fight(4,'stage04_04_dragonlordcastle',[{quest,boss}]);
 }
 assert.equal(receipts.length,only?.length??(process.argv.includes('--bosses')?4:process.argv.includes('--waves')?30:34));
 assert.deepEqual(errors,[]);
 passed=true;
} catch(e) {
 console.error((await page.locator('body').innerText()).slice(-950));
 await shot('failure').catch(()=>{});
 throw e;
} finally {
 save();
 await closeEdge(browser,passed);
}
