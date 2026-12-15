// v2.0 Stage 2-B measurement: village draw calls + PartBatches census at the
// same camera (seed=20261214). Run before/after a batching change to compare.
//   DQB_LABEL=threshold4|threshold2  -> receipt file name suffix
// Receipt -> artifacts/qa/v2.0-stage2b/<label>.json
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const label = process.env.DQB_LABEL ?? 'run';
const outDir = '/Users/audrey/项目/dqb-port/artifacts/qa/v2.0-stage2b';
mkdirSync(outDir, { recursive: true });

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

const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await context.addInitScript(() => {
  try { localStorage.setItem('dqb.graphics.quality.v1', 'high'); } catch { /* storage denied */ }
});
const page = await context.newPage();
const result = { at: new Date().toISOString(), label, errors: [] };
page.on('pageerror', (e) => result.errors.push(e.message));

await page.goto(new URL('?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh&seed=20261214&v2fx=0', base).href, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
for (let i = 0; i < 12; i++) {
  const ok = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((el) => /点击|开始|继续/.test(el.textContent ?? '') && el.getClientRects().length > 0);
    if (b) { b.click(); return true; }
    return false;
  }).catch(() => false);
  if (ok) await page.waitForTimeout(500);
  await page.waitForTimeout(400);
}
await waitGame(page);
await page.waitForTimeout(3000);

result.census = await page.evaluate(() => {
  const scene = window.dqbPlay?.options?.scene ?? window.dqbScene ?? null;
  if (!scene?.traverse) return { error: 'no scene' };
  let instanced = 0, ordinary = 0, sprites = 0, flames = 0;
  const materials = new Set();
  scene.traverse((o) => {
    if (o.isInstancedMesh) instanced++;
    else if (o.isMesh) { ordinary++; if (o.material?.uuid) materials.add(o.material.uuid); }
    else if (o.isSprite) { sprites++; if (o.name === 'fire') flames++; }
  });
  return { instanced, ordinaryMeshes: ordinary, distinctMaterials: materials.size, sprites, flames };
}).catch((e) => ({ error: e.message }));

result.frames = await page.evaluate(() => new Promise((resolve) => {
  const deltas = [];
  let last = performance.now();
  const step = (t) => {
    deltas.push(t - last);
    last = t;
    if (deltas.length < 120) requestAnimationFrame(step);
    else {
      const tel = window.dqbGraphics?.telemetry?.() ?? {};
      resolve({ draws: tel.draws, tris: tel.tris, fps: tel.fps });
    }
  };
  requestAnimationFrame(step);
})).catch((e) => ({ error: e.message }));

// Screenshots are local evidence under artifacts/screenshots/ (gitignored),
// matching the v2.0-explore layout — never under artifacts/qa/.
await page.screenshot({ path: '/Users/audrey/项目/dqb-port/artifacts/screenshots/v2.0-explore/stage2b/' + `${label}-village.png` }).catch(() => {});
await context.close().catch(() => {});
await browser.close().catch(() => {});
writeFileSync(join(outDir, `${label}.json`), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
