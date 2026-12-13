// Desktop model inspection. Pause the simulation and render identical scene
// data from the same camera, then perturb X by only 1/100000th of a block.
// DQB_BASE=http://127.0.0.1:4188/ node qa/model-layout.mjs
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-models';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true, args: ['--use-angle=metal', '--no-first-run'],
});
const views = {
  stage01_01_town: [
    [8.7, 5, 13.4, 7.9, 3, 9.7], [1.6, 3.3, 4.8, 2.5, 2.1, 1.7], [15.8, 5.9, 20.3, 16.5, 3, 16.5],
    // The hillside occasionally obscures the distant platform in view 2.
    [19.5, 8.4, 19.4, 19.5, 3.7, 15.5],
  ],
  freecraft_02_house: [[16.5, 8.6, 3.2, 18.2, 7.6, 8.7], [16.1, 7.8, 11.2, 19.2, 6.9, 11.4]],
  pub03_1: [[15.8, 3.1, 16.1, 16.5, 2.3, 12.5]],
};
const log = {
  when: new Date().toISOString(), base, browser: browser.version(),
  viewport: { width: 1280, height: 720 }, rows: [],
};

async function compareView(view) {
  const { dqbManager: m, dqbRenderer: renderer, dqbCamera: camera } = window;
  const canvas = renderer.domElement, readback = document.createElement('canvas');
  readback.width = canvas.width;
  readback.height = canvas.height;
  const ctx = readback.getContext('2d', { willReadFrequently: true });
  const [x, y, z, tx, ty, tz] = view;
  camera.position.set(x, y, z);
  camera.lookAt(tx, ty, tz);
  const pixels = async dx => {
    await new Promise(requestAnimationFrame);
    camera.position.x = x + dx;
    renderer.render(m.scene, camera);
    ctx.drawImage(canvas, 0, 0);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  await pixels(0);
  await pixels(0);
  const start = await pixels(0);
  const png = readback.toDataURL('image/png');
  const diff = async dx => {
    const next = await pixels(dx);
    let changed = 0;
    for (let k = 0; k < next.length; k += 4) {
      const delta = Math.max(Math.abs(start[k] - next[k]), Math.abs(start[k + 1] - next[k + 1]),
        Math.abs(start[k + 2] - next[k + 2]));
      if (delta > 8) changed++;
    }
    return changed;
  };
  return {
    view, png, idle: await diff(0), right: await diff(0.00001), left: await diff(-0.00001), reset: await diff(0),
    draws: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles,
  };
}

async function exercise(level, cameras) {
  const page = await browser.newPage({ viewport: log.viewport });
  const errors = [];
  const url = new URL('?qa=1&level=' + level + '&lang=zh&video=off', base);
  if (process.env.DQB_WEBGL) url.searchParams.set('webgl', '1');
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => {
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errors.push(r.url());
  });
  const row = { level, errors, views: [] };
  log.rows.push(row);
  try {
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const m = window.dqbManager;
      return window.dqbLoop && m.meshedChunks && !m.pendingLoadChunks && !m.queuedJobs && !m.activeJobs;
    }, null, { timeout: 45000 });
    await page.waitForTimeout(500);
    if (level === 'pub03_1') {
      // Only change aim, then exercise the normal melee action against a live monster.
      await page.waitForFunction(() => {
        const p = window.dqbPlayer;
        return window.dqbPlay.qaMonsters().some(m =>
          m.alive && Math.hypot(p.position.x - m.x, p.position.z - m.z) < 2.45);
      }, null, { timeout: 5000 });
      row.attack = await page.evaluate(() => {
        const p = window.dqbPlayer, play = window.dqbPlay;
        const m = play.qaMonsters().find(m =>
          m.alive && Math.hypot(p.position.x - m.x, p.position.z - m.z) < 2.45);
        const before = play.cast.monsters.filter(e => e.barFill.visible).length;
        p.yaw = Math.atan2(p.position.x - m.x, p.position.z - m.z);
        return { before, hit: play.qaAttack() };
      });
      await page.waitForFunction(() => window.dqbPlay.cast.monsters.some(m => m.barFill.visible), null, { timeout: 5000 });
      row.bar = await page.evaluate(() => {
        const m = window.dqbPlay.cast.monsters.find(m => m.barFill.visible);
        return { hp: m.hp, max: m.maxHp, height: m.barHeight, sprite: m.barFill.isSprite,
          depthTest: m.barFill.material.depthTest, depthWrite: m.barFill.material.depthWrite };
      });
      assert.deepEqual(row.attack, { before: 0, hit: true });
      assert.ok(row.bar.hp < row.bar.max && row.bar.sprite && row.bar.depthTest && !row.bar.depthWrite);
    }
    row.stats = await page.evaluate(() => {
      const { dqbManager: m, dqbRenderer: r, dqbLoop: loop } = window;
      loop.stop();
      let meshes = 0, skinned = 0, wire = 0, culled = 0, partsTriangles = 0;
      m.scene.traverse(o => {
        if (!o.isMesh) return;
        meshes++;
        if (o.isSkinnedMesh) { skinned++; if (o.frustumCulled) culled++; }
        if (o.material?.wireframe && o.visible) wire++;
        if (o.material?.userData?.unityShader?.includes('Parts')) partsTriangles += o.geometry.index.count / 3;
      });
      return {
        entry: [...document.querySelectorAll('script[type=module][src]')].at(-1)?.getAttribute('src'),
        backend: r.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2', meshes, skinned, culled, wire, partsTriangles,
      };
    });
    assert.equal(row.stats.culled, 0);
    assert.equal(row.stats.wire, 0);
    assert.ok(row.stats.partsTriangles > 0);
    for (const [i, view] of cameras.entries()) {
      const { png, ...stats } = await page.evaluate(compareView, view);
      row.views.push(stats);
      writeFileSync(join(out, level + '-' + i + '.png'), Buffer.from(png.split(',')[1], 'base64'));
      assert.equal(stats.idle, 0);
      assert.equal(stats.reset, 0);
      assert.ok(stats.draws > 0 && stats.triangles > 0);
    }
    assert.deepEqual(errors, []);
    console.log(level, row.stats, row.bar ?? '', row.views.map(v => [v.left, v.right]));
  } finally {
    await page.close();
    writeFileSync(join(out, 'model-layout.json'), JSON.stringify(log, null, 2) + '\n');
  }
}
try {
  for (const [name, cameras] of Object.entries(views)) await exercise(name, cameras);
} finally {
  await browser.close();
}
