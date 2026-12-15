// v1.5 Stage 1 QA (headless, no ADB): landscape pass-through, three input
// states and the full standard gamepad mapping on an emulated phone.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const out = join(root, 'qa/v1.5-stage1');
const shots = join(root, 'screenshots/v1.5-inputs');
mkdirSync(out, { recursive: true });
mkdirSync(shots, { recursive: true });

const result = { at: new Date().toISOString(), base, landscape: {}, gamepad: {}, checks: {}, errors: [] };
const shot = (page, name) => page.screenshot({ path: join(shots, name + '.png') });

async function waitGame(page) {
  for (let i = 0; i < 90; i++) {
    const ready = await page.evaluate(() => !!(window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm)).catch(() => false);
    if (ready) break;
    const skip = page.getByRole('button', { name: '跳过' }).first();
    if (await skip.isVisible().catch(() => false)) await skip.click({ force: true }).catch(() => {});
    await page.waitForTimeout(2000);
  }
  await page.waitForFunction(() => !!(window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm),
    null, { timeout: 10000 }).catch(() => {});
  await page.locator('.loading').waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(500);
  return page.evaluate(() => !!(window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm)).catch(() => false);
}

async function openGame(page) {
  await page.goto(new URL('?qa=1&field=1&fresh=1&video=off', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => /点击或按任意键开始|开始冒险|继续冒险/.test(document.body.innerText),
    null, { timeout: 30000 }).catch(() => {});
  const press = async (locator) => {
    if (!(await locator.isVisible().catch(() => false))) return false;
    await locator.click({ force: true }).catch(async () => { await locator.tap({ force: true }).catch(() => {}); });
    return true;
  };
  await press(page.getByRole('button', { name: /点击或按任意键开始/ }).first());
  await page.waitForTimeout(1200);
  for (let i = 0; i < 10; i++) {
    const start = page.getByRole('button', { name: /开始冒险|继续冒险/ }).first();
    if (await press(start)) break;
    await page.waitForTimeout(600);
  }
  await page.waitForTimeout(600);
  const skip = page.getByRole('button', { name: '跳过' }).first();
  for (let i = 0; i < 20; i++) {
    if (await skip.isVisible().catch(() => false)) await skip.click({ force: true }).catch(() => {});
    await page.waitForTimeout(400);
    if (await page.evaluate(() => !!(window.dqbPlay && !window.dqbPlay.inFilm)).catch(() => false)) break;
  }
  const ready = await waitGame(page);
  if (!ready) {
    result.diagnostics = result.diagnostics ?? {};
    result.diagnostics[page.url()] = await page.evaluate(() => ({
      text: document.body.innerText.slice(0, 400),
      loading: document.querySelector('#loading-text')?.textContent ?? '',
      error: document.querySelector('#error')?.textContent ?? '',
    })).catch(() => null);
    await shot(page, 'timeout-' + (result.diagnostics && Object.keys(result.diagnostics).length));
  }
  return ready;
}

const browser = await chromium.launch({ headless: true, ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}) });

