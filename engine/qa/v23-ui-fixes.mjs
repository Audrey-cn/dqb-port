// v2.3 Stage 1 验证：4 处 UI 微瑕修复 + 默认 opus-only 档 BGM/SFX 播放实测。
//   A. 菜单抽屉「菜单」标题=crestTitle 且不与左上金角饰相交（phone 852x393）
//   B. CAMP/LV 双行紧凑排版：房间/章节全称不截断（scrollWidth<=clientWidth）
//   C. 教学横幅 × ポインタモード：非调试态 pointer-banner display:none；
//      诊断态 quest-line top=64px 错开（bbox 不相交）
//   D. 旅程面板：detail 无叠词（交谈交谈/装备装备/…）+ 底缘末排滚到底完整可见
//   E. 音频（opus-only 默认档）：unlock + status().bgmCue/voices + playSe 实测
// 截图 -> artifacts/screenshots/v2.3-ui-fixes/  回执 -> artifacts/qa/v2.3-ui-fixes/result.json
// Headless Edge only（DQB_CHROME）。L3：qaSetTime 时间跳单列。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = process.env.DQB_ARTIFACTS ?? fileURLToPath(new URL('../../artifacts/', import.meta.url));
const outDir = join(root, 'qa/v2.3-ui-fixes');
const shots = join(root, 'screenshots/v2.3-ui-fixes');
for (const dir of [outDir, shots]) mkdirSync(dir, { recursive: true });

const result = { at: new Date().toISOString(), base, checks: {}, shots: [], audio: null, errors: [], qaAssist: [] };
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

async function openGame(page, query, touch) {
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
    if (!touch) await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(900);
  for (let i = 0; i < 12; i++) {
    if (await activate(page.getByRole('button', { name: /开始冒险|继续冒险/ }).first())) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(700);
  if (!(await waitGame(page))) throw new Error('Gameplay did not boot');
  const expected = new URLSearchParams(query).get('level');
  const scene = await page.evaluate(() => window.dqbPlay?.options?.levelName ?? null);
  if (!expected || scene !== expected) throw new Error(`Expected scene ${expected}; loaded ${scene}`);
  return true;
}

const TOWN = '?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh&seed=20261214';
const CAVE = '?qa=1&world=real&chapter=1&level=stage01_01_tutorial01&field=1&fresh=1&video=off&lang=zh&seed=20261214';

const shot = async (page, name) => {
  await page.screenshot({ path: join(shots, name + '.png') }).catch((e) => fail(e.message));
  result.shots.push(name + '.png');
};

// ---------- A/B/D：phone touch 据点（抽屉标题 / CAMP·LV / 旅程面板） ----------
{
  const context = await browser.newContext({
    viewport: { width: 852, height: 393 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.5,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
  });
  await context.addInitScript(() => { try { localStorage.setItem('dqb.graphics.quality.v1', 'high'); } catch {} });
  const page = await context.newPage();
  page.on('pageerror', (e) => fail(`phone pageerror: ${e.message}`));
  try {
    if (!(await openGame(page, TOWN, true))) fail('phone town did not load');
    await page.waitForTimeout(800);

    // A. 打开菜单抽屉
    const badge = page.locator('.hud-menu-badge, [data-menu-badge]').first();
    if (await badge.isVisible().catch(() => false)) {
      await badge.tap({ force: true }).catch(async () => { await badge.click({ force: true }).catch(() => {}); });
    }
    await page.waitForTimeout(450);
    await shot(page, 'phone-menu-drawer');
    result.checks.menuTitle = await page.evaluate(() => {
      const crest = document.querySelector('.hud-menu-drawer .dq-crest');
      const orn = document.querySelector('.hud-menu-drawer .dq-corner-orn.tl');
      if (!crest || !orn) return { ok: false, reason: 'crest/ornament missing' };
      const a = crest.getBoundingClientRect(), b = orn.getBoundingClientRect();
      const hit = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      return { ok: a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 && Boolean(crest.textContent?.trim()) && !hit, crestText: crest.textContent, intersect: hit };
    });
    // B. CAMP/LV 全称
    result.checks.badgeTexts = await page.evaluate(() => {
      const texts = [...document.querySelectorAll('.player-hp .dq-badge-text')]
        .map((el) => ({ text: el.textContent?.trim(), visible: el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0, clipped: el.scrollWidth > el.clientWidth + 1 }));
      return { ok: texts.length >= 2 && texts.every((t) => t.visible && t.text && !t.clipped), texts };
    });

    // D. 旅程面板（经抽屉「旅行」）
    const entry = page.locator('[data-entry="journey"], [data-menu="journey"]').first();
    if (await entry.isVisible().catch(() => false)) {
      await entry.tap({ force: true }).catch(async () => { await entry.click({ force: true }).catch(() => {}); });
    }
    await page.waitForTimeout(800);
    await shot(page, 'phone-journey');
    result.checks.journeyDetail = await page.evaluate(() => {
      const p = document.querySelector('dialog.journey.dq-journey p');
      const text = p?.textContent?.trim() ?? '';
      const rect = p?.getBoundingClientRect();
      const dup = /交谈交谈|装备装备|放置放置|切换手持切换|跳跃跳跃/.test(text);
      return { ok: Boolean(rect?.width && rect.height && text && !dup), text: text.slice(0, 160), duplicate: dup };
    });
    result.checks.journeyMask = await page.evaluate(() => {
      const sc = document.querySelector('.dq-journey-scroll');
      if (!sc) return { ok: false, reason: 'no scroll container' };
      const cs = getComputedStyle(sc);
      const mask = [cs.maskImage, cs.webkitMaskImage].find(value => value && value !== 'none');
      return { ok: Boolean(sc.clientWidth && sc.clientHeight && mask), mask };
    });
    // 底缘：滚到底后末排按钮完整可见
    await page.evaluate(() => {
      const sc = document.querySelector('.dq-journey-scroll');
      if (sc) sc.scrollTop = sc.scrollHeight;
    });
    await page.waitForTimeout(350);
    await shot(page, 'phone-journey-bottom');
    result.checks.journeyBottom = await page.evaluate(() => {
      const sc = document.querySelector('.dq-journey-scroll');
      if (!sc) return { ok: false };
      const cr = sc.getBoundingClientRect();
      const buttons = [...sc.querySelectorAll('button:not(:disabled)')];
      const last = buttons[buttons.length - 1];
      if (!last) return { ok: false, reason: 'no buttons' };
      const r = last.getBoundingClientRect();
      const inside = r.width > 0 && r.height > 0 && cr.width > 0 && cr.height > 0 && Boolean(last.textContent?.trim()) && r.bottom <= cr.bottom + 1 && r.top >= cr.top - 1;
      return { ok: inside, lastLabel: (last.textContent || '').slice(0, 16), lastBottom: r.bottom, containerBottom: cr.bottom };
    });
  } catch (e) {
    fail(`phone: ${e.message}`);
  } finally {
    await context.close().catch(() => {});
  }
}

// ---------- C：教学横幅 × 指针模式（phone 非调试 + desktop 诊断态） ----------
{
  const context = await browser.newContext({
    viewport: { width: 852, height: 393 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.5,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
  });
  const page = await context.newPage();
  try {
    if (!(await openGame(page, CAVE, true))) fail('phone cave did not load');
    await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.32) ?? null).catch(() => {});
    await page.waitForTimeout(1200);
    await shot(page, 'phone-tutorial-nondiag');
    result.checks.tutorialNonDiag = await page.evaluate(() => {
      const banner = document.querySelector('.pointer-banner');
      const quest = document.querySelector('.quest-line');
      const bannerShown = banner !== null && getComputedStyle(banner).display !== 'none';
      return {
        ok: !document.body.classList.contains('diagnostics') && !bannerShown && Boolean(quest?.textContent?.trim() && quest.getBoundingClientRect().width && quest.getBoundingClientRect().height),
        diagnostics: document.body.classList.contains('diagnostics'),
        pointerBannerVisible: bannerShown,
        questText: quest?.textContent ?? null,
      };
    });
  } catch (e) {
    fail(`phone cave: ${e.message}`);
  } finally {
    await context.close().catch(() => {});
  }
}
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  try {
    if (!(await openGame(page, CAVE, false))) fail('desktop cave did not load');
    await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.32) ?? null).catch(() => {});
    await page.waitForTimeout(1200);
    await shot(page, 'desktop-tutorial-diag');
    result.checks.tutorialDiag = await page.evaluate(() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el || !el.textContent?.trim() || el.getClientRects().length === 0) return null;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
      };
      const a = box('.quest-line'), b = box('.pointer-banner');
      const hit = (a && b) ? (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) : false;
      return { ok: Boolean(a && b && !hit && document.body.classList.contains('diagnostics')), diagnostics: document.body.classList.contains('diagnostics'), quest: a, banner: b, intersect: hit };
    });
  } catch (e) {
    fail(`desktop cave: ${e.message}`);
  } finally {
    await context.close().catch(() => {});
  }
}

