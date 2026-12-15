// One new temporary Edge context, continuous chapter maps. Keep the actual
// chapter chain, menus, scenes, saves and next-world navigation. Seed only
// the terminal quest, its recipe made / boss-defeated latch, and a harmless
// stock marker. K is the public desktop shortcut for the cave exercises.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {closeEdge} from './close-edge.mjs';

const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE??'http://127.0.0.1:5192/';
const out=process.env.DQB_QA_OUT??'/tmp/dqb-w25-campaign';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:810}});
const report={base,version:browser.version(),errors:[],chapters:[],events:[]};
page.on('pageerror',e=>{report.errors.push(e.message);console.error(e.message);});
page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('favicon.ico'))report.errors.push(r.url());});
page.on('console',e=>{if(e.type()==='warning'&&e.text().includes('[scenes]'))console.warn(e.text());});
const wait=(fn,arg,timeout=45000)=>page.waitForFunction(fn,arg,{timeout});
const key=k=>page.keyboard.press(k);
const snap=name=>page.screenshot({path:join(out,name+'.png')});
const closed=()=>wait(()=>!dqbPlay.menuOpen&&!dqbPlay.fade.active);
async function show(label,opts={}){
  await wait(({credits,id,kind})=>{
    const p=window.dqbPlay,c=p?.qaCutsceneState,s=p?.qaSceneState;
    return credits?!!c?.creditsShown:!!s?.text&&(!kind||kind===s.kind)&&(id===undefined||id===c.sceneId);
  },opts);
  const record=await page.evaluate(label=>{
    const p=dqbPlay,c=p.qaCutsceneState,s=p.qaSceneState;
    return {label,chapter:p.options.chapter,id:c.sceneId,stage:c.stageLevel,ready:c.stageReady,scene:s?.kind,
      line:s?.line,total:s?.total,text:s?.text?.slice(0,44),bgm:c.bgmCue,credits:c.creditsShown,
      choice:c.choicePending,phase:p.chapterState.phase,flags:p.chapterState.systemCleared,recipes:p.qaFreeCraftRecipes};
  },label);
  console.log(label,record.id,record.scene,record.text?.slice(0,16),record.credits);
  report.events.push(record);
  if(record.text){
    await wait(()=>!!document.querySelector('.dialogue-text:not([hidden])'));
    await key('e');
    await page.waitForTimeout(125);
  }else await page.waitForTimeout(350);
  await snap(label);
  if(opts.id!==undefined)assert.equal(record.id,opts.id);
  if(opts.kind)assert.equal(record.scene,opts.kind);
  if(opts.skip!==false)await key('Escape');
  await page.waitForTimeout(270);
  return record;
}
async function result(chapter){
  const r=await show('ch'+chapter+'-result',{kind:'result',skip:false});
  assert.deepEqual(r.flags,Array.from({length:chapter},(_,n)=>n+1));
  assert.ok(r.recipes>0);
  for(let i=0;i<35;i++){
    const active=await page.evaluate(()=>dqbPlay.qaSceneState?.kind==='result');
    if(!active)return;
    await key('e');
    await page.waitForTimeout(120);
  }
  throw Error('Results stuck in chapter '+chapter);
}
try{
  await page.goto(new URL('?chapter=1&qa=1&field=1&lang=zh&video=off&seed=12345',base).href);
  for(const n of [1,2,3,4,5]){
    if(n>1)await page.waitForURL(new RegExp('chapter='+n+'(?:&|$)'),{timeout:35000});
    await wait(c=>window.dqbPlay?.options.chapter===c,n,65000);
    await page.locator('#loading').waitFor({state:'hidden',timeout:65000});
    const entry=await page.evaluate(()=>{
      const p=dqbPlay;
      return {chapter:p.options.chapter,level:p.options.levelName,start:p.chapterDefinition.startLevel,
        world:p.options.worldId,seed:p.options.chapterMap.seed,flags:p.chapterState.systemCleared,
        recipes:p.qaFreeCraftRecipes,carried:p.inventory.count(1001),phase:p.chapterState.phase};
    });
    report.chapters.push(entry);
    assert.equal(entry.world,'real:field:v1:'+n);
    assert.equal(entry.level,entry.start);
    assert.deepEqual(entry.flags,Array.from({length:n-1},(_,i)=>i+1));
    assert.ok(entry.carried<61);
    if(n===1){
      await show('ch1-throne',{kind:'cutscene'});
      await show('ch1-tomb',{kind:'start',id:14011});
      await wait(()=>dqbPlay.tutorial===14051&&!dqbPlay.inFilm);
      await key('k');
    }
    await show('ch'+n+'-start',{kind:'start',id:[0,14201,22,22,3540,50][n]});
    await closed();
    if(n===5)break;
    const qid=await page.evaluate(n=>{
      const p=dqbPlay,id=p.chapterState.endQuest,q=p.options.quests.get(id);
      p.questPhases.set(id,'active');
      if(n===4)p.claimed.add('defeated:'+q.completeArgs[0]);
      else p.crafted.set(q.completeArgs[0],1);
      p.inventory.add(1001,60+n);
      p.afterInventoryChange();
      return id;
    },n);
    entry.terminal=qid;
    assert.equal(qid,[0,204,53,177,125][n]);
    await key('j');
    await page.locator('.quest-row.ready[data-quest="'+qid+'"] button').first().click();
    await wait(()=>dqbPlay.chapterState.running);
    if(n===4){
      for(const id of [2220,2900,2930])await show('ch4-ending-'+id,{kind:'cutscene',id});
      assert.equal((await show('ch4-credits',{credits:true})).credits,true);
    }else await show('ch'+n+'-farewell',{kind:'farewell',id:[0,12450,1862,151][n]});
    await result(n);
  }
  const worlds=await page.evaluate(()=>[1,2,3,4].map(n=>{
    const p=dqbPlay,d=p.options.save.load('real:field:v1:'+n);
    const terminal=[0,204,53,177,125][n];
    return {n,chapter:d?.chapter,seed:d?.journey?.field?.seed,terminal:d?.quests?.[terminal],
      stock:d?.inventory?.slots?.find(s=>s?.item===1001)?.count??d?.inventory?.overflow?.find(s=>s.item===1001)?.count};
  }));
  report.worlds=worlds;
  for(const w of worlds){
    assert.equal(w.chapter,w.n);
    assert.equal(w.terminal,'completed');
    assert.equal(w.stock,60+w.n);
  }
  assert.deepEqual(report.errors,[]);
  report.ok=true;
}catch(e){
  console.error(e);
  report.errors.push(String(e));
  report.at=await page.evaluate(()=>({url:location.href,chapter:window.dqbPlay?.chapterState,
    scene:window.dqbPlay?.qaSceneState,cut:window.dqbPlay?.qaCutsceneState})).catch(()=>null);
  await snap('failure').catch(()=>{});
}finally{
  writeFileSync(join(out,'campaign.json'),JSON.stringify(report,null,2));
  await closeEdge(browser,report.ok);
}
process.exit(report.ok?0:1);