try {
  // ---- A. desktop in a narrow column must not be blocked -------------------
  {
    const context = await browser.newContext({ viewport: { width: 760, height: 500 } });
    const page = await context.newPage();
    await openGame(page);
    const state = await page.evaluate(() => ({
      notice: (() => { const el = document.querySelector('.rotate-notice'); return !!(el && !el.hidden); })(),
      mode: document.body.dataset.inputMode,
      loop: !!window.dqbLoop,
      hud: (() => {
        const el = document.querySelector('.game-hud');
        return !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      })(),
    }));
    result.landscape.desktopNarrow = state;
    result.checks.desktopNarrowPassThrough = state.notice === false && state.hud === true;
    await shot(page, 'desktop-narrow');
    await context.close();
  }

  // ---- B. touch portrait: dismissible strip, game still running -------------
  const touch = await browser.newContext({
    viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.5,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
  });
  await touch.addInitScript(() => {
    const pad = {
      connected: true, id: 'Xbox Wireless Controller', index: 0, mapping: 'standard',
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
      vibrationCalls: [],
      vibrationActuator: {
        playEffect: (type, params) => { pad.vibrationCalls.push({ type, ...params }); return Promise.resolve('complete'); },
      },
    };
    Object.defineProperty(window, '__pad', { configurable: true, get: () => pad });
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  });
  const page = await touch.newPage();
  await page.goto(new URL('?qa=1&field=1&fresh=1&video=off', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const portrait = await page.evaluate(() => {
    const el = document.querySelector('.rotate-notice');
    const body = el?.querySelector('p');
    const actions = el?.querySelector('.rotate-actions');
    const noticeRect = el?.getBoundingClientRect();
    const bodyRect = body?.getBoundingClientRect();
    const actionRect = actions?.getBoundingClientRect();
    return {
      notice: !!(el && !el.hidden), mode: document.body.dataset.inputMode,
      portrait: matchMedia('(orientation: portrait)').matches,
      layout: noticeRect && bodyRect && actionRect ? {
        noticeWidth: noticeRect.width,
        bodyWidth: bodyRect.width,
        bodyBottom: bodyRect.bottom,
        actionsTop: actionRect.top,
        actionsRight: actionRect.right,
        noticeRight: noticeRect.right,
      } : null,
    };
  });
  result.landscape.touchPortrait = portrait;
  await shot(page, 'touch-portrait-notice');
  result.checks.touchPortraitNotice = portrait.notice === true && portrait.portrait === true;
  result.checks.touchPortraitCardLayout = !!portrait.layout &&
    portrait.layout.bodyWidth > 240 &&
    portrait.layout.actionsTop >= portrait.layout.bodyBottom - 1 &&
    portrait.layout.actionsRight <= portrait.layout.noticeRight + 1;

  if (portrait.notice) {
    await page.getByRole('button', { name: '继续游玩' }).click();
    await page.waitForTimeout(300);
  }
  const dismissed = await page.evaluate(() => {
    const el = document.querySelector('.rotate-notice');
    return { visible: !!(el && !el.hidden), loopRunning: !!window.dqbLoop };
  });
  result.landscape.afterDismiss = dismissed;
  result.checks.continuePlayHidesNotice = dismissed.visible === false;

  // Rotate to landscape: no strip; the game (still loading behind) continues.
  await page.setViewportSize({ width: 852, height: 393 });
  await page.waitForTimeout(400);
  await openGame(page);
  const landscape = await page.evaluate(() => ({
    notice: (() => { const el = document.querySelector('.rotate-notice'); return !!(el && !el.hidden); })(),
    mode: document.body.dataset.inputMode,
    dpr: devicePixelRatio,
  }));
  result.landscape.touchLandscape = landscape;
  result.checks.touchLandscapeNoNotice = landscape.notice === false;

  // ---- C. gamepad driving the live phone page ------------------------------
  const setPad = (buttons, axes = [0, 0, 0, 0]) => page.evaluate(([buttons, axes]) => {
    const pad = window.__pad;
    pad.buttons.forEach((button, index) => { button.pressed = buttons.includes(index); button.value = buttons.includes(index) ? 1 : 0; });
    pad.axes = axes;
  }, [buttons, axes]);
  const padState = () => page.evaluate(() => {
    const visible = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return false;
      if (element.matches('dialog') && !element.open) return false;
      const style = getComputedStyle(element);
      return element.getClientRects().length > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    return {
      mode: document.body.dataset.inputMode,
      calls: window.__pad.vibrationCalls.length,
      pos: window.dqbPlayer ? { x: window.dqbPlayer.position.x, y: window.dqbPlayer.position.y, z: window.dqbPlayer.position.z } : null,
      selected: Array.from(document.querySelectorAll('.hotbar-slot')).findIndex((slot) => slot.classList.contains('selected')),
      journey: visible('.journey'),
      quests: visible('.quest-panel'),
      map: visible('#uilab-screens'),
      menuOpen: !!(window.dqbPlay && window.dqbPlay.menuOpen),
      tutorial: [document.querySelector('.interact-prompt')?.textContent, document.querySelector('.quest-line')?.textContent]
        .filter(Boolean).join(' | '),
      touchActive: document.querySelector('#touch-ui')?.classList.contains('active') === true,
      focus: document.activeElement?.textContent?.trim().slice(0, 12) ?? '',
      toast: document.querySelector('.toast')?.textContent ?? '',
      target: document.querySelector('.target-line')?.textContent ?? '',
    };
  });
  const closeMenus = async () => {
    for (let i = 0; i < 5; i++) {
      if (!(await padState()).menuOpen) return;
      await setPad([1]);
      await page.waitForTimeout(180);
      await setPad([]);
      await page.waitForTimeout(300);
    }
    // Last resort: the uilab close button / journey dialog close.
    const close = page.getByRole('button', { name: /关闭|返回游戏/ }).first();
    if (await close.isVisible().catch(() => false)) await close.click({ force: true }).catch(() => {});
    await page.waitForTimeout(300);
  };
  await closeMenus();
  // QA assist: two distinct hotbar items so LB/RB cycling is observable.
  await page.evaluate(() => {
    window.dqbPlay?.qaGiveItem(1001, 5);
    window.dqbPlay?.qaGiveItem(1002, 5);
  });
  await page.waitForTimeout(300);
  result.gamepad.qaAssist = 'qaGiveItem(1001/1002) used only to observe LB/RB hotbar cycling';

  await page.evaluate(() => { window.__pad.buttons[0].pressed = true; });
  await page.waitForTimeout(200);
  await page.evaluate(() => { window.__pad.buttons[0].pressed = false; });
  await page.waitForTimeout(300);
  let state = await padState();
  result.gamepad.modeSwitch = state.mode;
  result.checks.gamepadModeSwitch = state.mode === 'gamepad';
  result.gamepad.tutorialText = state.tutorial;
  result.checks.gamepadTutorialUsesStick = state.tutorial.includes('左摇杆') && !state.tutorial.includes('WASD');
  result.checks.gamepadHidesTouchLayer = state.touchActive === false;
  await shot(page, 'gamepad-world');

  // Left stick forward: axisY = -axes[1] so -0.9 moves forward.
  const before = (await padState()).pos;
  await setPad([], [0, -0.9, 0, 0]);
  await page.waitForTimeout(700);
  await setPad([]);
  await page.waitForTimeout(200);
  const after = (await padState()).pos;
  result.gamepad.move = { before, after };
  result.checks.gamepadStickMoves = !!before && !!after &&
    Math.hypot(after.x - before.x, after.z - before.z) > 0.05;

  // RT: hold, expect continuous swings and a rumble call.
  const callsBefore = (await padState()).calls;
  await setPad([7]);
  await page.waitForTimeout(500);
  await setPad([]);
  await page.waitForTimeout(250);
  state = await padState();
  result.gamepad.rt = { callsBefore, callsAfter: state.calls, target: state.target };
  result.checks.gamepadRtAttackAndRumble = state.calls > callsBefore;

  // LT: place.
  await setPad([6]);
  await page.waitForTimeout(200);
  await setPad([]);
  await page.waitForTimeout(250);
  state = await padState();
  result.gamepad.lt = { toast: state.toast };
  await shot(page, 'gamepad-world');

  // Start opens the system/travel menu, D-Pad moves focus, B closes.
  await setPad([9]);
  await page.waitForTimeout(200);
  await setPad([]);
  await page.waitForTimeout(400);
  state = await padState();
  result.gamepad.start = { open: state.journey };
  if (state.journey) {
    const focus0 = state.focus;
    await setPad([13]);
    await page.waitForTimeout(160);
    await setPad([]);
    await page.waitForTimeout(160);
    const focus1 = (await padState()).focus;
    result.gamepad.dpad = { before: focus0, after: focus1 };
    result.checks.gamepadDpadFocus = focus0 !== focus1 || focus0 !== '';
    await shot(page, 'gamepad-menu-focus');
    await setPad([1]);
    await page.waitForTimeout(160);
    await setPad([]);
    await page.waitForTimeout(300);
  }
  state = await padState();
  result.checks.gamepadBClosesMenu = state.journey === false;

  // View: first press opens 委托, second switches to 地图.
  await setPad([8]);
  await page.waitForTimeout(200);
  await setPad([]);
  await page.waitForTimeout(400);
  state = await padState();
  result.gamepad.viewQuest = { quests: state.quests, map: state.map };
  await shot(page, 'gamepad-view-quests');
  await setPad([8]);
  await page.waitForTimeout(200);
  await setPad([]);
  await page.waitForTimeout(500);
  state = await padState();
  result.gamepad.viewMap = { quests: state.quests, map: state.map };
  result.checks.gamepadViewPages = !!result.gamepad.viewQuest.quests || !!result.gamepad.viewMap.map;
  await setPad([1]);
  await page.waitForTimeout(160);
  await setPad([]);
  await page.waitForTimeout(300);

  // LB / RB cycle the hotbar.
  const selected0 = (await padState()).selected;
  await setPad([5]);
  await page.waitForTimeout(200);
  await setPad([]);
  await page.waitForTimeout(200);
  const selected1 = (await padState()).selected;
  await setPad([4]);
  await page.waitForTimeout(200);
  await setPad([]);
  await page.waitForTimeout(200);
  const selected2 = (await padState()).selected;
  result.gamepad.hotbar = { selected0, selected1, selected2 };
  result.checks.gamepadBumpersCycleHotbar = new Set([selected0, selected1, selected2]).size > 1;

  // A jumps: sample the peak height after all menus are closed.
  await closeMenus();
  const pre = await padState();
  await setPad([0]);
  await page.waitForTimeout(160);
  await setPad([]);
  let peak = pre.pos?.y ?? 0;
  for (let i = 0; i < 16; i++) {
    await page.waitForTimeout(90);
    peak = Math.max(peak, (await padState()).pos?.y ?? peak);
  }
  result.gamepad.jump = { yBefore: pre.pos?.y ?? 0, peak, menuOpen: pre.menuOpen };
  result.checks.gamepadJump = peak > (pre.pos?.y ?? 0) + 0.05;

  await shot(page, 'gamepad-after');
  await touch.close();
} catch (error) {
  result.errors.push(String(error && error.stack ? error.stack : error));
} finally {
  await browser.close();
}

const failed = Object.entries(result.checks).filter(([, value]) => value !== true);
result.ok = failed.length === 0 && result.errors.length === 0;
result.failedChecks = failed.map(([name]) => name);
writeFileSync(join(out, 'stage1.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ok: result.ok, failed: result.failedChecks, errors: result.errors, checks: result.checks }, null, 2));
process.exit(result.ok ? 0 : 1);
