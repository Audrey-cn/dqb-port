// Isolated desktop profile. Seed quest phases and stock, then use keys,
// buttons and actual clicks to check quantities and the normal (non-QA) HUD.
import {listenForInteractions} from './interaction-sounds.mjs';
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const url = new URL('?chapter=1&level=stage01_01_town&qa=1&lang=zh&standalone=1', process.env.DQB_BASE ?? 'http://127.0.0.1:5195/');
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-w21-counts';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true, args: ['--use-angle=metal', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
await listenForInteractions(page);
page.setDefaultTimeout(7000);
const report = { url: url.href, version: browser.version(), errors: [], checks: [] };
const key = k => page.keyboard.press(k);
const text = selector => page.locator(selector).first().textContent();
const stock = (...ids) => page.evaluate(ids=>ids.map(id=>dqbPlay.inventory.count(id)),ids);
const shot = async (name,selector) => {
  const line = await text(selector);
  console.log(name,line);
  report.checks.push({name,line});
  await page.screenshot({path:join(out,name+'.png')});
  return line;
};
const loaded = () => page.locator('#loading').waitFor({ state: 'hidden', timeout: 55000 });
const ready = () => page.waitForFunction(()=>window.dqbPlay && !window.dqbPlay.menuOpen && !window.dqbPlay.inFilm);
page.on('pageerror', e => report.errors.push(e.message));
page.on('response', r => {
  if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) report.errors.push(r.status() + ' ' + r.url());
});
try {
  await page.goto(url.href);
  await loaded();
  await ready();
  report.seed = await page.evaluate(()=>{
    const p=dqbPlay, bag=p.inventory;
    p.questPhases.set(6,'active');
    p.questPhases.set(2,'active');
    p.questPhases.set(15,'active');
    for (const [id,n] of [[1001,7],[438,3],[701,2],[124,6]]) bag.add(id,n);
    for (const id of [1,2,406,427,310,316]) {
      if (!bag.slots.includes(null)) break;
      if (p.options.items.has(id)) bag.add(id,1);
    }
    bag.add(405,2);
    p.afterInventoryChange();
    return bag.toJSON();
  });
  assert.deepEqual(report.seed.overflow,[{item:405,count:2}]);
  assert.match(await text('.hotbar-overflow'),/行囊 1 种/);
  await key('c');
  const bed = '.craft-row[data-recipe="44"]';
  const torch = '.craft-row[data-recipe="4"]';
  await page.locator(bed).waitFor();
  assert.deepEqual(await stock(405),[2]);
  await page.locator(bed).evaluate(row=>row.scrollIntoView({block:"center"}));
  const partial=await shot('01-shortage',bed);
  assert.match(partial,/持有 2 \/ 需 3/);
  assert.match(partial,/还缺 [^×]+×1/);
  assert(await page.locator(bed+' .craft-btn').isDisabled());
  await page.evaluate(()=>dqbPlay.qaGiveItem(405,5));
  assert.match(await text(bed),/可制作 2 次/);
  await page.evaluate(()=>window.interactionSounds.length=0);
  await page.locator(bed+' .craft-btn').click();
  assert.deepEqual(await stock(405,1297),[4,1]);
  assert.match(await shot('02-bag-craft',bed),/成品持有 1.*可制作 1 次.*持有 4 \/ 需 3/);
  assert.match(await text(torch),/火把 ×5.*成品持有 0.*可制作 2 次/);
  await page.waitForFunction(()=>interactionSounds.some(e=>e.cue==='se_Item'));
  report.bedSounds=await page.evaluate(()=>interactionSounds.splice(0));
  assert.deepEqual(report.bedSounds.map(e=>e.cue),['se_kettei_craft','se_item_pickup','se_Item']);
  await page.locator(torch+' .craft-btn').click();
  assert.deepEqual(await stock(438,701,1278),[2,1,5]);
  assert.match(await shot('03-torch',torch),/成品持有 5.*可制作 1 次/);
  await page.waitForTimeout(1100);
  report.torchSounds=await page.evaluate(()=>interactionSounds.splice(0));
  assert.equal(report.torchSounds[0]?.cue,'se_kettei_craft');
  assert.ok(!report.torchSounds.some(e=>e.cue==='se_kettei'));
  for(const cue of ['se_item_pickup','se_Item'])assert.ok(report.torchSounds.filter(e=>e.cue===cue).length>=2);
  await page.locator('.craft-panel .craft-close').click();
  await ready();
  await key('j');
  const q2 = '.quest-row[data-quest="2"]';
  const q6 = '.quest-row[data-quest="6"]';
  await page.locator(q6).waitFor();
  assert.match(await text(q2),/已制 1 \/ 需 1 次，每次产出 5 个/);
  assert.match(await shot('04-trade',q6),/持有 6 \/ 需交出 5/);
  await page.locator(q6+' button').click();
  const dialogue=page.locator('.dialogue-box:visible');
  const total=await page.evaluate(()=>dqbPlay.dialogue.lines.length);
  for(let i=1;i<=total;i++){
    await dialogue.locator('.dialogue-meta').getByText(i+'/'+total,{exact:true}).waitFor();
    if(await dialogue.locator('.dialogue-text').getAttribute('aria-busy')==='true')
      await dialogue.locator('.dialogue-text').click();
    await dialogue.locator('.dialogue-text[aria-busy=false]').waitFor();
    assert.deepEqual(await stock(124),[6]);
    if(i===1||i===total)await dialogue.locator('button.action').click();
    else await dialogue.locator('button.dialogue-btn').first().click();
  }
  await dialogue.waitFor({state:'hidden'});
  await page.waitForFunction(()=>!dqbPlay.dialogue);
  assert.deepEqual(await stock(124),[4]); // -5, then reward +3
  await key('j');
  await page.locator(q6).waitFor();
  assert.doesNotMatch(await text(q6),/需交出/);
  await page.locator(q2+' button').click();
  assert.deepEqual(await stock(438),[3]); // q2 rewards one branch
  await key('Escape'); await ready();
  const soilIndex=report.seed.slots.findIndex(s=>s?.item===1001);
  await key('Digit'+(soilIndex+1));
  await page.waitForFunction(()=>dqbPlay.inventory.selectedSlot?.item===1001);
  assert.equal(await text('.hotbar-slot.selected .slot-count'),'×7');
  await key('i');
  await page.locator('.inventory-info').waitFor();
  assert.match(await shot('05-inventory','.inventory-info'),/×7/);
  await key('Escape'); await ready();
  await page.mouse.move(683,384);
  await page.evaluate(()=>{
    const p=dqbPlayer;
    p.teleport(6.5,2,7.5); p.yaw=0;
    p.pitch=Math.atan2(2-p.cameraPosition(p.position.clone(),1).y,2);
  });
  await page.waitForFunction(()=>{const h=dqbPlay.hover;return h?.x===6&&h.y===1&&h.z===5;});
  assert.match(await text('.target-line'),/可得 .*×1.*持有 7 \/ 需 3/); // q15, recipe 12
  for(let tries=0;tries<2;tries++) {
    await page.mouse.down(); await page.mouse.up();
    if (await page.waitForFunction(()=>dqbPlay.damage.get('6,1,5')===2,null,{timeout:900}).then(()=>true,()=>false)) break;
  }
  assert.match(await shot('06-target','.target-line'),/耐久 4\/6[\s\S]*持有 7/);
  await key('b');
  await page.waitForTimeout(350);
  await page.reload(); await loaded(); await ready();
  assert.deepEqual(await stock(405,1297,438,701,1278,124,1001),[4,1,3,1,5,4,7]);
  // The desktop uses a separate storage namespace. Seed this fresh, private
  // browser context only, with exactly the snapshot just verified above.
  await page.evaluate(()=>{
    const entries=Object.entries(localStorage).filter(([key])=>key.startsWith('dqb.') && key.includes('.qa'));
    if (!entries.length) throw Error('No isolated snapshot');
    for (const [key,value] of entries) {
      const dest=key.replace('.qa','');
      if (localStorage.getItem(dest)!==null) throw Error('Expected unused profile');
      localStorage.setItem(dest,value);
    }
  });
  const normal = new URL(url);
  normal.searchParams.delete('qa');
  await page.goto(normal.href); await loaded();
  await page.waitForFunction(()=>!document.body.classList.contains('diagnostics')&&document.querySelector('.target-line')?.textContent.includes('持有 7'));
  const box = await page.locator('.target-line').boundingBox();
  assert(box && box.x<30 && box.y>650 && box.y+box.height<=768);
  assert.match(await shot('07-desktop','.target-line'),/持有 7 \/ 需 3/);
  assert.deepEqual(report.errors,[]);
  report.ok=true;
} catch (e) {
  report.failure={message:e.stack,text:(await page.locator('body').innerText()).slice(0,950)};
  console.error(report.failure);
  await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  process.exitCode=1;
} finally {
  writeFileSync(join(out,'counts.json'),JSON.stringify(report,null,2));
  await browser.close();
}