// ---------- E：音频（默认 opus-only 档）BGM/SFX 播放实测 ----------
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  try {
    if (!(await openGame(page, TOWN, false))) fail('audio town did not load');
    // 解锁音频（Playwright 点击即用户手势）
    const enable = page.getByRole('button', { name: /开启声音/ }).first();
    if (await enable.isVisible().catch(() => false)) {
      await enable.click({ force: true }).catch(() => {});
    } else {
      await page.mouse.click(640, 360).catch(() => {});
    }
    await page.waitForTimeout(1500);
    const before = await page.evaluate(() => window.dqbAudio?.status ?? null);
    const se = await page.evaluate(async () => {
      const voice = await window.dqbAudio?.playSe?.('se_kettei', { volume: 0.6 });
      return { played: voice != null, voicesAfter: window.dqbAudio?.status?.voices ?? null };
    });
    await page.waitForTimeout(800);
    const after = await page.evaluate(() => window.dqbAudio?.status ?? null);
    result.audio = { before, se, after };
    result.checks.audio = {
      ok: Boolean(before && after && after.unlocked && after.contextState === 'running' &&
        after.bgmCue != null && (after.missingStreams ?? []).length === 0 && se.played),
      codec: after?.codec ?? null, probed: after?.probed ?? null,
      bgmCue: after?.bgmCue ?? null, voices: after?.voices ?? null,
      missingStreams: after?.missingStreams ?? null,
    };
    await shot(page, 'desktop-audio-town');
  } catch (e) {
    fail(`audio: ${e.message}`);
  } finally {
    await context.close().catch(() => {});
  }
}

await browser.close().catch(() => {});
writeFileSync(join(outDir, 'result.json'), JSON.stringify(result, null, 2));
const expectedChecks = ['menuTitle', 'badgeTexts', 'journeyDetail', 'journeyMask', 'journeyBottom', 'tutorialNonDiag', 'tutorialDiag', 'audio'];
const failed = expectedChecks.filter((name) => result.checks[name]?.ok !== true);
console.log(JSON.stringify({
  checks: Object.fromEntries(Object.entries(result.checks).map(([k, v]) => [k, v?.ok])),
  audio: result.checks.audio,
  errors: result.errors,
  failed,
  shots: result.shots.length,
}, null, 2));
if (result.errors.length > 0 || failed.length > 0) process.exitCode = 1;
