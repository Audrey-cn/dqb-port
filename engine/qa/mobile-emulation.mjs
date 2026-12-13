// Mobile-emulation smoke: Mac headless Chromium with touch + mobile flags.
// No ADB, no visible window. Screenshots stay under the gitignored artifacts dir.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_MOBILE_OUT ?? '/Users/audrey/项目/dqb-port/artifacts/qa/mobile-emul';
mkdirSync(out, { recursive: true });
const shots = '/Users/audrey/项目/dqb-port/artifacts/screenshots/mobile-emul';
mkdirSync(shots, { recursive: true });

const result = { at: new Date().toISOString(), base, viewport: { width: 960, height: 432, dpr: 2.5 }, steps: [], boxes: {}, checks: {}, audio: null, perf: {} };
const record = (name, data = {}) => { result.steps.push({ name, ...data }); };

function intersects(a, b) {
  return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
}

async function openGame(page) {
  await page.goto(new URL('?qa=1&field=1&fresh=1&video=off', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => /点击或按任意键开始|开始冒险|继续冒险/.test(document.body.innerText),
    null, { timeout: 30000 }).catch(() => {});
  await page.touchscreen.tap(480, 216);
  await page.waitForTimeout(800);
  let start = page.getByRole('button', { name: '开始冒险' }).first();
  if (!(await start.isVisible().catch(() => false))) {
    start = page.getByRole('button', { name: '继续冒险' }).first();
  }
  if (!(await start.isVisible().catch(() => false))) {
    await page.touchscreen.tap(480, 216);
    await page.waitForTimeout(1200);
    start = page.getByRole('button', { name: /开始冒险|继续冒险/ }).first();
  }
  await start.waitFor({ timeout: 15000 });
  await start.tap();
  await page.locator('.loading').waitFor({ state: 'hidden', timeout: 60000 }).catch(() => {});
  const skip = page.getByRole('button', { name: '跳过' }).first();
  for (let i = 0; i < 20; i++) {
    if (await skip.isVisible().catch(() => false)) await skip.tap();
    await page.waitForTimeout(500);
    const ready = await page.evaluate(() => !!(window.dqbPlay && !window.dqbPlay.inFilm &&
      document.querySelector('.game-hud')?.offsetParent)).catch(() => false);
    if (ready) break;
  }
  await page.waitForFunction(() => !!window.dqbPlay && !!window.dqbPlayer && !window.dqbPlay.inFilm, null, { timeout: 30000 });
  await page.waitForTimeout(800);
}

const browser = await chromium.launch({ headless: true,
  ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}) });
