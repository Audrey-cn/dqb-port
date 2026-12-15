// v2.2 Meshopt 抽检噪声地板：同一构建、同一场景、同机位间隔 3.5s 双截图，
// 量化「运行间动画/计时噪声」的像素差异地板，用于解释 pre/post meshopt 像素 diff。
// Headless Edge only（DQB_CHROME）。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const root = '/Users/audrey/项目/dqb-port/artifacts';
const outDir = join(root, 'qa/v2.2-meshopt-spotcheck');
const shots = join(root, 'screenshots/v2.2-polish');
for (const dir of [outDir, shots]) mkdirSync(dir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}),
});
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await context.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(e.message));

const TOWN = '?qa=1&world=real&chapter=1&level=stage01_01_town&field=1&fresh=1&video=off&lang=zh&seed=20261214';
await page.goto(new URL(TOWN, base).href, { waitUntil: 'domcontentloaded' });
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
const start = Date.now();
while (Date.now() - start < 90000) {
  if (await page.evaluate(() => !!(window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm)).catch(() => false)) break;
  await page.evaluate(() => { window.dqbPlay?.scenePlayer?.qaSkipScene?.(); }).catch(() => {});
  await page.waitForTimeout(1200);
}
await page.evaluate(() => window.dqbPlay?.qaSetTime?.(0.32) ?? null).catch(() => {});
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, 'noise-floor-a.png') }).catch(() => {});
await page.waitForTimeout(3500);
await page.screenshot({ path: join(shots, 'noise-floor-b.png') }).catch(() => {});
await browser.close().catch(() => {});
writeFileSync(join(outDir, 'noise-floor.json'), JSON.stringify({
  at: new Date().toISOString(), consoleErrors,
  shots: ['noise-floor-a.png', 'noise-floor-b.png'], gapMs: 3500,
}, null, 2));
console.log(JSON.stringify({ ok: true, consoleErrors: consoleErrors.length }));
