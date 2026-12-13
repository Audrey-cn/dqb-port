// Isolated Edge profile. QA globals are used only to read state and to
// position the player / aim. All inventory and quest transitions are UI actions.
import { createRequire } from 'node:module';
import { blockDevReload, plantBanner } from './plant-banner.mjs';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const url = new URL('?chapter=1&level=stage01_01_tutorial01&qa=1&lang=zh', process.env.DQB_BASE ?? 'http://127.0.0.1:4188/');
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-torch';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true, args: ['--use-angle=metal', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
page.setDefaultTimeout(10000);
const errors = [];
const log = { url: url.href, errors, actions: [], assets: [] };
page.on('pageerror', e => errors.push(e.message));
page.on('response', r => {
  if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errors.push(r.status() + ' ' + r.url());
  if (/\/assets\/index-[^/]+\.js$/.test(r.url())) log.assets.push(r.url());
});
const shot = (name) => page.screenshot({ path: join(out, 'torch-' + name + '.png') });
const ready = async (start = false) => {
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 55000 });
  await page.waitForFunction(() => !!window.dqbPlay);
  if (start) {
    const skip = async (id, text) => {
      const line = page.locator('.dialogue-text:visible').filter({hasText:text}).first();
      await line.waitFor({timeout:30000});
      const scene = await page.evaluate(() => window.dqbPlay.qaCutsceneState.sceneId);
      assert.equal(scene,id);
      log.actions.push({scene, line:await line.innerText(), key:'Escape'});
      await page.keyboard.press('Escape');
    };
    await skip(1,'龙王');
    await skip(14011,'你醒来了吗');
    await page.locator('.interact-prompt').filter({hasText:'WASD'}).waitFor();
    log.cave = await status();
    assert.deepEqual(log.cave.slots.filter(Boolean), [{item:355,count:1}]);
    await page.keyboard.press('KeyK');
    await skip(14201,'这里是过去被称作麦尔基德的地方');
    await page.waitForFunction(() => !window.dqbPlay.inFilm && window.dqbPlay.inventory.count(1403) === 1);
  }
  await page.locator('.hud-btn').first().waitFor({ state: 'visible' });
  await page.waitForFunction(() => !window.dqbPlay.menuOpen);
};
const status = () => page.evaluate(() => {
  const play = window.dqbPlay;
  const quests = play.qaChapterQuests();
  return {
    phases: [1, 2, 3, 5].map(id => quests.find(q => q.id === id)?.phase),
    door: play.qaDoorReport().results.find(r => r.side === -1 && r.x === 8 && r.z === 9),
    materials: [438,701].map(id => play.inventory.count(id)),
    torches: play.inventory.count(1278), earth: play.inventory.count(1001),
    slot: play.inventory.selectedSlot, slots: play.inventory.slots,
  };
});
const hud = name => page.getByRole('button', { name }).first().click();
const row = id => page.locator('.quest-row[data-quest="'+id+'"]');
async function quest(id, action) {
  if (!await row(id).isVisible()) await hud('委托 J');
  const ui = row(id);
  await ui.waitFor({ state: 'visible' });
  const next = action === '接受' ? 'active' : 'completed';
  await ui.getByRole('button', { name: action }).click();
  await page.locator('.quest-row.' + next + '[data-quest="'+id+'"]').waitFor({ state: 'attached' });
  if (await ui.isVisible()) await page.locator('.quest-panel .craft-close').click();
  await ui.waitFor({ state: 'hidden' });
  log.actions.push({ id, action, phases: (await status()).phases });
}
async function select(item) {
  const index = (await status()).slots.findIndex(s => s?.item === item);
  assert(index >= 0, 'missing hotbar item ' + item);
  await page.keyboard.press('Digit'+(index + 1));
  await page.waitForFunction(id => window.dqbPlay.inventory.selectedSlot?.item === id, item);
}
const repairs = [
  [[4, 2, 7], [6.5, 2, 7.5]],
  [[4, 3, 7], [6.5, 2, 7.5]],
  [[9, 3, 3], [9.5, 2, 5.5]],
  [[11, 3, 5], [9.5, 2, 5.5]],
  [[6, 3, 10], [6.5, 2, 7.5]],
];
const torch = [6,2,5];
async function place(target, feet, item, block) {
  const cell = () => page.evaluate(p => window.dqbStore.getBlock(...p), target);
  const count = () => page.evaluate(id => window.dqbPlay.inventory.count(id), item);
  const before = await count();
  assert.equal(await cell(), 0);
  if (!(await page.evaluate(() => !!document.pointerLockElement))) {
    await page.mouse.move(683, 384);
  }
  await page.evaluate(({ target: [x,y,z], feet: [px,py,pz] }) => {
    const p = window.dqbPlayer;
    p.teleport(px, py, pz);
    const dx = x + 0.5 - px, dz = z + 0.5 - pz;
    const dy = y - p.cameraPosition(p.position.clone(), 1).y;
    p.yaw = Math.atan2(-dx, -dz);
    p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  }, { target, feet });
  await page.waitForFunction(([x,y,z]) => {
    const h = window.dqbPlay.hover;
    return h && h.x+h.nx === x && h.y+h.ny === y && h.z+h.nz === z;
  }, target, { timeout: 4200 });
  const hit = await page.evaluate(() => ({ ...window.dqbPlay.hover }));
  for (let attempt=0; attempt<2; attempt++) {
    // Pointer lock may consume the first right click to regain focus.
    await page.mouse.down({button:'right'});
    await page.mouse.up({button:'right'});
    if (await page.waitForFunction(t => window.dqbStore.getBlock(...t) !== 0, target,
      {timeout: 1200}).then(() => true, () => false)) break;
  }
  const after = await count();
  log.actions.push({ target, hit, item, before, after, block: await cell() });
  assert.equal(await cell(), block);
  assert.equal(before - after, 1);
}
async function scan(id) {
  await page.keyboard.press('KeyR');
  await page.waitForFunction(n => window.dqbPlay.qaChapterQuests().find(q => q.id === n)?.phase === 'ready', id);
  await page.keyboard.press('KeyJ');
  await row(id).waitFor({ state: 'visible' });
}
async function bedroom() {
  // Use repeatable field gathering, the recipe menu and a normal bag
  // swap if the two beds do not fit in the nine visible slots.
  await quest(5, '接受');
  const travel = async level => {
    if (!await page.locator('.journey').isVisible()) await hud('旅行 T');
    await page.locator('[data-key="'+level+'"]').click();
    await page.waitForURL(new RegExp('level=' + level));
    await ready();
  };
  await travel('stage01_01_kimera');
  await hud('旅行 T');
  for (let i=0; i<6; i++) await page.locator('[data-key="gather"]').click();
  const count = id => page.evaluate(item => window.dqbPlay.inventory.count(item), id);
  assert.equal(await count(405), 6);
  await travel('stage01_01_town');
  assert.equal(await count(405), 6);
  await hud('制作 C');
  const craft = page.locator('.craft-row').filter({has:page.locator('.craft-title',{hasText:/^(干草床铺|straw mattress) ×1$/i})}).first();
  for (let i=0; i<2; i++) await craft.locator('.craft-btn').click();
  await page.locator('.craft-panel .craft-close').click();
  assert.equal(await count(405), 0);
  assert.equal(await count(1297), 2);
  if (!(await status()).slots.some(s => s?.item === 1297)) {
    await hud('旅行 T');
    await page.locator('.journey').getByRole('button', { name: /行囊换位/ }).click();
    await page.locator('.journey nav button').filter({ hasText: /干草床铺|straw mattress/i }).click();
  }
  await select(1297);
  await place([7,2,5], [7.5,2,7.5], 1297, 255);
  assert.equal((await status()).phases[3], 'active');
  await place([8,2,5], [7.5,2,7.5], 1297, 255);
  await page.waitForFunction(() => window.dqbPlay.qaDoorReport().results.some(r => r.ok && r.reason.includes('row 5,')));
  await scan(5);
  log.bedroom = await status();
  assert.equal(log.bedroom.phases[3], 'ready');
  await shot('bedroom');
  await quest(5, '交付');
  await page.reload();
  await ready();
  log.furnished = await status();
  assert.match(log.furnished.door.reason, /row 5,/);
  assert.equal(log.furnished.phases[3], 'completed');
  assert.equal(await page.evaluate(() => window.dqbPlay.qaChapterQuests().find(q=>q.id === 6).phase), 'available');
}
try {
  await blockDevReload(page,url);
  await page.goto(url.href);
  await ready(true);
  log.start = await status();
  assert.equal(log.start.phases[0], 'locked');
  assert.equal(log.start.earth,0);
  assert.deepEqual(log.start.slots.filter(Boolean), [{item:355,count:1},{item:1403,count:1}]);
  await hud('旅行 T');
  await page.locator('[data-key="stage01_01_town"]').click();
  await page.waitForURL(/level=stage01_01_town/);
  await ready();
  log.banner = await plantBanner(page);
  await quest(1, '接受');
  log.town = await status();
  assert.equal(log.town.earth,5);
  assert.deepEqual(log.town.materials,[0,0]);
  assert.equal(log.town.phases[0], 'active');
  assert(log.town.door.progress < 6);
  await select(1001);
  for (const [target, feet] of repairs) await place(target, feet, 1001, 2);
  await scan(1);
  log.repaired = await status();
  assert.equal(log.repaired.earth,0);
  assert.equal(log.repaired.door.progress,6);
  assert.equal(log.repaired.door.area,27);
  await quest(1,'交付');
  await quest(2,'接受');
  log.supplied = await status();
  assert.deepEqual(log.supplied.materials,[1,1]);
  assert.equal(log.supplied.phases[1], 'active');
  await hud('制作 C');
  const craft = page.locator('.craft-row').filter({has:page.locator('.craft-title',{hasText:/^(火把|torch) ×5$/i})}).first();
  await craft.waitFor({state:'visible'});
  log.recipe = await craft.innerText();
  await craft.scrollIntoViewIfNeeded();
  await shot('recipe');
  await craft.locator('.craft-btn').click();
  await page.waitForFunction(() => window.dqbPlay.inventory.count(1278) === 5);
  log.crafted = await status();
  assert.deepEqual(log.crafted.materials, [0,0]);
  assert.equal(log.crafted.phases[1], 'ready');
  await page.locator('.craft-panel .craft-close').click();
  await quest(2,'交付');
  await quest(3,'接受');
  assert.equal((await status()).phases[2], 'active');
  await select(1278);
  await place(torch, [6.5,2,7.5], 1278, 255);
  await page.waitForFunction(() => window.dqbPlay.qaDoorReport().results.some(r=>r.ok && r.area===27));
  await scan(3);
  log.lit = await status();
  assert.equal(log.lit.torches,4);
  assert(log.lit.door.ok);
  assert.equal(log.lit.door.progress,7);
  await shot('lit');
  await quest(3,'交付');
  log.delivered = await status();
  assert.deepEqual(log.delivered.phases, ['completed','completed','completed','available']);
  await page.reload();
  await ready();
  log.resumed = await status();
  assert.deepEqual(log.resumed.phases, log.delivered.phases);
  assert.equal(log.resumed.torches,4);
  assert(log.resumed.door.ok);
  assert.equal(await page.evaluate(t => window.dqbStore.getBlock(...t), torch),255);
  await hud('委托 J');
  await shot('resumed');
  if (process.argv.includes('--bedroom')) await bedroom();
  assert.deepEqual(errors, []);
  log.ok = true;
  console.log(JSON.stringify({ok:true, phases:log.resumed.phases,room:log.resumed.door,
    torches:log.resumed.torches, bedroom:log.furnished?.door, assets:[...new Set(log.assets)]}));
} catch (e) {
  log.failure = String(e);
  log.last = await status().catch(() => null);
  log.hover = await page.evaluate(() => window.dqbPlay?.hover).catch(() => null);
  log.screen = (await page.locator('body').innerText()).slice(0, 800);
  console.error({last:log.last,hover:log.hover,screen:log.screen,errors,actions:log.actions.slice(-2)});
  await shot('failure').catch(() => {});
  throw e;
} finally {
  writeFileSync(join(out, 'torch.json'), JSON.stringify(log,null,2));
  // On macOS Edge's updater may hold stderr long after the browser exits.
  // Start the watchdog before close(), which itself can wait for that pipe.
  const watchdog = setTimeout(() => {
    console.error('Edge teardown timed out after writing the receipt');
    process.exit(1);
  }, 30000);
  watchdog.unref();
  await browser.close();
  clearTimeout(watchdog);
}
setTimeout(() => process.exit(), 1000).unref();
