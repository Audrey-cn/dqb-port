// Verify all five v1.0 worlds: chapter 1-4 town sites + free-craft island.
// Uses a private `vite preview` on an ephemeral port (no LaunchAgent), headless
// Chromium only, and writes screenshots to artifacts/screenshots/v1-worlds.
//
// Per world: 0 pageerror / 0 console.error, terrain mesh + NPC/BGParts present,
// real keyboard movement, manual save -> reload -> same position, one screenshot.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const port = Number(process.env.DQB_ALL_WORLDS_PORT ?? 4199);
const base = `http://127.0.0.1:${port}/`;
const shots = join(repo, 'artifacts/screenshots/v1-worlds');
const out = join(repo, 'artifacts/qa/v1-worlds');
mkdirSync(shots, { recursive: true });
mkdirSync(out, { recursive: true });

const contentIndex = JSON.parse(readFileSync(join(repo, 'engine/public/assets/real/tables/content_index.json'), 'utf8'));
const authored = (level) => contentIndex.worldLevels.find(row => row.name === level) ?? {};
const WORLDS = [
  { chapter: 1, level: 'stage01_01_town' },
  { chapter: 2, level: 'stage02_01_town' },
  { chapter: 3, level: 'stage03_01_town' },
  { chapter: 4, level: 'stage04_02_town' },
  { chapter: 5, level: 'freecraft_town_center' },
];

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(path));
    else if (entry.isFile()) newest = Math.max(newest, statSync(path).mtimeMs);
  }
  return newest;
}

// Same fail-fast as w27-mainline: never verify a stale dist.
function assertFreshBuild() {
  const assets = join(engine, 'dist', 'assets');
  const bundles = readdirSync(assets).filter(f => /^index-.*\.js$/.test(f))
    .map(f => ({ f, m: statSync(join(assets, f)).mtimeMs })).sort((a, b) => b.m - a.m);
  assert.ok(bundles.length, 'dist/assets/index-*.js missing; run npm run build');
  assert.ok(bundles[0].m >= newestMtime(join(engine, 'src')),
    'dist is stale: ' + bundles[0].f + ' older than engine/src');
  return bundles[0].f;
}

async function waitForServer(timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const response = await fetch(base);
      if (response.ok) return;
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('preview server did not start on ' + base);
}

