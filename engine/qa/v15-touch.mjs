// v1.5 Stage 2 QA: fan layout (852x393 / 915x412), floating stick, custom
// layout editor persistence, and real touch dig/place/attack. Headless only.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const out = join(root, 'qa/v1.5-touch');
const shots = join(root, 'screenshots/v1.5-touch');
mkdirSync(out, { recursive: true });
mkdirSync(shots, { recursive: true });

const result = { at: new Date().toISOString(), base, viewports: {}, editor: {}, real: { qa: [] }, checks: {}, errors: [] };
const shot = (page, name) => page.screenshot({ path: join(shots, name + '.png') });

async function waitGame(page) {
  for (let i = 0; i < 90; i++) {
    if (await page.evaluate(() => !!(window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm)).catch(() => false)) break;
    const skip = page.getByRole('button', { name: '跳过' }).first();
    if (await skip.isVisible().catch(() => false)) await skip.tap({ force: true }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  await page.waitForTimeout(500);
}

async function openGame(page) {
  await page.goto(new URL('?qa=1&field=1&fresh=1&video=off', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);
  const tap = async (locator) => {
    if (!(await locator.isVisible().catch(() => false))) return false;
    await locator.tap({ force: true }).catch(async () => { await locator.click({ force: true }).catch(() => {}); });
    return true;
  };
  await tap(page.getByRole('button', { name: /点击或按任意键开始/ }).first());
  await page.waitForTimeout(1000);
  for (let i = 0; i < 8; i++) {
    if (await tap(page.getByRole('button', { name: /开始冒险|继续冒险/ }).first())) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(600);
  await waitGame(page);
}

async function touchDrag(page, from, to, steps = 10) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps, id: 1 }],
    });
    await page.waitForTimeout(25);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach().catch(() => {});
}

function intersects(a, b) {
  return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
}

async function ballBoxes(page) {
  return page.evaluate(() => {
    const balls = ['attack', 'dig', 'place', 'jump', 'interact', 'mode'];
    const box = (element) => {
      const r = element.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    return balls.map((id) => {
      const element = document.querySelector(`.touch-btn[data-ball="${id}"]`);
      return { id, visible: !!element && element.getClientRects().length > 0, box: element ? box(element) : null };
    });
  });
}

function fanChecks(balls, width, height) {
  const issues = [];
  for (const ball of balls) {
    if (!ball.visible || !ball.box) { issues.push(`${ball.id} invisible`); continue; }
    if (ball.box.left < 0 || ball.box.top < 0 || ball.box.right > width || ball.box.bottom > height) {
      issues.push(`${ball.id} outside viewport`);
    }
  }
  // Balls are circular: tangent bounding boxes may share a transparent corner
  // pixel. Compare centre distance against the circular radii instead.
  for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
    const a = balls[i], b = balls[j];
    if (!a.box || !b.box) continue;
    const dx = (a.box.left + a.box.right) / 2 - (b.box.left + b.box.right) / 2;
    const dy = (a.box.top + a.box.bottom) / 2 - (b.box.top + b.box.bottom) / 2;
    const need = (a.box.width + b.box.width) / 2 - 1;
    if (Math.hypot(dx, dy) < need) issues.push(`${a.id}-${b.id} overlap`);
  }
  return issues;
}

const browser = await chromium.launch({ headless: true, ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}) });

async function touchContext(width, height) {
  return browser.newContext({
    viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.5,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
  });
}

