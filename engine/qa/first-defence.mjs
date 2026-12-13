// Isolated story checkpoint. Prime prerequisites up to q7 and a chapter-one
// stone sword only. From then on all combat, failure and retry are user inputs.
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync,writeFileSync } from 'node:fs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-first-defence';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const url=new URL('?qa=1&standalone=1&lang=zh&chapter=1&level=stage01_01_town&video=off',base);
if(process.argv.includes('--field')){
  url.searchParams.delete('standalone');
  url.searchParams.set('field','1');
  url.searchParams.set('seed','42');
}
const report={url:url.href,errors:[],samples:[],checkpoint:true};
const browser=await chromium.launch({headless:true,executablePath:process.env.DQB_EDGE??
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1366,height:768}});
page.setDefaultTimeout(10000);
if (url.port==='5197') await page.routeWebSocket(/127\.0\.0\.1:5197/,()=>{});
page.on('pageerror',e=>report.errors.push(e.message));
const sample=async()=>page.evaluate(()=>{
  const p=window.dqbPlay, d=p.defence;
  return {hp:p.playerHp,maxHp:p.playerMaxHp,quest:p.qaChapterQuests().find(q=>q.id===36)?.phase,
    wave:d?.wave.id, kills:d?.kills, next:d?.next, elapsed:d?.elapsed,stock:p.inventory.count(1),
    flag:p.claimed.has('wave:4'),foes:p.cast.monsters.filter(m=>m.alive&&m.event).map(m=>[m.monsterId,m.hp,m.maxHp])};
});
const shot=name=>page.screenshot({path:out+'/'+name+'.png'});
const ready=async()=>{
  await page.locator('#loading').waitFor({state:'hidden',timeout:60000});
  await page.waitForFunction(()=>!!window.dqbPlay);
  await page.waitForTimeout(260);
};
const key=code=>page.keyboard.press(code);
const row=page.locator('.quest-row[data-quest="36"]');
const submit=async label=>{
  await key('KeyJ');
  const button=row.getByRole('button',{name:new RegExp(label+'|交谈')}).first();
  await button.click();
  for(let i=0;i<48;i++){
    await page.waitForTimeout(130);
    const state=await sample();
    if (state.quest===(label==='接受'?'active':'completed')) break;
    const box=page.locator('.dialogue-box:visible');
    if (await box.isVisible()) {
      const confirm=box.getByRole('button',{name:/^(是|接取委托|交付并领取报酬)/}).first();
      if (await confirm.isVisible()) await confirm.click();
      else await key('KeyE');
    }
  }
  if (await row.isVisible()) await page.locator('.quest-panel .craft-close').click();
  await page.waitForFunction(()=>!window.dqbPlay.menuOpen);
};
const start=async()=>{
  await key('KeyT');
  await page.locator('[data-key="defend-4"]').click();
  assert.equal((await sample()).wave,4);
};
try {
  await page.goto(url.href);
  await ready();
  report.gates=await page.evaluate(()=>{
    const p=window.dqbPlay;
    const phase=()=>p.qaChapterQuests().find(q=>q.id===36)?.phase;
    const result=[phase()];
    for(const q of [1,2,3,5,6,9,10,11,181,13,14])p.questPhases.set(q,'completed');
    p.claimed.add('town:1:banner');
    p.townScore=1700;
    p.refreshQuests(); result.push(phase());
    p.questPhases.set(7,'completed');
    p.townScore=1699;
    p.refreshQuests(); result.push(phase());
    p.townScore=1700;
    p.qaGiveItem(311);p.qaGiveItem(1,3);
    if (!p.inventory.equipment.equip(311)) throw Error('stone sword');
    p.afterInventoryChange();result.push(phase());
    return result;
  });
  assert.deepEqual(report.gates,['locked','locked','locked','available']);
  await submit('接受');
  assert.equal((await sample()).quest,'active');
  await start();
  await page.waitForFunction(()=>dqbPlay.defence?.next===1&&!dqbPlay.defence.loading,null,{timeout:16000});
  report.first=await sample();
  assert.deepEqual(report.first.foes.map(m=>m[2]),[38,38]);
  await shot('first');
  await page.waitForFunction(()=>!dqbPlay.defence,null,{timeout:75000});
  report.failed=await sample();
  assert.equal(report.failed.quest,'active');
  assert.equal(report.failed.flag,false);
  assert.equal(report.failed.hp,report.failed.maxHp);
  assert.deepEqual(report.failed.foes,[]);
  await shot('failed');
  console.log('Wipe:',report.failed);
  await start();
  await page.keyboard.down('KeyY');
  for (let i=0;i<240;i++) {
    await page.waitForTimeout(350);
    const state=await sample();
    report.samples.push(state);
    if (state.wave===undefined) break;
    if (state.hp<state.maxHp && state.stock) await key('KeyH');
  }
  await page.keyboard.up('KeyY');
  report.won=await sample();
  assert.equal(report.won.quest,'ready');
  assert.equal(report.won.flag,true);
  assert.deepEqual(report.won.foes,[]);
  assert(report.won.stock<3);
  await shot('won');
  await page.reload();
  await ready();
  report.reloaded=await sample();
  assert.equal(report.reloaded.quest,'ready');
  assert.equal(report.reloaded.flag,true);
  await submit('交付');
  report.delivered=await sample();
  assert.equal(report.delivered.quest,'completed');
  report.q15=await page.evaluate(()=>dqbPlay.qaChapterQuests().find(q=>q.id===15)?.phase);
  assert.equal(report.q15,'available');
  assert.deepEqual(report.errors,[]);
  report.ok=true;
  console.log('Victory:',report.won,report.delivered,report.q15);
} catch(e) {
  report.failure=String(e);
  report.current=await sample().catch(()=>null);
  report.text=(await page.locator('body').innerText()).slice(-1200);
  await shot('failure').catch(()=>{});
  console.error(report.current,report.text);
  throw e;
} finally {
  writeFileSync(out+'/report.json',JSON.stringify(report,null,2));
  await browser.close();
}
setTimeout(()=>process.exit(),1000).unref();
