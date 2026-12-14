// v2.0 Stage 0 visual evidence: same-camera Before/After captures for the three
// v1.5 review defects (HP number clipping, craft modal Japanese labels + skip
// penetration + craft-button contrast, title hint bar). Headless only.
//   DQB_V20_OUT=before|after  -> artifacts/screenshots/v2.0-explore/<tag>/
//   DQB_BASE=http://127.0.0.1:4188/
// Receipt -> artifacts/qa/v2.0-stage0-visual/<tag>.json
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const tag = process.env.DQB_V20_OUT ?? 'before';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const outDir = join(root, 'qa/v2.0-stage0-visual');
const shots = join(root, 'screenshots/v2.0-explore', tag);
for (const dir of [outDir, shots]) mkdirSync(dir, { recursive: true });

const result = { at: new Date().toISOString(), tag, base, shots: [], errors: [], qaAssist: [] };
const fail = (msg) => result.errors.push(msg);
const shot = async (page, name) => {
  const path = join(shots, name + '.png');
  await page.screenshot({ path }).catch((e) => fail(`shot ${name}: ${e.message}`));
  result.shots.push(`${tag}/${name}.png`);
};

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

async function openGame(page, query = '?qa=1&field=1&fresh=1&video=off') {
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
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(1000);
  for (let i = 0; i < 12; i++) {
    if (await activate(page.getByRole('button', { name: /开始冒险|继续冒险/ }).first())) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  return waitGame(page);
}

const VIEWPORTS = [
  { id: 'desktop-1280x720', width: 1280, height: 720, touch: false },
  { id: 'phone-852x393', width: 852, height: 393, touch: true },
];

const browser = await chromium.launch({
  headless: true,
  ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}),
});

async function buildContext(viewport) {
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
  page.on('pageerror', (error) => fail(`[${viewport.id}] pageerror: ${error.message}`));
  return { context, page };
}

async function openCraftDesktop(page) {
  await page.keyboard.press('KeyC').catch(() => {});
  await page.waitForTimeout(600);
  return page.locator('.craft-panel').first().isVisible().catch(() => false);
}

async function openCraftTouch(page) {
  // Tap the JRPG menu badge -> drawer craft entry (no keyboard: keyboard flips
  // InputMode and hides the touch layer).
  const badge = page.locator('.hud-menu-badge, [data-menu-badge]').first();
  if (await badge.isVisible().catch(() => false)) {
    await badge.tap({ force: true }).catch(async () => { await badge.click({ force: true }).catch(() => {}); });
    await page.waitForTimeout(400);
    const entry = page.locator('[data-entry="craft"], [data-menu="craft"]').first();
    if (await entry.isVisible().catch(() => false)) {
      await entry.tap({ force: true }).catch(async () => { await entry.click({ force: true }).catch(() => {}); });
      await page.waitForTimeout(600);
    }
  }
  return page.locator('.craft-panel').first().isVisible().catch(() => false);
}

async function measureHpText(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('.player-hp .dq-hp-text')];
    return rows.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        text: el.textContent,
        clipped: el.scrollWidth > el.clientWidth + 1,
        box: { w: Math.round(r.width), h: Math.round(r.height) },
      };
    });
  }).catch(() => []);
}

async function titleState(page) {
  return page.evaluate(() => {
    const bar = document.querySelector('.dq-title-hints');
    if (!bar) return { present: false };
    const r = bar.getBoundingClientRect();
    const cs = getComputedStyle(bar);
    return {
      present: true,
      text: bar.textContent,
      lines: Math.round(r.height / parseFloat(cs.lineHeight || '16')),
      background: cs.backgroundColor,
      box: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      visible: bar.getClientRects().length > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
    };
  }).catch(() => ({ present: false }));
}

