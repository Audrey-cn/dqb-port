// Isolated Edge profile. Seed a tool/material selection and aim via QA globals.
// Every placement, strike, equipment change and hand swap is a real UI action.
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const url = new URL('?chapter=1&level=stage01_01_town&qa=1&lang=zh', process.env.DQB_BASE ?? 'http://127.0.0.1:5195/');
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-hardness';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true, args: ['--use-angle=metal', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
page.setDefaultTimeout(6500);
const report = { url: url.href, version: browser.version(), errors: [], checks: [] };
const key = k => page.keyboard.press(k);
page.on('pageerror', e => report.errors.push(e.message));
page.on('response', r => {
  if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) report.errors.push(r.status() + ' ' + r.url());
});
const target = [6,2,5], feet = [6.5,2,7.5];
const ready = async () => {
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 55000 });
  await page.waitForFunction(() => window.dqbPlay && !window.dqbPlay.menuOpen && !window.dqbPlay.inFilm);
};
const count = id => page.evaluate(i => dqbPlay.inventory.count(i), id);
const state = (p=target) => page.evaluate(t => ({
  item:dqbPlay.inventory.selectedSlot?.item, tool:dqbPlay.inventory.equippedToolId,
  block:dqbStore.getBlock(...t), damage:dqbPlay.damage.get(t.join(','))??0,
  aim:document.querySelector('.target-line')?.textContent, hp:dqbPlay.playerHp, max:dqbPlay.playerMaxHp,
  hover:dqbPlay.hover, position:dqbPlayer.position,
}),p);
async function check(name,p=target,shot=false) {
  const row = {name,...await state(p)};
  report.checks.push(row);
  console.log(name, row.aim, row.block, row.damage);
  if(shot) await page.screenshot({path:join(out,name+'.png')});
  return row;
}
async function select(item) {
  const index = await page.evaluate(i => dqbPlay.inventory.slots.findIndex(s=>s?.item===i),item);
  assert(index>=0,'Missing item '+item);
  await key('Digit'+(index+1));
  await page.waitForFunction(i=>dqbPlay.inventory.selectedSlot?.item===i,item);
}
async function aim(place=false, at=target, from=feet) {
  if(!await page.evaluate(()=>document.pointerLockElement!=null)) await page.mouse.move(683,384);
  await page.evaluate(({at:[x,y,z],from:[px,py,pz],place})=>{
    const p=dqbPlayer;
    p.teleport(px,py,pz);
    // BlockDependency 1/5 uses a quarter-cell target for low plants.
    const part = dqbPlay.partAtCell.at(x,y,z);
    const height = part && [1,6].includes(part.target.key) ? .125 : .5;
    const dx=x+.5-px,dz=z+.5-pz,dy=y+(place?0:height)-p.cameraPosition(p.position.clone(),1).y;
    p.yaw=Math.atan2(-dx,-dz); p.pitch=Math.atan2(dy,Math.hypot(dx,dz));
  }, {at,from,place});
  await page.waitForFunction(({at:[x,y,z],place})=>{
    const h=dqbPlay.hover;
    return h && h.x+(place?h.nx:0)===x && h.y+(place?h.ny:0)===y && h.z+(place?h.nz:0)===z;
  },{at,place});
}
async function place(item, id) {
  await select(item);
  assert.equal((await state()).block,0);
  await aim(true);
  for(let attempt=0;attempt<2;attempt++){
    await page.mouse.down({button:'right'});await page.mouse.up({button:'right'});
    if(await page.waitForFunction(([t,v])=>dqbStore.getBlock(...t)===v,[target,id],{timeout:950}).then(()=>true,()=>false))break;
  }
  await page.waitForFunction(([t,v])=>dqbStore.getBlock(...t)===v && !dqbPlay.pendingParts.size,[target,id]);
  await aim();
}
async function equip(slot, item) {
  await key('g');
  await page.locator('.equipment-menu[open]').waitFor();
  await page.locator('.gear-slots [data-slot="'+slot+'"]').click();
  await page.locator('.gear-bag [data-item="'+item+'"]').click();
  await page.waitForFunction(([n,i])=>dqbPlay.inventory.equippedId(n)===i,[slot,item]);
  await key('Escape');
  await page.waitForFunction(()=>!dqbPlay.menuOpen);
}
async function hit(block,damage=0,at=target) {
  const before = await state(at);
  const deny = before.block===block && before.damage===damage;
  // The native ground shovel connects 1.733s into a 2s action.
  await page.waitForFunction(()=>!dqbPlay.strikes.busy,null,{timeout:3200});
  if(!await page.evaluate(()=>!!document.pointerLockElement)) await page.mouse.move(683,384);
  for(let attempt=0;attempt<2;attempt++) {
    await page.mouse.down({button:'middle'});await page.mouse.up({button:'middle'});
    if(deny){await page.waitForTimeout(180);continue;}
    if(await page.waitForFunction(({t,b,d})=>dqbStore.getBlock(...t)===b && (dqbPlay.damage.get(t.join(','))??0)===d,
      {t:at,b:block,d:damage},{timeout:before.tool===395?2800:1100}).then(()=>true,()=>false))break;
  }
  const after=await state(at);
  assert.deepEqual([after.block,after.damage],[block,damage],JSON.stringify(after));
}
async function swap(id) {
  await key('x');
  await page.waitForFunction(i=>dqbPlay.inventory.equippedToolId===i,id);
  if((await state()).block) await aim();
}
try {
  await page.goto(url.href);
  await ready();
  report.seed=await page.evaluate(()=>{
    const bag=dqbPlay.inventory;
    for(const id of [1001,1007,1309,1206,1201,310,316,317,395,376])bag.add(id,3);
    return bag.toJSON();
  });
  const start=await state();
  assert.equal(start.tool,0);
  await place(1001,2);
  const soil=await count(1001);
  assert((await state()).aim.includes('可得 ×1　持有 '+soil));
  await hit(2,2);
  assert.match((await state()).aim,/耐久 4\/6/);
  await hit(2,4); await hit(0);
  assert.equal(await count(1001),soil+1);
  await check('01-fist');
  await equip(0,310);
  await place(1001,2);
  await hit(2,3);await hit(0);
  await place(1007,8);
  assert.match((await state()).aim,/硬度 45.*等级 30/);
  const chalk=await count(1007);
  await hit(8);
  await check('02-stick-rejected',target,true);
  await equip(5,316);
  await select(1001); await aim();
  assert.match((await state()).aim,/采集需等级 60/);
  await hit(8,6);
  await swap(310);
  await hit(8,6);
  await swap(316);
  await hit(8,12);
  await check('03-mallet-no-drop',target,true);
  await hit(0);
  assert.equal(await count(1007),chalk);
  await equip(5,317);
  await place(1007,8); await select(1001);
  await hit(8,12); await hit(0);
  assert.equal(await count(1007),chalk);
  await check('04-sledge-drop');
  await swap(310);
  await place(1309,255);
  const bath=await count(1309);
  await aim(false,[7,2,5],[7.5,2,7.5]);
  await hit(255);
  await check('05-bath-rejected',target,true);
  await swap(317);
  await aim(false,[7,2,5],[7.5,2,7.5]);
  await hit(0);
  assert.equal(await count(1309),bath+1);
  assert(await page.evaluate(()=>!dqbStore.parts.at(7,2,5)));
  await place(1206,255);
  const petals=await count(406);
  assert((await state()).aim.includes('白色花瓣×1　持有 '+petals));
  await hit(0);
  assert.equal(await count(406),petals+1);
  await equip(5,395);
  await place(1206,255);
  const flower=await count(1206);
  await hit(0);
  assert.equal(await count(1206),flower+1);
  assert.equal(await count(406),petals+1);
  await place(1201,255);
  const grass=await count(1201);
  await swap(310);
  assert.match((await state()).aim,/无掉落/);
  await hit(0);
  assert.equal(await count(1201),grass);
  await swap(395);
  await place(1201,255);await hit(0);
  assert.equal(await count(1201),grass);
  await check('06-shovel');
  await equip(5,317);
  const locked=[16,2,15];
  await aim(false,locked,[16.5,3,16.5]);
  const wall=await state(locked);
  assert.match(wall.aim,/保护区域/);
  await hit(wall.block,0,locked);
  await check('07-protected',locked,true);
  await equip(3,376);
  const hp=await state();
  assert.equal(hp.max,start.max+10);
  assert.equal(hp.hp,start.hp);
  await select(1001);await key('b');
  await page.waitForTimeout(300);
  await page.reload();await ready();
  const loaded=await check('08-reload');
  assert.deepEqual([loaded.item,loaded.tool,loaded.max,loaded.hp],[1001,317,hp.max,hp.hp]);
  assert.equal(await count(1309),bath+1);
  assert.equal(await count(1007),chalk);
  const mine=new URL(url);
  mine.searchParams.set('level','stage01_04_refugees02');
  await page.goto(mine.href);
  await ready();
  await page.evaluate(()=>{
    const bag=dqbPlay.inventory;
    for(const id of [310,316])if(!bag.count(id))bag.add(id,1);
  });
  await equip(0,310);
  await key('t');
  const gather=page.locator('[data-key="gather"]');
  const magic=page.getByRole('button',{name:/消耗魔法炸弹/});
  await magic.waitFor();
  assert(await magic.isDisabled());
  const iron=await count(427), ore=await count(507);
  assert.match(await gather.textContent(),/本次可得/);
  await gather.click();
  assert.equal(await count(427),iron);
  await key('Escape');
  await page.evaluate(()=>dqbPlay.inventory.add(1397,1));
  await equip(5,316);
  await key('t');
  await gather.click();
  assert.equal(await count(427),iron+7);
  assert.equal(await count(507),ore);
  await magic.click();
  assert.equal(await count(1397),0);
  assert.equal(await count(507),ore+5);
  assert(await magic.isDisabled());
  await check('09-travel-ore',target,true);
  assert.deepEqual(report.errors,[]);
  report.ok=true;
} catch(e) {
  report.failure={message:e.stack,state:await state().catch(()=>null),text:(await page.locator('body').innerText()).slice(0,850)};
  console.error(report.failure);
  await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  process.exitCode=1;
} finally {
  writeFileSync(join(out,'hardness.json'),JSON.stringify(report,null,2));
  await browser.close();
}
