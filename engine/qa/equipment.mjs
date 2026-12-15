import {enterTitle} from './title-entry.mjs';
// Desktop gear. First use only the original Chapter 2 starting inventory.
// A separate QA profile exercises late-game gear in a full overflow bag.
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:5192/';
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-equipment';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({
  headless:true,executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  args:['--use-angle=metal','--no-first-run'],
});
const report={base,browser:browser.version(),checks:[],errors:[],assets:[]};
let page;
const fresh=async()=>{
  const p=await browser.newPage({viewport:{width:1366,height:768}});
  p.setDefaultTimeout(15000);
  p.on('pageerror',e=>report.errors.push(e.message));
  p.on('console',m=>{if(m.text().startsWith('[equipment]')||m.text().includes('Player model unavailable'))report.errors.push(m.text());});
  p.on('response',r=>{
    const path=new URL(r.url()).pathname;
    if(r.status()>=400 && path!=='/favicon.ico') report.errors.push(path+' '+r.status());
    if(path.includes('/equipment/')) report.assets.push(path.split('/').pop());
  });
  return p;
};
const shot=async name=>{
  await page.waitForTimeout(470);
  await page.screenshot({path:join(out,name+'.png')});
  const check=await page.evaluate(name=>({
    name,menu:document.querySelector('dialog.equipment-menu')?.open===true,
    current:document.querySelector('.gear-status strong')?.textContent,
    slots:[...document.querySelectorAll('.gear-slots nav button')].map(b=>b.innerText),
    model:window.dqbChase?.actor?.userData?.equipment,
  }),name);
  report.checks.push(check);
  console.log(check.name,check.current,check.model??'ordinary');
};
const key=code=>page.keyboard.press(code);
const slot=n=>page.locator('.gear-slots [data-slot="'+n+'"]');
const item=id=>page.locator('.gear-bag [data-item="'+id+'"]');
const active=async(text)=>page.locator('.gear-status strong').filter({hasText:text}).waitFor();
async function ready() {
  await page.locator('#loading').waitFor({state:'hidden',timeout:50000});
  const btn=page.getByRole('button',{name:'装备 G'});
  for(let i=0;i<8;i++){
    if(await btn.isVisible() && !(await page.locator('.dialogue-text:visible').count())) break;
    await key('Escape');await page.waitForTimeout(320);
  }
  await btn.waitFor({timeout:18000});
  await page.waitForTimeout(500);
}
const open=async()=>{await key('g');await page.locator('.equipment-menu[open]').waitFor();};
const close=async()=>{await key('Escape');await page.locator('.equipment-menu').waitFor({state:'detached'});};
const model=async key=>page.waitForFunction(key=>window.dqbChase?.actor?.userData?.equipment===key,key);
try {
  page=await fresh();
  await page.goto(new URL('?chapter=2&lang=zh',base).href);
  await ready();
  assert.equal(await page.evaluate(()=>!!window.dqbPlay),false);
  await open();
  await shot('01-starter');
  const starter=await slot(0).locator('strong').textContent(), hammer=await slot(5).locator('strong').textContent();
  assert.notEqual(starter,'未装备');
  assert.notEqual(hammer,'未装备');
  await active(starter);
  await slot(2).click();
  await key('Backspace');
  assert.equal(await slot(2).locator('strong').textContent(),'未装备');
  await shot('02-removed');
  await key('ArrowRight');
  await key('Enter');
  await item(349).waitFor();
  assert(await item(349).isDisabled());
  await key('x');
  await active(hammer);
  await shot('03-switched');
  await close();
  await key('x');
  await page.getByRole('button',{name:'装备 G'}).click();
  await active(starter);
  await slot(0).click();
  await page.locator('.gear-remove').click();
  await active(hammer);
  await close();
  await page.reload();
  await ready();
  await open();
  await active(hammer);
  assert.equal(await slot(0).locator('strong').textContent(),'未装备');
  await slot(0).click();
  await item(301).click();
  await active(starter);
  await shot('04-restored');
  await close();
  await key('i');
  await page.locator('.lab-inv-cell').nth(1).click();
  const grid=await page.locator('#uilab-screens').innerText();
  assert(!/placeholder|empty|×0/.test(grid),grid);
  assert(grid.includes('旅行者装') && grid.includes('已装备') && grid.includes('防御 +5'),grid);
  await page.screenshot({path:join(out,'04-inventory.png')});
  await page.locator('#uilab-screens button:visible').filter({hasText:'装备'}).first().click();
  await item(349).waitFor();
  await close();
  await key('m');
  const compass=page.locator('#uilab-screens[data-screen="map-time"]');
  await compass.locator('.lab-map-clock').waitFor();
  const text=await compass.innerText();
  assert.match(text,/第 2 章/);
  assert.match(text,/朝向/);
  assert.equal(await compass.locator('[data-path$="/Beacons"]:visible').count(),0);
  assert(!/placeholder|Quest\d|region:/.test(text),text);
  await page.screenshot({path:join(out,'04-map.png')});
  await key('Escape');
  await compass.waitFor({state:'hidden'});
  await key('t');
  await page.locator('[data-key="stage02_01_town"]').click();
  await page.waitForURL(/level=stage02_01_town/);
  await ready();
  await open();
  await active(starter);
  assert.equal(await slot(5).locator('strong').textContent(),hammer);
  await shot('05-travel');
  await page.close();

  // Only this isolated QA profile receives synthetic item pickups. Actions
  // still go through the same keyboard, modal, renderer and save callbacks.
  page=await fresh();
  await page.goto(new URL('?qa=1&lang=zh',base).href);
  await enterTitle(page);
  await page.locator('[data-appearance]').click();
  await page.getByRole('button',{name:'开始冒险'}).first().click();
  await page.waitForURL(/chapter=1/);
  await ready();
  await model('96/0/0');
  const facing=await page.evaluate(()=>dqbChase.actor.rotation.y);
  const hair=await page.evaluate(()=>dqbChase.actor.getObjectByName('n_hair_e').position.x);
  assert(Math.abs(hair+0.148994)<0.0001,'The c002 ponytail must use the hair prefab joint');
  await open();
  await shot('06-first-outfit');
  assert(Math.cos(await page.evaluate(()=>dqbChase.actor.rotation.y)-facing)<-.98);
  await close();
  await page.waitForFunction(facing=>Math.cos(dqbChase.actor.rotation.y-facing)>.98,facing);
  const before=await page.evaluate(()=>{
    const bag=dqbPlay.inventory;
    for(const id of [1001,1,406,438,310,316,395,349,362,339,376,377,312,326,317,1630]) bag.add(id,1);
    return {slots:bag.slots,overflow:bag.overflow};
  });
  assert(before.overflow.some(s=>s.item===362));
  await open();
  for(const [place,id] of [[0,310],[0,312],[1,339],[2,362],[3,376],[4,377]]) {
    await slot(place).click();await item(id).click();
  }
  await model('88/41/24');
  const slots=await page.evaluate(()=>{
    const attachments=[];
    dqbChase.actor.traverse(n=>{
      if (n.userData.weaponModel || n.userData.shieldModel) attachments.push(n.parent.name);
    });
    return attachments.sort();
  });
  assert.deepEqual(slots,['n_buki_r','n_buki_tate_l']);
  assert.equal(await page.locator('.gear-total').textContent(),'装备加成攻击 +60防御 +27体力 +10');
  await shot('07-shield-and-armour');
  await slot(2).click();await item(1630).click();
  await slot(5).click();await item(317).click();
  await model('116/13/24');
  await shot('08-costume-and-tool');
  await slot(0).click();await item(326).click();
  await model('116/17/24');
  await slot(5).click();await item(395).click();
  await model('116/35/24');
  await close();
  const after=await page.evaluate(()=>dqbPlay.inventory.toJSON());
  assert.deepEqual(after.slots,before.slots);
  assert.deepEqual(after.overflow,before.overflow);
  assert.deepEqual(after.equipment,{slots:[326,339,1630,376,377,395],active:5});
  await page.reload();
  await ready();
  await model('116/35/24');
  assert.deepEqual(await page.evaluate(()=>dqbPlay.inventory.toJSON()),after);
  await open();await shot('09-reloaded');
  assert.deepEqual(report.errors,[]);
  report.passed=true;
} catch(error) {
  report.failure=String(error);
  console.log(report.errors,await page?.evaluate(()=>({url:location.href,text:document.body.innerText.slice(-820)})).catch(()=>null));
  await page?.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  throw error;
} finally {
  writeFileSync(join(out,'equipment.json'),JSON.stringify(report,null,2));
  await browser.close();
}