for (const viewport of VIEWPORTS) {
  const { context, page } = await buildContext(viewport);
  try {
    // ---- 1. title screen (before entering the world) ----
    await page.goto(new URL('?qa=1&video=off', base).href, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    const enter = page.getByRole('button', { name: /点击或按任意键开始/ }).first();
    if (await enter.isVisible().catch(() => false)) {
      await enter.tap({ force: true }).catch(async () => { await enter.click({ force: true }).catch(() => {}); });
    }
    await page.waitForTimeout(900);
    result.shots.push(`(state) ${viewport.id}/title: ${JSON.stringify(await titleState(page))}`);
    await shot(page, `${viewport.id}-title`);

    // ---- 2. in-game HUD (HP clipping) ----
    const ok = await openGame(page);
    if (!ok) fail(`[${viewport.id}] game did not reach field`);
    await page.waitForTimeout(1500);
    const hp = await measureHpText(page);
    result.shots.push(`(state) ${viewport.id}/hp: ${JSON.stringify(hp)}`);
    await shot(page, `${viewport.id}-hud`);
    const hpBox = await page.evaluate(() => {
      const el = document.querySelector('.player-hp');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.max(0, r.x - 4), y: Math.max(0, r.y - 4), w: Math.min(420, r.width + 220), h: Math.min(180, r.height + 20) };
    }).catch(() => null);
    if (hpBox && hpBox.w > 10 && hpBox.h > 10) await page.screenshot({ path: join(shots, `${viewport.id}-hud-hp-crop.png`), clip: hpBox }).catch(() => {});

    // ---- 3. craft modal (Japanese labels + craft button contrast) ----
    const craftOpen = viewport.touch ? await openCraftTouch(page) : await openCraftDesktop(page);
    result.shots.push(`(state) ${viewport.id}/craftOpen: ${craftOpen}`);
    if (craftOpen) {
      await shot(page, `${viewport.id}-craft`);
      const detail = await page.evaluate(() => {
        const d = document.querySelector('.craft-detail');
        const btn = d?.querySelector('.craft-btn');
        const tabs = [...document.querySelectorAll('.craft-tabs .dq-tab')].map((t) => t.textContent);
        const meta = document.querySelector('.craft-meta')?.textContent ?? '';
        if (!d || !btn) return { tabs, meta };
        const cs = getComputedStyle(btn);
        const ds = getComputedStyle(d);
        return { tabs, meta, btnColor: cs.color, btnBg: cs.backgroundColor, detailBg: ds.backgroundColor };
      }).catch(() => ({}));
      result.shots.push(`(state) ${viewport.id}/craftDetail: ${JSON.stringify(detail)}`);

      // ---- 4. skip-button penetration over the modal (L3 synthetic state) ----
      // The tutorial/cutscene 跳过 (.cinematic-skip) lives at z-index 42 above
      // .craft-panel (z 20). Simulate the tutorial-skip layer being active while
      // a modal is open and record whether it paints over the modal.
      const penetration = await page.evaluate(() => {
        const skip = document.querySelector('.cinematic-skip');
        const panel = document.querySelector('.craft-panel');
        if (!skip || !panel) return { skip: !!skip, panel: !!panel, penetrated: null };
        const prevHidden = skip.hidden;
        skip.hidden = false;
        skip.textContent = '跳过';
        const sr = skip.getBoundingClientRect();
        const pr = panel.getBoundingClientRect();
        const overlapped = sr.left < pr.right && sr.right > pr.left && sr.top < pr.bottom && sr.bottom > pr.top;
        const sz = getComputedStyle(skip).zIndex;
        const pz = getComputedStyle(panel).zIndex;
        // sample the pixel stack: elementFromPoint at skip centre after modal open
        const hit = document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2);
        const onTop = hit === skip || skip.contains(hit);
        skip.hidden = prevHidden;
        return { overlapped, onTop, skipZ: sz, panelZ: pz, penetrated: overlapped && onTop };
      }).catch(() => ({ penetrated: null }));
      result.shots.push(`(state) ${viewport.id}/penetration(L3 synthetic): ${JSON.stringify(penetration)}`);
      result.qaAssist.push({ what: 'force .cinematic-skip visible over craft modal (L3 synthetic repro)', viewport: viewport.id, penetration });
      // keep the synthetic state for the screenshot, then restore
      await page.evaluate(() => {
        const skip = document.querySelector('.cinematic-skip');
        if (skip) { skip.hidden = false; skip.textContent = '跳过'; }
      });
      await shot(page, `${viewport.id}-craft-skip-penetration`);
      await page.evaluate(() => {
        const skip = document.querySelector('.cinematic-skip');
        if (skip) skip.hidden = true;
      });
    } else {
      fail(`[${viewport.id}] craft panel did not open`);
    }
  } catch (e) {
    fail(`[${viewport.id}] ${e.message}`);
  } finally {
    await context.close().catch(() => {});
  }
}

await browser.close().catch(() => {});
writeFileSync(join(outDir, `${tag}.json`), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ tag, shots: result.shots.length, errors: result.errors, dir: shots }, null, 2));
if (result.errors.length > 0) process.exitCode = 1;
