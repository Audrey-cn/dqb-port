// Fresh, nonpersistent Edge context. Establish town with the tutorial banner.
// --refugees covers the old standalone 5x3x5 model fixture, which has no
// chapter travel entry. QA only positions the hero. All dialogue and
// acceptance use keyboard/mouse input.
import { strict as assert } from 'node:assert';
import { blockDevReload, plantBanner, reachTown } from './plant-banner.mjs';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium }=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const isolated=process.argv.includes('--refugees');
const level=isolated?'stage01_01_refugees01':'stage01_01_tutorial01';
const url=new URL('?chapter=1&level='+level+'&qa=1&lang=zh&video=off',
  process.env.DQB_BASE??'http://127.0.0.1:4188/');
const out=process.env.DQB_QA_OUT??('/tmp/dqb-quest-dialogue'+(isolated?'-refugees':''));
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true,args:['--use-angle=metal','--no-first-run'],
});
const page=await browser.newPage({viewport:{width:1366,height:768}});
page.setDefaultTimeout(9000);
const log={url:url.href,browser:browser.version(),errors:[],pages:[]};
page.on('pageerror',e=>log.errors.push(e.message));
page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('favicon.ico'))log.errors.push(r.url());});
const state=()=>page.evaluate(()=>{
  const p=window.dqbPlay;
  return {q1:p.qaChapterQuests().find(q=>q.id===1)?.phase,soil:p.inventory.count(1001)};
});
const enter=async()=>{
  await page.waitForFunction(()=>window.dqbPlay?.qaSpawnedNpcs().some(n=>n.actorId===28),null,{timeout:45000});
  await page.locator('#loading').waitFor({state:'hidden',timeout:45000});
  for(let i=0;i<8 && await page.evaluate(()=>window.dqbPlay.menuOpen);i++){
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  await page.waitForFunction(()=>!window.dqbPlay.menuOpen);
  log.npc=await page.evaluate(fixture=>{
    const npc=window.dqbPlay.cast.npcs.find(n=>n.actorId===28);
    if (fixture) {
      window.dqbPlayer.teleport(npc.x,npc.y,npc.z+0.95);
      window.dqbPlayer.yaw=0;
    } else {
      const p=window.dqbPlayer.position;
      if (Math.hypot(npc.x-p.x,npc.y-p.y,npc.z-p.z)>=3) throw Error('Pippa outside E range');
      if (!window.dqbStore.collisionHeightAt(Math.floor(npc.x),Math.floor(npc.y)-1,Math.floor(npc.z),
          window.dqbPlay.options.blockTable)) throw Error('Pippa has no support after arrival');
    }
    return [npc.name,npc.actorId,npc.townNpcKey,npc.x,npc.y,npc.z];
  },isolated);
  await page.waitForTimeout(200);
  log.entry=await page.locator('script[type=module][src]').last().getAttribute('src');
};
const box=page.locator('.dialogue-box:visible');
const action=box.locator('button.action');
const view=async(index,count)=>{
  await box.locator('.dialogue-meta').getByText(index+'/'+count,{exact:true}).waitFor();
  await box.locator('.dialogue-text[aria-busy=false]').waitFor({timeout:25000});
  const pane=await box.evaluate(e=>{
    const el=e.querySelector('.dialogue-text');
    return {speaker:e.querySelector('.dialogue-speaker').innerText,text:el.innerText,
      counter:e.querySelector('.dialogue-meta').innerText,overflow:el.scrollHeight-el.clientHeight,
      buttons:[...e.querySelectorAll('button:not([hidden])')].map(b=>b.innerText)};
  });
  log.pages.push(pane);
  assert.ok(pane.text.length>0);
  assert.equal(pane.speaker,'匹玲');
  if (index===12 && count===12) assert.ok(pane.buttons.includes('接取委托'));
  assert.equal(await action.isVisible(),count===12&&index===count);
};
try {
  await blockDevReload(page,url);
  await page.goto(url.href);
  if (!isolated) {
    await reachTown(page);
    log.banner=await plantBanner(page);
  }
  log.location=page.url();
  await enter();
  assert.deepEqual(log.npc.slice(1,3),[28,10005]);
  const start=log.start=await state();
  assert.equal(start.q1,'available');
  await page.keyboard.press('e');
  await box.waitFor();
  for(let i=1;i<=12;i++){
    if(i>1)await box.locator('button.dialogue-btn').first().click();
    await view(i,12);
    assert.deepEqual(await state(),start);
    if(i===1||i===12)await page.screenshot({path:join(out,'page-'+i+'.png')});
  }
  await action.click();
  await box.waitFor({state:'hidden'});
  const after=log.after=await state();
  assert.equal(after.q1,'active');
  assert.equal(after.soil-start.soil,5);
  await page.reload();
  await enter();
  log.reloaded=await state();
  assert.deepEqual(log.reloaded,after);
  await page.keyboard.press('e');
  await box.waitFor();
  for(let i=1;i<=6;i++){
    if(i>1)await box.locator('button.dialogue-btn').first().click();
    await view(i,6);
  }
  await box.locator('button.dialogue-btn').first().click();
  await box.waitFor({state:'hidden'});
  assert.deepEqual(await state(),after);
  assert.deepEqual(log.errors,[]);
  console.log(log.entry,log.npc,log.pages.length,log.start,log.after,log.reloaded);
} finally {
  log.last=await page.locator('body').innerText().catch(()=>'');
  await page.screenshot({path:join(out,'end.png')}).catch(()=>{});
  writeFileSync(join(out,'dialogue.json'),JSON.stringify(log,null,2)+'\n');
  await browser.close();
}
