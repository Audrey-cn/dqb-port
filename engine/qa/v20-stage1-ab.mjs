// v2.0 Stage 1 A/B evidence: same-camera v2fx bundle comparison (bevel/micro
// normal + deep AO + selective bloom + tilt-shift) across day-village and
// night-torch scenes, desktop 1280x720 + phone 852x393.
//   ?v2fx=0 (off) vs ?v2fx=1 (on) — URL A/B = full bundle incl. shader variant.
// Screenshots -> artifacts/screenshots/v2.0-explore/stage1/
// Receipt     -> artifacts/qa/v2.0-stage1-ab/result.json  (frame ms + draws)
// Headless Edge only (DQB_CHROME). L3 模拟推演：QA 时间跳/瞬移属 QA 辅助，单列。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
// v2.2：输出目录可由环境变量改写（默认仍落 v2.0 历史路径，不覆盖旧证据）。
const outDir = process.env.DQB_QA_OUT ?? join(root, 'qa/v2.0-stage1-ab');
const shots = process.env.DQB_SHOTS ?? join(root, 'screenshots/v2.0-explore/stage1');
for (const dir of [outDir, shots]) mkdirSync(dir, { recursive: true });

const result = { at: new Date().toISOString(), base, rows: [], errors: [], qaAssist: [] };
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

/** Frame-time + telemetry sample over ~180 rAF frames after warm-up. */
async function sampleFrames(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const deltas = [];
    let last = performance.now();
    const step = (t) => {
      deltas.push(t - last);
      last = t;
      if (deltas.length < 200) requestAnimationFrame(step);
      else {
        const warm = deltas.slice(20);
        const sorted = [...warm].sort((a, b) => a - b);
        const mean = warm.reduce((s, v) => s + v, 0) / Math.max(1, warm.length);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
        const tel = window.dqbGraphics?.telemetry?.() ?? {};
        resolve({
          frames: warm.length,
          meanMs: +mean.toFixed(2),
          p95Ms: +p95.toFixed(2),
          fps: tel.fps ?? null,
          draws: tel.draws ?? null,
          tris: tel.tris ?? null,
          quality: window.dqbGraphics?.quality ?? null,
          v2fx: window.dqbGraphics?.v2fx ?? null,
          v2fxLive: window.dqbGraphics?.v2fxLive ?? null,
        });
      }
    };
    requestAnimationFrame(step);
  })).catch((e) => ({ error: e.message }));
}

const VIEWPORTS = [
  { id: 'desktop-1280x720', width: 1280, height: 720, touch: false },
  { id: 'phone-852x393', width: 852, height: 393, touch: true },
];
const FX_MODES = ['off', 'on'];
// Fixed seed keeps the terrain identical across fx off/on (fresh=1 otherwise
// re-rolls the world — 2026-12-14 A/B 首跑实测 seed 不同导致画面不可比)。
const SEED = 'seed=20261214';
const TOWN = `world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh&${SEED}`;
const CAVE = `world=real&chapter=1&level=stage01_01_tutorial01&field=1&fresh=1&video=off&lang=zh&${SEED}`;

for (const viewport of VIEWPORTS) {
  for (const fx of FX_MODES) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.touch,
    hasTouch: viewport.touch,
    deviceScaleFactor: viewport.touch ? 2.5 : 1,
    userAgent: viewport.touch
      ? 'Mozilla/5.0 (Linux; Android 15; 23049RAD8C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
      : undefined,
  });
  // v2fx 是 high 档特性：手机自动档为 medium（零开销证据见
  // result-run2-medium-phone.json）。为产出手机同机位 A/B 画面对照，两个视口
  // 都预置 high 档偏好（localStorage 在页面脚本前注入，材质变体构建期读取）。
  await context.addInitScript(() => {
    try { localStorage.setItem('dqb.graphics.quality.v1', 'high'); } catch { /* storage denied */ }
  });
    const page = await context.newPage();
    page.on('pageerror', (error) => fail(`[${viewport.id}/fx${fx}] pageerror: ${error.message}`));
    try {
      // ---- scene 1: day grass village (town) ----
      const ok = await openGame(page, `?qa=1&${TOWN}&v2fx=${fx}`);
      if (!ok) fail(`[${viewport.id}/fx${fx}] town did not load`);
      const dayClock = await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.32) ?? null).catch(() => null);
      await page.waitForTimeout(2500);
      const day = await sampleFrames(page);
      await page.screenshot({ path: join(shots, `village-day-${viewport.id}-fx${fx}.png`) }).catch((e) => fail(e.message));
      result.rows.push({ scene: 'village-day', viewport: viewport.id, fx, ...day });
      result.qaAssist.push({ what: 'qaSetTime(0.32) 昼间定格（L3 时间跳）', scene: 'village-day', viewport: viewport.id, fx, dayClock });

      // ---- scene 2: night torch/cave (separate load; AIM at the nearest
      // flame from the spawn point — no teleport, since blind teleports landed
      // under terrain in the 2nd capture and the chase camera showed sky) ----
      const okCave = await openGame(page, `?qa=1&${CAVE}&v2fx=${fx}`);
      if (!okCave) fail(`[${viewport.id}/fx${fx}] cave did not load`);
      const nightClock = await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.93) ?? null).catch(() => null);
      await page.waitForTimeout(1500);
      const flame = await page.evaluate(() => {
        const scene = window.dqbPlay?.options?.scene ?? window.dqbScene ?? null;
        if (!scene?.traverse) return { count: 0 };
        const flames = [];
        scene.traverse((o) => { if (o.name === 'fire' && o.visible) flames.push(o); });
        if (flames.length === 0) return { count: 0 };
        const p = window.dqbPlayer;
        // Nearest flame to the player; aim the camera at it (camera forward is
        // (-sin yaw, -, -cos yaw); positive pitch looks up). Keep the player
        // where the spawn put them — deterministic and always on walkable ground.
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
        return { count: flames.length, dist: +Math.sqrt(bd).toFixed(1), near: { x: +f.x.toFixed(1), y: +f.y.toFixed(1), z: +f.z.toFixed(1) } };
      }).catch((e) => ({ count: 0, error: e.message }));
      await page.waitForTimeout(1200);
      result.qaAssist.push({ what: 'qaSetTime(0.93) 夜间定格 + 原位瞄准最近火焰（L3 时间跳/视角摆位）', scene: 'torch-night', viewport: viewport.id, fx, flame, nightClock });
      const night = await sampleFrames(page);
      await page.screenshot({ path: join(shots, `torch-night-${viewport.id}-fx${fx}.png`) }).catch((e) => fail(e.message));
      result.rows.push({ scene: 'torch-night', viewport: viewport.id, fx, flames: flame.count, ...night });
    } catch (e) {
      fail(`[${viewport.id}/fx${fx}] ${e.message}`);
    } finally {
      await context.close().catch(() => {});
    }
  }
}

await browser.close().catch(() => {});
writeFileSync(join(outDir, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ rows: result.rows.length, errors: result.errors, dir: shots }, null, 2));
if (result.errors.length > 0) process.exitCode = 1;
