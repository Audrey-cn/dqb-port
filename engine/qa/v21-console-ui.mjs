// v2.1 console-UI acceptance: 6 screens x 2 viewports real captures +
// automated self-checks (no border-image on redesigned chrome, no unexpected
// text clipping, no overlap of the redesigned parts, touch zero key letters).
// Screens: craft / inventory / equipment / dialogue / menu-drawer / journey.
// Screenshots -> artifacts/screenshots/v2.1-console-ui/
// Receipt     -> artifacts/qa/v2.1-console-ui/result.json
// Headless Edge only (DQB_CHROME). Touch contexts never receive keyboard keys
// (a key press flips InputMode and would fake the touch layout).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const outDir = join(root, 'qa/v2.1-console-ui');
const shots = join(root, 'screenshots/v2.1-console-ui');
for (const dir of [outDir, shots]) mkdirSync(dir, { recursive: true });

const result = { at: new Date().toISOString(), base, screens: {}, selfCheck: {}, errors: [], qaAssist: [] };
const fail = (msg) => result.errors.push(msg);

const browser = await chromium.launch({
  headless: true,
  ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}),
});

async function waitGame(page, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await page.evaluate(() => !!(window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm)).catch(() => false)) return true;
    await page.evaluate(() => {
      if (window.dqbPlay?.scenePlayer && window.dqbPlay.qaSkipScene) { window.dqbPlay.qaSkipScene(); return; }
      const skip = document.querySelector('.cinematic-skip, .cutscene-skip, .skip-btn');
      if (skip && skip.getClientRects().length > 0) { skip.click(); return; }
      for (const sel of ['.dialogue-btn.action', '.dialogue-btn', '.dialogue-cursor']) {
        const el = document.querySelector(sel);
        if (el && el.getClientRects().length > 0) { el.click(); return; }
      }
    }).catch(() => {});
    await page.waitForTimeout(1200);
  }
  return false;
}