const context = await browser.newContext({
  viewport: { width: 960, height: 432 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2.5,
  userAgent: 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
});
const page = await context.newPage();
try {
  await openGame(page);
  record('game-loaded');
  await page.screenshot({ path: join(shots, 'hud.png') });

  const boxes = await page.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el || !el.offsetParent) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    return {
      chapter: pick('.chapter-label'), quest: pick('.quest-line'), hp: pick('.player-hp'),
      hud: pick('.hud-buttons'), jump: pick('.touch-btn.jump'), mode: pick('.touch-btn.mode'),
      expand: pick('.touch-btn.expand'), stick: pick('.stick'), hotbar: pick('.hotbar'),
      debug: !!document.querySelector('#stats')?.offsetParent,
    };
  });
  result.boxes = boxes;
  const pairs = [['jump', 'mode'], ['jump', 'expand'], ['mode', 'expand'], ['hud', 'chapter'], ['hud', 'quest'], ['hp', 'jump']];
  for (const [a, b] of pairs) {
    const av = boxes[a], bv = boxes[b];
    result.checks[a + '-' + b] = av && bv ? !intersects(av, bv) : null;
  }
  result.checks.debugHidden = boxes.debug === false;
  await page.screenshot({ path: join(shots, 'hud-boxes.png') });

  // Real touch drag on the virtual stick via CDP touch events.
  const stick = boxes.stick;
  if (stick) {
    const before = await page.evaluate(() => ({ x: dqbPlayer.position.x, y: dqbPlayer.position.y, z: dqbPlayer.position.z }));
    const cx = Math.round(stick.left + stick.width / 2), cy = Math.round(stick.top + stick.height / 2);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 14; i++) {
      await page.mouse.move(cx + i * 7, cy - i * 4);
      await page.waitForTimeout(50);
    }
    await page.mouse.up();
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => ({ x: dqbPlayer.position.x, y: dqbPlayer.position.y, z: dqbPlayer.position.z }));
    result.joystick = { before, after, moved: Math.hypot(after.x - before.x, after.z - before.z) > 0.05 };
  }
  const hint = await page.locator('.quest-line').innerText().catch(() => '');
  record('joystick', { hint });
  await page.screenshot({ path: join(shots, 'joystick.png') });

  // Touch action cluster (aria labels are English, so target the classes).
  for (const action of ['dig', 'attack', 'place', 'interact']) {
    const button = page.locator('.touch-btn.action.' + action).first();
    const visible = await button.isVisible().catch(() => false);
    if (visible) await button.tap();
    await page.waitForTimeout(300);
    record('touch-' + action, { visible });
  }
  await page.screenshot({ path: join(shots, 'actions.png') });

  // ---------------------------------------------------------------------
  // Real touch action assertions: the buttons must change world state.
  // ---------------------------------------------------------------------
  const realActions = result.realActions = { dig: null, place: null, attack: null, qa: [] };
  async function aimAt(pg, dx, dz, pitches = [-0.45, -0.65, -0.9, -1.2, -1.45]) {
    for (const pitch of pitches) {
      await pg.evaluate(({ dx, dz, pitch }) => {
        dqbPlayer.yaw = Math.atan2(-dx, -dz);
        dqbPlayer.pitch = pitch;
      }, { dx, dz, pitch });
      await pg.waitForTimeout(220);
      const hover = await pg.evaluate(() => {
        const h = dqbPlay.hover;
        if (!h) return null;
        const a = { x: h.x + h.nx, y: h.y + h.ny, z: h.z + h.nz };
        return { x: h.x, y: h.y, z: h.z, nx: h.nx, ny: h.ny, nz: h.nz,
          id: dqbPlay.options.store.getBlock(h.x, h.y, h.z),
          miningLevel: dqbPlay.options.blockTable.get(dqbPlay.options.store.getBlock(h.x, h.y, h.z))?.mining?.level ?? 255,
          anchor: a,
          anchorBlock: dqbPlay.options.store.getBlock(a.x, a.y, a.z),
          anchorPart: dqbPlay.partAtCell.at(a.x, a.y, a.z) !== undefined,
          anchorFree: dqbPlay.options.store.getBlock(a.x, a.y, a.z) === 0 &&
            dqbPlay.partAtCell.at(a.x, a.y, a.z) === undefined };
      });
      if (hover && hover.id !== 0) return hover;
    }
    return null;
  }
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]];
  // Dig on a real authored-town soil cell. The fixture start level is a
  // stone platform (block 26 has mining level 254), so this opens the Chapter
  // 1 town and uses QA only to stand next to a soil block.
  const digUrl = new URL('?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh', base);
  const digPage = await context.newPage();
  const digErrors = [];
  digPage.on('pageerror', e => digErrors.push(e.message));
  try {
    await digPage.goto(digUrl.href, { waitUntil: 'domcontentloaded' });
    await digPage.waitForFunction(() => window.dqbPlay && window.dqbPlayer, null, { timeout: 60000 });
    for (let i = 0; i < 40; i++) {
      const scene = await digPage.evaluate(() => window.dqbPlay?.qaSceneState ?? null).catch(() => null);
      if (!scene) break;
      await digPage.keyboard.press('Escape');
      await digPage.waitForTimeout(180);
    }
    await digPage.waitForFunction(() => window.dqbPlay && !window.dqbPlay.inFilm &&
      window.dqbPlay.fade?.opacity < 0.02, null, { timeout: 60000 });
    const plan = await digPage.evaluate(() => {
      const p = dqbPlayer.position, store = dqbPlay.options.store;
      const soft = new Set([2, 3, 4, 5, 6, 7, 11, 15, 17]);
      const px = Math.floor(p.x), py = Math.floor(p.y), pz = Math.floor(p.z);
      for (let r = 1; r <= 6; r++) {
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          for (const dy of [0, -1, 1, -2]) {
            const x = px + dx, y = py + dy, z = pz + dz;
            if (!soft.has(store.getBlock(x, y, z)) || store.getBlock(x, y + 1, z) !== 0) continue;
            for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const ax = x + sx, az = z + sz;
              if (!dqbPlay.qaCellPassable(ax, y + 1, az)) continue;
              return { target: { x, y, z }, stand: { x: ax + 0.5, y: y + 1, z: az + 0.5 } };
            }
          }
        }
      }
      return null;
    });
    if (!plan) throw new Error('no soft authored soil block near spawn');
    await digPage.evaluate(({ target, stand }) => {
      dqbPlay.qaTeleport(stand.x, stand.y, stand.z);
      const dx = target.x + 0.5 - stand.x, dz = target.z + 0.5 - stand.z;
      const dist = Math.hypot(dx, dz);
      dqbPlayer.yaw = Math.atan2(-dx, -dz);
      dqbPlayer.pitch = Math.atan2(target.y + 0.5 - (stand.y + 1.5), dist);
    }, plan);
    realActions.qa.push('qaTeleport(next to soil)');
    await digPage.waitForTimeout(300);
    let aimed = false;
    for (let i = 0; i < 14; i++) {
      const h = await digPage.evaluate(() => {
        const hover = dqbPlay.hover;
        return hover ? { x: hover.x, y: hover.y, z: hover.z } : null;
      });
      if (h && h.x === plan.target.x && h.y === plan.target.y && h.z === plan.target.z) { aimed = true; break; }
      await digPage.evaluate(() => { dqbPlayer.pitch -= 0.1; });
      await digPage.waitForTimeout(150);
    }
    if (!aimed) throw new Error('hover did not land on the soil target');
    const before = await digPage.evaluate(t => ({
      block: dqbPlay.options.store.getBlock(t.x, t.y, t.z),
      journal: dqbPlay.options.journal.get(t.x, t.y, t.z),
    }), plan.target);
    for (let i = 0; i < 20; i++) {
      await digPage.locator('.touch-btn.action.dig').first().tap();
      await digPage.waitForTimeout(420);
      if (await digPage.evaluate(t => dqbPlay.options.store.getBlock(t.x, t.y, t.z) === 0, plan.target)) break;
    }
    await digPage.waitForTimeout(250);
    const after = await digPage.evaluate(t => ({
      block: dqbPlay.options.store.getBlock(t.x, t.y, t.z),
      journal: dqbPlay.options.journal.get(t.x, t.y, t.z),
    }), plan.target);
    realActions.dig = { ...plan, before, after };
    result.checks['real-dig'] = after.block === 0 && after.journal === 0;
    await digPage.screenshot({ path: join(shots, 'dig-real.png') });
    if (digErrors.length) throw new Error('dig pageerror: ' + digErrors.join('; '));
  } catch (error) {
    result.checks['real-dig'] = false;
    realActions.dig = { error: String(error?.message ?? error) };
  } finally {
    await digPage.close();
  }

  // Placement: use a real placeable item already in the bag; if the fresh
  // fixture has none, grant one dirt block (QA auxiliary, recorded).
  let placeable = await page.evaluate(() => {
    const items = dqbPlay.options.items, slots = dqbPlay.inventory.slots;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s) continue;
      const block = items.get(s.item)?.block ?? 0;
      if (block > 0) return { index: i, item: s.item, block, count: s.count };
    }
    return null;
  });
  if (!placeable) {
    await page.evaluate(() => dqbPlay.qaGiveItem(1001, 1));
    realActions.qa.push('qaGiveItem(1001,1)');
    placeable = await page.evaluate(() => {
      const items = dqbPlay.options.items, slots = dqbPlay.inventory.slots;
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        if (!s) continue;
        const block = items.get(s.item)?.block ?? 0;
        if (block > 0) return { index: i, item: s.item, block, count: s.count };
      }
      return null;
    });
  }
  if (placeable) {
    await page.evaluate(i => dqbPlay.selectSlot(i), placeable.index);
    let target = null;
    for (const [dx, dz] of dirs) {
      const hover = await aimAt(page, dx, dz);
      if (hover?.anchorFree) { target = hover; break; }
    }
    if (target) {
      const anchor = { x: target.x + target.nx, y: target.y + target.ny, z: target.z + target.nz };
      const before = await page.evaluate(a => ({
        block: dqbPlay.options.store.getBlock(a.x, a.y, a.z),
        count: dqbPlay.inventory.count(a.item ?? 0),
      }), { ...anchor, item: placeable.item });
      const countBefore = await page.evaluate(i => dqbPlay.inventory.count(i), placeable.item);
      await page.locator('.touch-btn.action.place').first().tap();
      await page.waitForTimeout(900);
      const after = await page.evaluate(a => ({
        block: dqbPlay.options.store.getBlock(a.x, a.y, a.z),
        count: dqbPlay.inventory.count(a.item),
      }), { ...anchor, item: placeable.item });
      realActions.place = { item: placeable.item, anchor, before: { ...before, count: countBefore }, after };
      result.checks['real-place'] = after.block === placeable.block && after.count === countBefore - 1;
      await page.screenshot({ path: join(shots, 'place-real.png') });
    } else result.checks['real-place'] = false;
  } else result.checks['real-place'] = false;

  // Attack: a real authored monster level, QA only used to position/facing.
  const combatUrl = new URL('?qa=1&world=real&chapter=1&level=stage01_02_contents02&field=1&fresh=1&video=off&lang=zh', base);
  const combat = await context.newPage();
  const combatErrors = [];
  combat.on('pageerror', e => combatErrors.push(e.message));
  try {
    await combat.goto(combatUrl.href, { waitUntil: 'domcontentloaded' });
    await combat.waitForFunction(() => window.dqbPlay && window.dqbPlayer, null, { timeout: 60000 });
    for (let i = 0; i < 40; i++) {
      const scene = await combat.evaluate(() => window.dqbPlay?.qaSceneState ?? null).catch(() => null);
      if (!scene) break;
      await combat.keyboard.press('Escape');
      await combat.waitForTimeout(180);
    }
    await combat.waitForFunction(() => window.dqbPlay && !window.dqbPlay.inFilm &&
      window.dqbPlay.fade?.opacity < 0.02, null, { timeout: 60000 });
    await combat.waitForTimeout(500);
    const monster = await combat.evaluate(() => (dqbPlay.qaMonsters() ?? []).find(m => m.alive) ?? null);
    if (!monster) throw new Error('no authored monster in stage01_02_contents02');
    const spot = await combat.evaluate(m => {
      for (let dx = 1; dx <= 2; dx++) for (let dz = 0; dz <= 2; dz++) {
        for (let y = 30; y >= 0; y--) {
          if (dqbPlay.qaCellPassable(Math.floor(m.x) + dx, y, Math.floor(m.z) + dz)) {
            return { x: Math.floor(m.x) + dx + 0.5, y, z: Math.floor(m.z) + dz + 0.5 };
          }
        }
      }
      return null;
    }, monster);
    if (!spot) throw new Error('no walkable cell next to monster');
    await combat.evaluate(({ spot, m }) => {
      dqbPlay.qaTeleport(spot.x, spot.y, spot.z);
      dqbPlayer.yaw = Math.atan2(-(m.x - spot.x), -(m.z - spot.z));
      dqbPlayer.pitch = -0.1;
    }, { spot, m: monster });
    realActions.qa.push('qaTeleport(next to monster)');
    await combat.waitForTimeout(400);
    const hpBefore = await combat.evaluate(() => dqbPlay.qaMonsters().find(m => m.alive)?.hp ?? 0);
    for (let i = 0; i < 4; i++) {
      await combat.locator('.touch-btn.action.attack').first().tap();
      await combat.waitForTimeout(700);
    }
    const hpAfter = await combat.evaluate(() => {
      const list = dqbPlay.qaMonsters();
      return list.length ? Math.min(...list.map(m => m.hp)) : 0;
    });
    realActions.attack = { monster: monster.monsterId, hpBefore, hpAfter };
    result.checks['real-attack'] = hpAfter < hpBefore;
    await combat.screenshot({ path: join(shots, 'attack-real.png') });
    if (combatErrors.length) throw new Error('combat pageerror: ' + combatErrors.join('; '));
  } catch (error) {
    result.checks['real-attack'] = false;
    realActions.attack = { error: String(error?.message ?? error) };
  } finally {
    await combat.close();
  }

  // Panels. Close the previous panel before tapping the next HUD button.
  for (const [label, selector, shot] of [['制作', '.craft-panel:not([hidden])', 'craft'],
    ['委托', '.quest-panel:not([hidden])', 'quests'], ['旅行', '.journey', 'travel']]) {
    const button = page.getByRole('button', { name: label }).first();
    if (!(await button.isVisible().catch(() => false))) { record('panel-' + label, { visible: false }); continue; }
    await button.tap();
    await page.locator(selector).first().waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(shots, shot + '.png') });
    record('panel-' + label, { open: await page.locator(selector).first().isVisible().catch(() => false) });
    if (label === '旅行') {
      const bag = page.getByRole('button', { name: '背包' }).first();
      if (await bag.isVisible().catch(() => false)) { await bag.tap(); await page.waitForTimeout(400); }
      await page.screenshot({ path: join(shots, 'inventory.png') });
      record('inventory', { open: await page.locator('.inventory-screen,.lab-inv-cell').first().isVisible().catch(() => false) });
    } else {
      const close = page.locator('.craft-panel:not([hidden]) .craft-close, .quest-panel:not([hidden]) .craft-close').first();
      if (await close.isVisible().catch(() => false)) { await close.tap(); await page.waitForTimeout(250); }
    }
  }

  result.audio = await page.evaluate(() => {
    const a = window.qa?.dqbAudio ?? window.dqbAudio;
    return a?.status ? { ready: a.isReady, codec: a.status.codec, unlocked: a.status.unlocked } : null;
  });

  // 3-minute stability with the debug overlay enabled (separate page, no ADB).
  if (process.env.DQB_MOBILE_FAST !== '1') {
  const debugPage = await context.newPage();
  await openGame(debugPage);
  const samples = [];
  for (let i = 0; i <= 6; i++) {
    await debugPage.waitForTimeout(i === 0 ? 1000 : 30000);
    samples.push(await debugPage.evaluate(() => ({
      at: performance.now() / 1000,
      stats: document.querySelector('#stats')?.textContent?.split('\n').slice(0, 3).join(' | ') ?? '',
      heap: performance.memory?.usedJSHeapSize ?? null,
    })));
  }
  result.perf = { samples };
  await debugPage.screenshot({ path: join(shots, 'debug-3min.png') });
  }
  const failed = ['real-dig', 'real-place', 'real-attack'].filter(k => result.checks[k] !== true);
  result.realActions.failed = failed;
  writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result.checks, null, 2));
  if (failed.length) {
    console.error('real touch actions failed: ' + failed.join(', '));
    process.exitCode = 1;
  }
} finally {
  await context.close();
  await browser.close();
}
