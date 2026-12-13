// Desktop Edge, landscape. Uses QA objects for observation only.
// DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json DQB_BASE=http://127.0.0.1:4188/ node qa/islands.mjs
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-web';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
  args: ['--use-angle=metal', '--no-first-run'],
});
const viewport = { width: 1366, height: 768 };
const results = {
  when: new Date().toISOString(), base, viewport, browser: browser.version(),
  scope: 'Desktop Headless Edge, fresh context per island. Keyboard input. No touch or iOS device.',
  islands: [],
};
const report = () => writeFileSync(join(out, 'islands.json'), JSON.stringify(results, null, 2) + '\n');
const idle = async page => page.waitForFunction(() => {
  const m = window.dqbManager;
  return m.meshedChunks > 0 && !m.pendingLoadChunks && !m.queuedJobs && !m.activeJobs;
}, null, { timeout: 14000 });

const snapshot = () => {
  const { dqbPlayer: p, dqbManager: m, dqbRenderer: r, dqbStore: s } = window;
  const x = Math.floor(p.position.x), z = Math.floor(p.position.z), feet = Math.floor(p.position.y);
  const cx = Math.floor(x / s.size), cz = Math.floor(z / s.size);
  const chunks = [];
  for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
    for (let y = 0; y < window.dqbWorld.verticalChunks; y++) {
      if (s.getChunk(cx + dx, y, cz + dz)) chunks.push([cx + dx, y, cz + dz].join(','));
    }
  }
  return {
    position: [p.position.x, p.position.y, p.position.z].map(v => +v.toFixed(3)),
    mode: p.mode, grounded: p.grounded, column: [-1, 0, 1].map(dy => s.getBlock(x, feet + dy, z)),
    center: [cx, cz], loaded: m.loadedChunks, meshed: m.meshedChunks, meshError: m.lastMeshError,
    drawCalls: r.info.render.drawCalls, triangles: r.info.render.triangles,
    elapsedMs: Math.round(performance.now()), chunks,
  };
};
const rendered = (snapshot, max) => {
  assert.equal(snapshot.meshError, null);
  assert.ok(snapshot.loaded > 0 && snapshot.loaded <= max);
  assert.ok(snapshot.meshed > 0 && snapshot.drawCalls > 0 && snapshot.triangles > 0);
};