function startPreview() {
  const vite = join(engine, 'node_modules', '.bin', 'vite');
  return spawn(vite, ['preview', '--port', String(port), '--strictPort', '--bypass-lock'], {
    cwd: engine, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const report = { at: new Date().toISOString(), base, bundle: '', worlds: [], errors: [] };
let preview;
let browser;
try {
  report.bundle = assertFreshBuild();
  preview = startPreview();
  await waitForServer();
  // The served HTML must reference the fresh dist entry.
  const html = await (await fetch(base)).text();
  const served = html.match(/index-[A-Za-z0-9_-]+\.js/)?.[0];
  assert.equal(served, report.bundle, 'server serves ' + served + ' but dist latest is ' + report.bundle);

  browser = await chromium.launch({ headless: true,
    ...(process.env.DQB_CHROME ? { executablePath: process.env.DQB_CHROME } : {}) });

  for (const world of WORLDS) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 810 } });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('console', e => {
      if (e.type() === 'error') consoleErrors.push(e.text());
    });
    const url = new URL(`?qa=1&world=real&chapter=${world.chapter}&level=${world.level}&field=1&fresh=1&video=off&lang=zh`, base);
    const expected = authored(world.level);
    const entry = { chapter: world.chapter, level: world.level, url: url.href,
      authored: { npc: expected.nNpc ?? 0, bgParts: expected.nBgParts ?? 0, monsters: expected.nMonster ?? 0 } };
    try {
      await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.dqbPlay && window.dqbPlayer, null, { timeout: 60000 });
      // Esc/Enter advances the authored opening scenes, exactly like a player.
      for (let i = 0; i < 40; i++) {
        const scene = await page.evaluate(() => window.dqbPlay?.qaSceneState ?? null).catch(() => null);
        if (!scene) break;
        await page.keyboard.press(scene.text ? 'KeyE' : 'Escape');
        await page.waitForTimeout(220);
      }
      await page.locator('#loading').waitFor({ state: 'hidden', timeout: 60000 }).catch(() => {});
      await page.waitForFunction(() => window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm &&
        window.dqbPlay.fade?.opacity < 0.02, null, { timeout: 60000 });
      await page.waitForTimeout(800);

      const metrics = await page.evaluate(() => {
        const p = window.dqbPlay, pl = window.dqbPlayer, r = window.dqbRenderer;
        const parts = [...(p?.partAtCell?.entries?.() ?? [])].length;
        const npcs = p?.qaSpawnedNpcs?.()?.length ?? 0;
        return {
          chapter: p?.options?.chapter, level: p?.options?.levelName,
          pos: pl ? { x: pl.position.x, y: pl.position.y, z: pl.position.z } : null,
          triangles: r?.info?.render?.triangles ?? 0,
          calls: r?.info?.render?.calls ?? 0,
          parts, npcs,
          passableHere: pl ? p.qaCellPassable(Math.floor(pl.position.x), Math.floor(pl.position.y), Math.floor(pl.position.z)) : false,
          menuOpen: p?.menuOpen === true,
        };
      });
      entry.load = metrics;
      assert.equal(metrics.level, world.level, 'loaded level');
      assert.ok(metrics.triangles > 1000, `${world.level}: terrain mesh not rendered (${metrics.triangles} tris)`);
      assert.ok(metrics.calls > 0, `${world.level}: no draw calls`);
      // Compare with the authored level header: stage02_01_town is authored
      // with nNpc 0 (residents arrive through quests), so 0 is correct there.
      assert.ok(metrics.npcs >= entry.authored.npc,
        `${world.level}: spawned ${metrics.npcs} NPCs, authored ${entry.authored.npc}`);
      assert.ok(metrics.parts > 0, `${world.level}: no BGParts placed`);

      // Real keyboard movement.
      const before = metrics.pos;
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(900);
      await page.keyboard.up('KeyW');
      await page.waitForTimeout(250);
      const after = await page.evaluate(() => ({ x: dqbPlayer.position.x, y: dqbPlayer.position.y, z: dqbPlayer.position.z }));
      const moved = Math.hypot(after.x - before.x, after.z - before.z);
      entry.moved = moved;
      assert.ok(moved > 0.25, `${world.level}: player did not move (${moved.toFixed(2)})`);

      await page.screenshot({ path: join(shots, `${world.chapter}-${world.level}.png`) });
      entry.screenshot = `${world.chapter}-${world.level}.png`;

      // Manual save, then reload the same level without fresh=1.
      const saved = await page.evaluate(() => dqbPlay.saveNow('manual'));
      assert.equal(saved, true, `${world.level}: saveNow failed`);
      const savedPos = await page.evaluate(() => ({ x: dqbPlayer.position.x, y: dqbPlayer.position.y, z: dqbPlayer.position.z }));
      await page.goto(url.href.replace('&fresh=1', ''), { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.dqbPlay && window.dqbPlayer, null, { timeout: 60000 });
      for (let i = 0; i < 40; i++) {
        const scene = await page.evaluate(() => window.dqbPlay?.qaSceneState ?? null).catch(() => null);
        if (!scene) break;
        await page.keyboard.press('Escape');
        await page.waitForTimeout(180);
      }
      await page.waitForFunction(() => window.dqbPlay && window.dqbPlayer && !window.dqbPlay.inFilm &&
        window.dqbPlay.fade?.opacity < 0.02, null, { timeout: 60000 });
      await page.waitForTimeout(500);
      const restored = await page.evaluate(() => ({
        level: dqbPlay.options.levelName,
        pos: { x: dqbPlayer.position.x, y: dqbPlayer.position.y, z: dqbPlayer.position.z },
      }));
      entry.restored = restored;
      assert.equal(restored.level, world.level, `${world.level}: reload changed level`);
      const drift = Math.hypot(restored.pos.x - savedPos.x, restored.pos.z - savedPos.z);
      assert.ok(drift < 2.0, `${world.level}: save not restored (drift ${drift.toFixed(2)})`);
      entry.drift = drift;

      assert.deepEqual(pageErrors, [], `${world.level}: pageerror`);
      assert.deepEqual(consoleErrors, [], `${world.level}: console.error`);
      entry.ok = true;
      console.log(`PASS ${world.chapter} ${world.level}: tris=${metrics.triangles} npcs=${metrics.npcs} parts=${metrics.parts} moved=${moved.toFixed(2)} drift=${drift.toFixed(2)}`);
    } catch (error) {
      entry.ok = false;
      entry.error = String(error?.message ?? error);
      entry.pageErrors = pageErrors;
      entry.consoleErrors = consoleErrors;
      report.errors.push({ level: world.level, error: entry.error });
      console.error(`FAIL ${world.chapter} ${world.level}: ${entry.error}`);
      writeFileSync(join(shots, `${world.chapter}-${world.level}-fail.png`), await page.screenshot());
    } finally {
      report.worlds.push(entry);
      await context.close();
    }
  }
} finally {
  writeFileSync(join(out, 'verify-all-worlds.json'), JSON.stringify(report, null, 2));
  await browser?.close().catch(() => {});
  if (preview) {
    preview.kill('SIGTERM');
    await new Promise(resolve => setTimeout(resolve, 400));
  }
}

if (report.errors.length) {
  console.error(JSON.stringify(report.errors, null, 2));
  process.exit(1);
}
console.log('verify-all-worlds PASS: 5 worlds, receipt ' + join(out, 'verify-all-worlds.json'));