try {
  // ---- A. 852x393 fan + stick + editor persistence -------------------------
  {
    const context = await touchContext(852, 393);
    const page = await context.newPage();
    page.on('pageerror', (error) => result.errors.push('pageerror: ' + error.message));
    await openGame(page);
    result.viewports['852x393'] = { mode: await page.evaluate(() => document.body.dataset.inputMode) };
    result.checks.touchDefaultMode = result.viewports['852x393'].mode === 'touch';

    const balls = await ballBoxes(page);
    result.viewports['852x393'].balls = balls;
    const issues = fanChecks(balls, 852, 393);
    result.viewports['852x393'].issues = issues;
    result.checks.fanNoOverlap852 = issues.length === 0;
    await shot(page, 'fan-852x393');

    // Floating stick: press anywhere on the left half.
    const before = await page.evaluate(() => ({ x: dqbPlayer.position.x, z: dqbPlayer.position.z }));
    await touchDrag(page, { x: 120, y: 250 }, { x: 190, y: 205 });
    await page.waitForTimeout(900);
    const after = await page.evaluate(() => ({ x: dqbPlayer.position.x, z: dqbPlayer.position.z }));
    result.viewports['852x393'].stick = { before, after, moved: Math.hypot(after.x - before.x, after.z - before.z) };
    result.checks.floatingStickMoves = result.viewports['852x393'].stick.moved > 0.05;
    await shot(page, 'stick-drag');

    // Editor entry through the on-screen corner button.
    await page.locator('.touch-btn.customize').first().tap({ force: true }).catch(() => {});
    await page.waitForTimeout(400);
    const opened = await page.evaluate(() => ({
      open: !!window.dqbTouchEditor?.isOpen,
      menuOpen: !!dqbPlay.menuOpen,
      overlay: (() => { const el = document.querySelector('.touch-editor'); return !!el && !el.hidden; })(),
    }));
    result.editor.opened = opened;
    result.checks.editorPausesWorld = opened.open === true && opened.menuOpen === true;
    const paused0 = await page.evaluate(() => ({ x: dqbPlayer.position.x, z: dqbPlayer.position.z }));
    await page.waitForTimeout(600);
    const paused1 = await page.evaluate(() => ({ x: dqbPlayer.position.x, z: dqbPlayer.position.z }));
    result.editor.paused = { paused0, paused1 };
    result.checks.editorFreezesPlayer = Math.hypot(paused1.x - paused0.x, paused1.z - paused0.z) < 0.01;

    // Drag the primary ball with a real touch gesture.
    const attack = (await ballBoxes(page)).find((b) => b.id === 'attack').box;
    await touchDrag(page,
      { x: attack.left + attack.width / 2, y: attack.top + attack.height / 2 },
      { x: attack.left + attack.width / 2 - 70, y: attack.top + attack.height / 2 - 50 });
    await page.waitForTimeout(400);
    const saved0 = await page.evaluate(() => JSON.parse(localStorage.getItem('dqb.touch.layout.landscape.v1')));
    result.editor.afterDrag = saved0?.balls?.attack;
    result.checks.editorDragPersistsBall = !!saved0 && saved0.balls.attack.cx < 0.85;

    // Scale + opacity sliders.
    await page.evaluate(() => {
      const scale = document.querySelector('[data-te="scale"]');
      scale.value = '120';
      scale.dispatchEvent(new Event('input', { bubbles: true }));
      const opacity = document.querySelector('[data-te="opacity"]');
      opacity.value = '60';
      opacity.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(300);
    const saved1 = await page.evaluate(() => JSON.parse(localStorage.getItem('dqb.touch.layout.landscape.v1')));
    result.editor.afterSliders = saved1?.balls?.attack;
    result.checks.editorSlidersPersist = saved1?.balls?.attack?.scale === 1.2 && saved1?.balls?.attack?.opacity === 0.6;
    await shot(page, 'editor-open');
    await page.locator('[data-te="done"]').first().click({ force: true }).catch(async () => {
      await page.locator('[data-te="done"]').first().tap({ force: true }).catch(() => {});
    });
    await page.waitForTimeout(400);
    const closed = await page.evaluate(() => ({ open: !!window.dqbTouchEditor?.isOpen, menuOpen: !!dqbPlay.menuOpen }));
    result.editor.closed = closed;
    result.checks.editorCloseUnpauses = closed.open === false && closed.menuOpen === false;

    // Reload in the same origin: the saved layout must survive.
    const saved = saved1.balls.attack;
    await openGame(page);
    const attackBox = (await ballBoxes(page)).find((b) => b.id === 'attack').box;
    const expected = { x: saved.cx * 852, y: saved.cy * 393 };
    const actual = attackBox ? { x: attackBox.left + attackBox.width / 2, y: attackBox.top + attackBox.height / 2 } : null;
    result.editor.reload = { expected, actual, scale: saved.scale, opacity: saved.opacity };
    result.checks.editorPersistsAcrossReload = !!actual &&
      Math.hypot(actual.x - expected.x, actual.y - expected.y) < 4;
    await shot(page, 'fan-after-reload');

    await context.close();
  }

  // ---- B. 915x412 fan -------------------------------------------------------
  {
    const context = await touchContext(915, 412);
    const page = await context.newPage();
    page.on('pageerror', (error) => result.errors.push('pageerror: ' + error.message));
    await openGame(page);
    const balls = await ballBoxes(page);
    result.viewports['915x412'] = { mode: await page.evaluate(() => document.body.dataset.inputMode), balls };
    const issues = fanChecks(balls, 915, 412);
    result.viewports['915x412'].issues = issues;
    result.checks.fanNoOverlap915 = issues.length === 0;
    await shot(page, 'fan-915x412');
    await context.close();
  }

  // ---- C. real dig / place on the authored town ---------------------------
  {
    const context = await touchContext(852, 393);
    const page = await context.newPage();
    page.on('pageerror', (error) => result.errors.push('pageerror: ' + error.message));
    await page.goto(new URL('?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh', base).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.dqbPlay && window.dqbPlayer, null, { timeout: 60000 });
    for (let i = 0; i < 40; i++) {
      if (!(await page.evaluate(() => window.dqbPlay?.qaSceneState ?? null))) break;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(160);
    }
    await page.waitForFunction(() => window.dqbPlay && !dqbPlay.inFilm && dqbPlay.fade?.opacity < 0.02, null, { timeout: 60000 });
    await page.waitForTimeout(300);
    // Escape presses switch the input state to keyboard; one touch restores it.
    await page.touchscreen.tap(426, 236);
    await page.waitForTimeout(300);
    const plan = await page.evaluate(() => {
      const p = dqbPlayer.position, store = dqbPlay.options.store;
      const soft = new Set([2, 3, 4, 5, 6, 7, 11, 15, 17]);
      const px = Math.floor(p.x), py = Math.floor(p.y), pz = Math.floor(p.z);
      for (let r = 1; r <= 6; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        for (const dy of [0, -1, 1, -2]) {
          const x = px + dx, y = py + dy, z = pz + dz;
          if (!soft.has(store.getBlock(x, y, z)) || store.getBlock(x, y + 1, z) !== 0) continue;
          for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (!dqbPlay.qaCellPassable(x + sx, y + 1, z + sz)) continue;
            return { target: { x, y, z }, stand: { x: x + sx + 0.5, y: y + 1, z: z + sz + 0.5 } };
          }
        }
      }
      return null;
    });
    if (!plan) throw new Error('no soft soil near spawn');
    await page.evaluate(({ target, stand }) => {
      dqbPlay.qaTeleport(stand.x, stand.y, stand.z);
      const dx = target.x + 0.5 - stand.x, dz = target.z + 0.5 - stand.z;
      dqbPlayer.yaw = Math.atan2(-dx, -dz);
      dqbPlayer.pitch = Math.atan2(target.y + 0.5 - (stand.y + 1.5), Math.hypot(dx, dz));
    }, plan);
    result.real.qa.push('qaTeleport(soil)');
    await page.waitForTimeout(400);
    for (let i = 0; i < 14; i++) {
      const h = await page.evaluate(() => { const h = dqbPlay.hover; return h && [h.x, h.y, h.z]; });
      if (h && h[0] === plan.target.x && h[1] === plan.target.y && h[2] === plan.target.z) break;
      await page.evaluate(() => { dqbPlayer.pitch -= 0.1; });
      await page.waitForTimeout(140);
    }
    for (let i = 0; i < 20; i++) {
      await page.locator('.touch-btn.action.dig').first().tap({ force: true });
      await page.waitForTimeout(400);
      if (await page.evaluate(t => dqbPlay.options.store.getBlock(t.x, t.y, t.z) === 0, plan.target)) break;
    }
    const dug = await page.evaluate(t => dqbPlay.options.store.getBlock(t.x, t.y, t.z) === 0, plan.target);
    result.real.dig = { plan, dug };
    result.checks.realDig = dug === true;
    await shot(page, 'real-dig');

    // Place: grant one soil block, select it, aim and tap 放置.
    await page.evaluate(() => dqbPlay.qaGiveItem(1001, 2));
    result.real.qa.push('qaGiveItem(1001,2)');
    const index = await page.evaluate(() => {
      const items = dqbPlay.options.items;
      return dqbPlay.inventory.slots.findIndex((s) => s && (items.get(s.item)?.block ?? 0) > 0);
    });
    await page.evaluate((i) => dqbPlay.selectSlot(i), index);
    let placed = false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      await page.evaluate(({ dx, dz }) => { dqbPlayer.yaw = Math.atan2(-dx, -dz); dqbPlayer.pitch = -0.7; }, { dx, dz });
      await page.waitForTimeout(250);
      if (!(await page.evaluate(() => { return !!dqbPlay.hover; }))) continue;
      const count0 = await page.evaluate(() => dqbPlay.inventory.count(1001));
      await page.locator('.touch-btn.action.place').first().tap({ force: true });
      await page.waitForTimeout(800);
      const count1 = await page.evaluate(() => dqbPlay.inventory.count(1001));
      if (count1 < count0) { placed = true; result.real.place = { before: count0, after: count1 }; break; }
    }
    result.checks.realPlace = placed;
    await shot(page, 'real-place');
    await context.close();
  }

  // ---- D. real attack ------------------------------------------------------
  {
    const context = await touchContext(852, 393);
    const page = await context.newPage();
    page.on('pageerror', (error) => result.errors.push('pageerror: ' + error.message));
    await page.goto(new URL('?qa=1&world=real&chapter=1&level=stage01_02_contents02&field=1&fresh=1&video=off&lang=zh', base).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.dqbPlay && window.dqbPlayer, null, { timeout: 60000 });
    for (let i = 0; i < 40; i++) {
      if (!(await page.evaluate(() => window.dqbPlay?.qaSceneState ?? null))) break;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(160);
    }
    await page.waitForFunction(() => window.dqbPlay && !dqbPlay.inFilm && dqbPlay.fade?.opacity < 0.02, null, { timeout: 60000 });
    await page.waitForTimeout(300);
    await page.touchscreen.tap(426, 236);
    await page.waitForTimeout(300);
    const monster = await page.evaluate(() => (dqbPlay.qaMonsters() ?? []).find((m) => m.alive) ?? null);
    if (monster) {
      const spot = await page.evaluate((m) => {
        for (let dx = 1; dx <= 2; dx++) for (let dz = 0; dz <= 2; dz++) {
          for (let y = 30; y >= 0; y--) {
            if (dqbPlay.qaCellPassable(Math.floor(m.x) + dx, y, Math.floor(m.z) + dz)) {
              return { x: Math.floor(m.x) + dx + 0.5, y, z: Math.floor(m.z) + dz + 0.5 };
            }
          }
        }
        return null;
      }, monster);
      if (spot) {
        await page.evaluate(({ spot, m }) => {
          dqbPlay.qaTeleport(spot.x, spot.y, spot.z);
          dqbPlayer.yaw = Math.atan2(-(m.x - spot.x), -(m.z - spot.z));
          dqbPlayer.pitch = -0.1;
        }, { spot, m: monster });
        result.real.qa.push('qaTeleport(monster)');
        await page.waitForTimeout(400);
        const hp0 = await page.evaluate(() => dqbPlay.qaMonsters().find((m) => m.alive)?.hp ?? 0);
        for (let i = 0; i < 4; i++) {
          await page.locator('.touch-btn.action.attack').first().tap({ force: true });
          await page.waitForTimeout(650);
        }
        const hp1 = await page.evaluate(() => Math.min(...(dqbPlay.qaMonsters() ?? []).map((m) => m.hp)));
        result.real.attack = { monster: monster.monsterId, hp0, hp1 };
        result.checks.realAttack = hp1 < hp0;
      }
    }
    await shot(page, 'real-attack');
    await context.close();
  }
} catch (error) {
  result.errors.push(String(error && error.stack ? error.stack : error));
} finally {
  await browser.close();
}

const failed = Object.entries(result.checks).filter(([, value]) => value !== true);
result.ok = failed.length === 0 && result.errors.length === 0;
result.failedChecks = failed.map(([name]) => name);
writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ok: result.ok, failed: result.failedChecks, checks: result.checks, errors: result.errors }, null, 2));
process.exit(result.ok ? 0 : 1);