async function exercise(page, row) {
  await page.goto(row.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.dqbPlay && window.dqbLoop &&
    getComputedStyle(document.querySelector('#loading')).display === 'none', null, { timeout: 55000 });
  Object.assign(row, await page.evaluate(() => {
    const { dqbWorld: w, dqbRenderer: r } = window;
    const sea = w.seaSurface;
    return {
      readyMs: Math.round(performance.now()), label: w.label,
      entry: document.querySelector('script[type=module][src]')?.getAttribute('src'),
      backend: r.backend.isWebGPUBackend ? 'WebGPU' : r.backend.isWebGLBackend ? 'WebGL2' : 'unknown',
      width: sea.cellsX * sea.cellSize, depth: sea.cellsZ * sea.cellSize, scale: sea.cellSize,
      seaCells: sea.mask.reduce((a, b) => a + b, 0), approximate: w.approximate,
      maxChunks: w.maxLoadedChunks, stampCount: w.debugStamps.length,
      spawn: [w.spawn.x, w.spawn.y, w.spawn.z], userAgent: navigator.userAgent,
    };
  }));
  assert.match(row.label, new RegExp('stage' + row.stage + ' biomap'));
  assert.equal(row.scale, 16);
  assert.ok(row.width > 0 && row.depth > 0 && row.seaCells > 0);
  assert.ok(['WebGPU', 'WebGL2'].includes(row.backend));
  if (row.forceWebGL) assert.equal(row.backend, 'WebGL2');
  await idle(page);
  await page.waitForFunction(() => window.dqbPlayer.grounded, null, { timeout: 4000 });
  row.start = await page.evaluate(snapshot);
  rendered(row.start, row.maxChunks);
  assert.equal(row.start.mode, 'walk');
  assert.deepEqual(row.start.position, row.spawn, 'The starting column must be stable before physics');
  assert.ok(row.start.column[0] > 0 && row.start.column[0] !== 255);
  assert.deepEqual(row.start.column.slice(1), [0, 0]);
  await page.screenshot({ path: join(out, 'island-' + row.stage + '.png') });
  // A real jump must leave the ground and return to the same block.
  await page.keyboard.press('Space');
  await page.waitForFunction(y => !window.dqbPlayer.grounded && window.dqbPlayer.position.y > y + 0.3,
    row.start.position[1], { timeout: 4000 });
  await page.waitForFunction(() => window.dqbPlayer.grounded, null, { timeout: 4000 });
  row.landed = await page.evaluate(() => window.dqbPlayer.position.y);
  assert.equal(row.landed, row.start.position[1]);
  // Fly over a chunk boundary to exercise eviction, generation and worker meshing.
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.dqbPlayer.mode === 'fly', null, { timeout: 4000 });
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('Space');
  await page.waitForFunction(y => window.dqbPlayer.position.y > y + 5, row.landed, { timeout: 4000 });
  await page.keyboard.up('Space');
  await page.keyboard.down('KeyW');
  await page.waitForFunction(([x, , z]) => {
    const p = window.dqbPlayer.position;
    return Math.hypot(p.x - x, p.z - z) >= 18;
  }, row.start.position, { timeout: 5500 });
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await idle(page);
  row.after = await page.evaluate(snapshot);
  rendered(row.after, row.maxChunks);
  assert.notDeepEqual(row.after.center, row.start.center);
  row.streamedIn = row.after.chunks.filter(key => !row.start.chunks.includes(key)).length;
  row.evicted = row.start.chunks.filter(key => !row.after.chunks.includes(key)).length;
  await page.screenshot({ path: join(out, 'island-' + row.stage + '-fly.png') });
  // Stage 2 faces open ocean. New sea cells draw on the merged plane, so the
  // outbound leg can evict land without loading any new voxel chunks.
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyS');
  await page.waitForFunction(([x, , z]) => {
    const p = window.dqbPlayer.position;
    return Math.hypot(p.x - x, p.z - z) < 5;
  }, row.start.position, { timeout: 5500 });
  await page.keyboard.up('KeyS');
  await page.keyboard.up('ShiftLeft');
  await idle(page);
  row.returned = await page.evaluate(snapshot);
  rendered(row.returned, row.maxChunks);
  assert.deepEqual(row.returned.center, row.start.center);
  assert.deepEqual(row.returned.chunks, row.start.chunks);
  row.reloaded = row.returned.chunks.filter(key => !row.after.chunks.includes(key)).length;
  assert.ok(row.evicted > 0);
  assert.equal(row.reloaded, row.evicted);
  delete row.start.chunks;
  delete row.after.chunks;
  delete row.returned.chunks;
  assert.deepEqual(row.errors, []);
}

try {
  for (const stage of [1, 2, 3, 4, 5]) {
    const page = await browser.newPage({ viewport });
    const forceWebGL = stage === 5;
    const url = new URL('?world=island&scale=16&qa=1&lang=zh&stage=' + stage + (forceWebGL ? '&webgl=1' : ''), base);
    const row = { stage, forceWebGL, url: url.href, errors: [], passed: false };
    results.islands.push(row);
    page.on('pageerror', e => row.errors.push(e.message));
    page.on('response', r => {
      if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) row.errors.push(r.status() + ' ' + r.url());
    });
    try {
      await exercise(page, row);
      row.passed = true;
    } catch (error) {
      row.failure = error.message;
      row.last = await page.evaluate(snapshot).catch(() => null);
      await page.screenshot({ path: join(out, 'island-' + stage + '-failed.png') }).catch(() => {});
    } finally {
      await page.close();
      if (row.errors.length) row.passed = false;
      console.log('stage', stage, row.backend, row.spawn, row.start?.position, row.streamedIn, row.evicted,
        row.passed ? 'pass' : row.failure, row.errors);
      report();
    }
  }
  assert.ok(results.islands.every(row => row.passed), 'Island smoke failed. See ' + join(out, 'islands.json'));
} finally {
  await browser.close();
}
