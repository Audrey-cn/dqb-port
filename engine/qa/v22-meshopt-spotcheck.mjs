// v2.2 Stage 2-3 浏览器渲染级验证：BGP 静态 GLB Meshopt（agg）接入后
// 0 裂纹/0 抖动抽检 —— 村庄同机位（对照 meshopt 前的 spot-hud-1280x720.png）
// + 建筑近景 + 夜洞（火把/BGP 灯具）。
// 截图 → artifacts/screenshots/v2.2-polish/  回执 → artifacts/qa/v2.2-meshopt-spotcheck/
// Headless Edge only（DQB_CHROME）。L3：qaSetTime 时间跳单列。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const outDir = join(root, 'qa/v2.2-meshopt-spotcheck');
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

async function openGame(query) {
  await page.goto(new URL(query, base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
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
  await page.waitForTimeout(800);
  return waitGame();
}

const SEED = 'seed=20261214';
const TOWN = `?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh&${SEED}`;
const CAVE = `?qa=1&world=real&chapter=1&level=stage01_01_tutorial01&field=1&fresh=1&video=off&lang=zh&${SEED}`;

// ---- 1. village day, same camera as spot-hud-1280x720.png (pre-meshopt) ----
if (!(await openGame(TOWN).catch(() => false))) fail('town did not load');
const dayClock = await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.32) ?? null).catch(() => null);
result.qaAssist.push({ what: 'qaSetTime(0.32) 昼间定格（L3 时间跳）', dayClock });
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, 'spot-meshopt-village-1280x720.png') }).catch((e) => fail(e.message));
result.rows.push({ what: 'village-day-post-meshopt', shot: 'spot-meshopt-village-1280x720.png' });

// ---- 2. building close-up: aim at the diorama center cluster, step closer ----
const look = await page.evaluate(() => {
  const p = window.dqbPlayer;
  // 同 seed 村庄出生点附近建筑群居中（与 v2.0 普查机位同区）；俯角看 BGP 屋顶/墙面。
  p.pitch = 0.18;
  return { x: +p.position.x.toFixed(1), y: +p.position.y.toFixed(1), z: +p.position.z.toFixed(1) };
}).catch(() => ({}));
await page.waitForTimeout(1200);
await page.screenshot({ path: join(shots, 'spot-meshopt-building-1280x720.png') }).catch((e) => fail(e.message));
result.rows.push({ what: 'building-closeup', shot: 'spot-meshopt-building-1280x720.png', player: look });

// ---- 3. night cave: torch + BGP lamp furniture ----
if (!(await openGame(CAVE).catch(() => false))) fail('cave did not load');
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
await page.screenshot({ path: join(shots, 'spot-meshopt-cave-1280x720.png') }).catch((e) => fail(e.message));
result.rows.push({ what: 'cave-night-post-meshopt', shot: 'spot-meshopt-cave-1280x720.png', flames: flame.count });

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
