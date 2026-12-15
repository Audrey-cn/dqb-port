// v2.2 Stage 2-2 浏览器抽检：27 张 PNG→WebP 落盘后（标题 title/title-bg、
// HUD sprites、制作台 frame、火把 fire 图集）加载渲染无发虚/色偏、0 404。
// GLB 内嵌 WebP 抽检同批目检（角色/怪物贴图来自 EXT_texture_webp）。
// 截图 → artifacts/screenshots/v2.2-polish/  回执 → artifacts/qa/v2.2-texture-spotcheck/
// Headless Edge only（DQB_CHROME）。L3 模拟推演：qaSetTime 等 QA 辅助单列。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const outDir = join(root, 'qa/v2.2-texture-spotcheck');
const shots = join(root, 'screenshots/v2.2-polish');
for (const dir of [outDir, shots]) mkdirSync(dir, { recursive: true });

const result = { at: new Date().toISOString(), base, rows: [], errors: [], badRequests: [], consoleErrors: [], qaAssist: [] };
const fail = (msg) => result.errors.push(msg);

const browser = await chromium.launch({
  headless: true,
  ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}),
});
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await context.newPage();
page.on('pageerror', (e) => result.consoleErrors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') result.consoleErrors.push(`console.error: ${m.text().slice(0, 200)}`);
});
page.on('response', (r) => {
  if (r.status() >= 400) result.badRequests.push({ url: r.url().replace(base, '/'), status: r.status() });
});

// ---- 1. title screen (title-bg.webp + title.webp crispness) ----
await page.goto(new URL('?video=off&lang=zh', base).href, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, 'spot-title-1280x720.png') }).catch((e) => fail(e.message));
result.rows.push({ what: 'title', shot: 'spot-title-1280x720.png' });

// enter game (village day) for HUD + craft + fire
for (let i = 0; i < 12; i++) {
  const btn = page.getByRole('button', { name: /点击或按任意键开始/ }).first();
  if (await btn.isVisible().catch(() => false)) { await btn.click({ force: true }).catch(() => {}); break; }
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(400);
}
await page.waitForTimeout(1000);
for (let i = 0; i < 12; i++) {
  const btn = page.getByRole('button', { name: /开始冒险|继续冒险/ }).first();
  if (await btn.isVisible().catch(() => false)) { await btn.click({ force: true }).catch(() => {}); break; }
  await page.waitForTimeout(500);
}

async function waitGame(timeoutMs = 90000) {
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
const TOWN = '?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh&seed=20261214';
if (!(await page.goto(new URL(TOWN, base).href, { waitUntil: 'domcontentloaded' }).then(() => waitGame()).catch(() => false))) {
  fail('town did not load');
}
const dayClock = await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.32) ?? null).catch(() => null);
result.qaAssist.push({ what: 'qaSetTime(0.32) 昼间定格（L3 时间跳）', dayClock });
await page.waitForTimeout(2500);

// ---- 2. HUD close-up (ui/sprites webp: buttons / jump / circles / carpet) ----
await page.screenshot({ path: join(shots, 'spot-hud-1280x720.png') }).catch((e) => fail(e.message));
result.rows.push({ what: 'hud', shot: 'spot-hud-1280x720.png' });

// ---- 3. craft panel (Craft_Frame_item/material webp) ----
await page.keyboard.press('c').catch(() => {});
await page.waitForTimeout(1500);
await page.screenshot({ path: join(shots, 'spot-craft-1280x720.png') }).catch((e) => fail(e.message));
result.rows.push({ what: 'craft', shot: 'spot-craft-1280x720.png' });
await page.keyboard.press('Escape').catch(() => {});

// ---- 4. fire atlas（fire.webp 火把）: night torch scene ----
const CAVE = '?qa=1&world=real&chapter=1&level=stage01_01_tutorial01&field=1&fresh=1&video=off&lang=zh&seed=20261214';
if (!(await page.goto(new URL(CAVE, base).href, { waitUntil: 'domcontentloaded' }).then(() => waitGame()).catch(() => false))) {
  fail('cave did not load');
}
const nightClock = await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.93) ?? null).catch(() => null);
await page.waitForTimeout(1500);
const flame = await page.evaluate(() => {
  const scene = window.dqbPlay?.options?.scene ?? window.dqbScene ?? null;
  if (!scene?.traverse) return { count: 0 };
  const flames = [];
  scene.traverse((o) => { if (o.name === 'fire' && o.visible) flames.push(o); });
  if (flames.length === 0) return { count: 0 };
  const p = window.dqbPlayer;
  let best = null, bd = Infinity;
  for (const o of flames) {
    const m = o.matrixWorld.elements;
    const d = (m[12] - p.position.x) ** 2 + (m[14] - p.position.z) ** 2;
    if (d < bd) { bd = d; best = { x: m[12], y: m[13], z: m[14] }; }
  }
  const f = best;
  const dx = f.x - p.position.x, dz = f.z - p.position.z;
  p.yaw = Math.atan2(-dx, -dz);
  const dy = f.y - (p.position.y + 1.5);
  p.pitch = Math.max(-0.3, Math.min(0.5, Math.atan2(dy, Math.max(1, Math.hypot(dx, dz)))));
  return { count: flames.length, dist: +Math.sqrt(bd).toFixed(1) };
}).catch((e) => ({ count: 0, error: e.message }));
result.qaAssist.push({ what: 'qaSetTime(0.93) 夜间定格 + 原位瞄准最近火焰（L3 时间跳/视角摆位）', nightClock, flame });
await page.waitForTimeout(1200);
await page.screenshot({ path: join(shots, 'spot-fire-1280x720.png') }).catch((e) => fail(e.message));
result.rows.push({ what: 'fire-atlas', shot: 'spot-fire-1280x720.png', flames: flame.count });

await browser.close().catch(() => {});
writeFileSync(join(outDir, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  rows: result.rows.length,
  errors: result.errors,
  badRequests: result.badRequests.length,
  consoleErrors: result.consoleErrors.slice(0, 5),
  dir: shots,
}, null, 2));
if (result.errors.length > 0 || result.badRequests.length > 0 || result.consoleErrors.length > 0) process.exitCode = 1;