async function openGame(page, query) {
  await page.goto(new URL(query, base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  const activate = async (locator) => {
    if (!(await locator.isVisible().catch(() => false))) return false;
    await locator.tap({ force: true }).catch(() => {});
    await locator.click({ force: true }).catch(() => {});
    return true;
  };
  for (let i = 0; i < 12; i++) {
    if (await activate(page.getByRole('button', { name: /点击或按任意键开始/ }).first())) break;
    if (!page._isTouch) await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(900);
  for (let i = 0; i < 12; i++) {
    if (await activate(page.getByRole('button', { name: /开始冒险|继续冒险/ }).first())) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(700);
  return waitGame(page);
}

/** Automated self-check over the redesigned chrome. */
async function selfCheck(page) {
  return page.evaluate(() => {
    const out = { borderImages: [], clipped: [], overlaps: [], touchLetters: null, keycaps: [], missing: [] };
    const redesigned = [
      '.craft-detail .craft-btn', '.dq-stepper', '.dialogue-btn', '.dq-tab',
      '.lab-inv-action', '.equipment-menu h2', '.dq-menu-entry', '.dq-menu-quick',
      '.title-menu button.dq-title-btn', '.journey button', '.craft-close', '.dq-crest',
    ];
    for (const sel of redesigned) {
      const els = [...document.querySelectorAll(sel)];
      for (const el of els) {
        const cs = getComputedStyle(el);
        if (cs.borderImageSource && cs.borderImageSource !== 'none') {
          out.borderImages.push(sel);
          break;
        }
      }
    }
    // text cut check on interactive/label elements currently visible
    for (const el of document.querySelectorAll('button, .dq-tab, .dq-slot-name, .dq-tag, .dq-badge-ok, .dq-badge-qty, .dq-mat-left .mat-name, .craft-detail-title')) {
      if (el.getClientRects().length === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.overflow === 'hidden' && el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis') {
        out.clipped.push({ cls: String(el.className).slice(0, 40), text: (el.textContent || '').trim().slice(0, 24) });
      }
    }
    // overlap inside the craft panel: CTA parts and hero parts must not collide
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el || el.getClientRects().length === 0) return null;
      const r = el.getBoundingClientRect();
      return { sel, x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const pairs = [
      ['.dq-stepper', '.craft-detail .craft-btn'],
      ['.dq-hero-pedestal', '.dq-hero-info'],
      ['.dq-sel-brk.tl', '.dq-badge-qty'],
    ];
    const hit = (a, b) => a && b && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    for (const [sa, sb] of pairs) {
      const a = box(sa), b = box(sb);
      if (hit(a, b)) out.overlaps.push(`${sa} × ${sb}`);
    }
    // keycap presence per input mode (touch => zero key letters anywhere visible)
    const mode = document.body.dataset.inputMode ?? 'keyboard';
    const caps = [...document.querySelectorAll('.dq-keycap')].filter((el) => el.getClientRects().length > 0);
    out.keycaps = { mode, visible: caps.length, texts: caps.slice(0, 8).map((el) => el.textContent) };
    if (mode === 'touch') {
      const bad = [];
      for (const el of document.querySelectorAll('.craft-panel *, .quest-panel *, .equipment-menu *, .journey *, .dialogue-box *, .hud-menu-drawer *')) {
        if (el.getClientRects().length === 0) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        if (/[A-Za-z]/.test(el.textContent ?? '') && el.children.length === 0) {
          bad.push((el.textContent || '').trim().slice(0, 16));
        }
      }
      out.touchLetters = bad.slice(0, 10);
    }
    return out;
  }).catch((e) => ({ error: e.message }));
}

const VIEWPORTS = [
  { id: 'desktop-1280x720', width: 1280, height: 720, touch: false },
  { id: 'phone-852x393', width: 852, height: 393, touch: true },
];
const GAME = 'world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh&seed=20261214';

for (const viewport of VIEWPORTS) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.touch,
    hasTouch: viewport.touch,
    deviceScaleFactor: viewport.touch ? 2.5 : 1,
    userAgent: viewport.touch
      ? 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
      : undefined,
  });
  const page = await context.newPage();
  page._isTouch = viewport.touch;
  page.on('pageerror', (error) => fail(`[${viewport.id}] pageerror: ${error.message}`));

  const shot = async (name) => {
    await page.screenshot({ path: join(shots, `${viewport.id}-${name}.png`) }).catch((e) => fail(`shot ${name}: ${e.message}`));
    result.screens[`${viewport.id}/${name}`] = await selfCheck(page);
    if (!viewport.touch) return;
    const check = result.screens[`${viewport.id}/${name}`];
    if (check.touchLetters && check.touchLetters.length > 0) {
      fail(`[${viewport.id}/${name}] touch letters visible: ${JSON.stringify(check.touchLetters)}`);
    }
  };
  const drawerEntry = async (id) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const badge = page.locator('.hud-menu-badge, [data-menu-badge]').first();
      if (await badge.isVisible().catch(() => false)) {
        await badge.tap({ force: true }).catch(async () => { await badge.click({ force: true }).catch(() => {}); });
        await page.waitForTimeout(500);
      }
      const entry = page.locator(`[data-entry="${id}"], [data-menu="${id}"]`).first();
      if (await entry.isVisible().catch(() => false)) {
        await entry.tap({ force: true }).catch(async () => { await entry.click({ force: true }).catch(() => {}); });
        await page.waitForTimeout(750);
        return true;
      }
      // drawer may have toggled closed; retry once
    }
    return false;
  };
  const openVia = async (key, drawerId) => (viewport.touch ? drawerEntry(drawerId) : (async () => {
    await page.keyboard.press(key).catch(() => {});
    await page.waitForTimeout(650);
    return true;
  })());
  const closeTop = async () => {
    // Esc closes the top modal in keyboard mode; touch taps the visible 关闭
    // (equipment/journey closes carry no stable class — match by role+text).
    if (!viewport.touch) {
      await page.keyboard.press('Escape').catch(() => {});
    } else {
      const closers = page.getByRole('button', { name: /关闭/ });
      const n = await closers.count().catch(() => 0);
      for (let i = n - 1; i >= 0; i--) {
        const el = closers.nth(i);
        if (await el.isVisible().catch(() => false)) {
          await el.tap({ force: true }).catch(async () => { await el.click({ force: true }).catch(() => {}); });
          break;
        }
      }
    }
    await page.waitForTimeout(550);
  };

  try {
    const ok = await openGame(page, `?qa=1&${GAME}`);
    if (!ok) fail(`[${viewport.id}] game did not load`);

    // 1. menu drawer (captured first so later screens can use it on touch)
    const badge = page.locator('.hud-menu-badge, [data-menu-badge]').first();
    if (await badge.isVisible().catch(() => false)) {
      await badge.tap({ force: true }).catch(async () => { await badge.click({ force: true }).catch(() => {}); });
      await page.waitForTimeout(350);
    }
    await shot('menu-drawer');
    if (await badge.isVisible().catch(() => false)) {
      await badge.tap({ force: true }).catch(async () => { await badge.click({ force: true }).catch(() => {}); });
    }
    await page.waitForTimeout(300);

    // 2. craft
    if (await openVia('KeyC', 'craft')) await shot('craft');
    else fail(`[${viewport.id}] craft did not open`);
    await closeTop();

    // 3. inventory
    if (await openVia('KeyI', 'bag')) await shot('inventory');
    else fail(`[${viewport.id}] inventory did not open`);
    await closeTop();

    // 4. equipment
    if (await openVia('KeyG', 'equip')) await shot('equipment');
    else fail(`[${viewport.id}] equipment did not open`);
    await closeTop();

    // 5. journey
    if (await openVia('KeyT', 'journey')) await shot('journey');
    else fail(`[${viewport.id}] journey did not open`);
    await closeTop();

    // 6. dialogue: refugees level has real NPCs (town field=1 only carries
    // coordinate markers); interact without keyboard on touch. Fallback =
    // synthetic showDialogue (L3) — the box chrome is what the shot verifies.
    await openGame(page, `?qa=1&world=real&chapter=1&level=stage01_01_refugees01&field=1&fresh=1&video=off&lang=zh&seed=20261214`);
    await page.waitForTimeout(800);
    const npc = await page.evaluate(() => {
      const cast = window.dqbPlay?.cast;
      if (!cast?.npcs?.length || !window.dqbPlay?.qaTeleport) return null;
      const real = cast.npcs.filter((n) => n.bodySource !== 'coordinate-marker');
      if (real.length === 0) return null;
      const n = real[0];
      window.dqbPlay.qaTeleport(n.x + 1.2, n.y + 0.5, n.z + 1.2);
      return { x: n.x, y: n.y, z: n.z, name: n.name ?? '' };
    }).catch(() => null);
    await page.waitForTimeout(600);
    if (npc !== null) {
      if (!viewport.touch) {
        await page.keyboard.press('KeyE').catch(() => {});
      } else {
        const bb = await page.locator('canvas').first().boundingBox().catch(() => null);
        if (bb) await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2).catch(() => {});
      }
      await page.waitForTimeout(900);
    }
    let dialogueOpen = await page.locator('.dialogue-box').first().isVisible().catch(() => false);
    if (!dialogueOpen) {
      // L3 合成态：直呼 hud.showDialogue 验证对白框视觉（非自然交互，单列）。
      await page.evaluate(() => {
        const hud = window.dqbPlay?.options?.hud;
        if (!hud?.showDialogue) return false;
        hud.showDialogue({
          speaker: '皮林',
          text: '这是一段对白排版自检文本，用来验证皇家深蓝双金线框、矢量名牌与深蓝金边胶囊。',
          index: 1, total: 2, actionLabel: null, actionEnabled: false,
          onNext: () => {}, onClose: () => {}, onAction: () => {},
        });
        return true;
      }).catch(() => false);
      await page.waitForTimeout(1600);
      result.qaAssist.push({ what: 'hud.showDialogue 合成开对白（L3 状态注入）', viewport: viewport.id });
    } else {
      result.qaAssist.push({ what: 'qaTeleport 至难民关 NPC 旁自然开对白（L3 瞬移）', viewport: viewport.id, npc });
    }
    dialogueOpen = await page.locator('.dialogue-box').first().isVisible().catch(() => false);
    result.screens[`${viewport.id}/dialogue-open`] = dialogueOpen;
    if (dialogueOpen) await shot('dialogue');
    else fail(`[${viewport.id}] dialogue did not open`);
  } catch (e) {
    fail(`[${viewport.id}] ${e.message}`);
  } finally {
    await context.close().catch(() => {});
  }
}

await browser.close().catch(() => {});
writeFileSync(join(outDir, 'result.json'), JSON.stringify(result, null, 2));
const bad = result.errors;
console.log(JSON.stringify({ screens: Object.keys(result.screens).length, errors: bad, dir: shots }, null, 2));
if (bad.length > 0) process.exitCode = 1;
