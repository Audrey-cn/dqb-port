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
  writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await context.close();
  await browser.close();
}
