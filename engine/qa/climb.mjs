import {closeEdge} from './close-edge.mjs';
// Isolated profile. The only QA mutation places the player at the start of
// each pass. World, controls, option changes, save and reload use the game.
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-climb';
const url = new URL('?chapter=1&lang=zh&qa=1&video=off', base);
if (process.env.DQB_WEBGL) url.searchParams.set('webgl', '1');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true, args: ['--use-angle=metal', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
const log = { browser: browser.version(), url: url.href, checks: [], errors: [] };
page.on('pageerror', e => log.errors.push(e.message));
page.on('response', r => {
  if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) log.errors.push([r.status(), r.url()]);
  if (/assets\/index-.*\.js$/.test(r.url())) log.bundle = r.url().split('/').at(-1);
});
const wait = (fn, arg, timeout = 10000) => page.waitForFunction(fn, arg, { timeout });
const press = k => page.keyboard.press(k);
const ready = async () => {
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 60000 });
  await wait(() => window.dqbPlay && window.dqbPlayer && window.dqbStore && dqbLoop?.running);
};
const free = () => wait(() => dqbPlay.tutorial === 14051 && !dqbPlay.inFilm && !dqbPlay.menuOpen);
const snap = name => page.screenshot({ path: join(out, name + '.png') });
const pose = () => page.evaluate(() => ({
  pos: dqbPlayer.position.toArray(), grounded: dqbPlayer.grounded, auto: dqbPlayer.autoClimb,
  step: dqbPlay.tutorial, restored: !!dqbPlay.options.saved, tick: dqbLoop.ticks,
}));
const approach = async (label, { slow = false, climb = false, jump = false } = {}) => {
  await free();
  await page.evaluate(() => {
    dqbPlayer.teleport(12.5, 18, 27.5);
    dqbPlayer.yaw = 0;
    dqbPlayer.pitch = -.36;
  });
  await wait(() => dqbPlayer.grounded);
  const start = await pose();
  assert.equal(start.auto, slow || climb);
  assert.deepEqual(start.pos, [12.5, 18, 27.5]);
  await page.evaluate(() => {
    const samples = window.climbTrace = [];
    const frame = () => {
      const p = dqbPlayer;
      samples.push([dqbLoop.ticks, p.position.z, p.position.y, p.grounded, p.velocity.y, p.groundSpeed]);
      window.climbFrame = requestAnimationFrame(frame);
    };
    frame();
  });
  let wall;
  if (slow) await page.keyboard.down('z');
  await page.keyboard.down('w');
  try {
    if (climb) {
      await wait(() => dqbPlayer.grounded && dqbPlayer.position.y === 19 && dqbPlayer.position.z < 25.75);
    } else {
      await wait(() => dqbPlayer.position.z <= 26.25001 && dqbPlayer.groundSpeed < .01);
      await page.waitForTimeout(300);
      wall = await pose();
      assert.deepEqual(wall.pos, [12.5, 18, 26.25]);
      assert.equal(wall.grounded, true);
      if (jump) {
        await press('Space');
        await wait(() => dqbPlayer.grounded && dqbPlayer.position.y === 19 && dqbPlayer.position.z < 25.75);
      }
    }
  } finally {
    await page.keyboard.up('w');
    if (slow) await page.keyboard.up('z');
  }
  const trace = await page.evaluate(() => {
    cancelAnimationFrame(window.climbFrame);
    return window.climbTrace;
  });
  const end = await pose();
  const peak = Math.max(...trace.map(row => row[2]));
  const speed = Math.max(...trace.map(row => row[5]));
  const airFrames = trace.filter(row => !row[3]).length;
  const result = { label, start, wall, end, peak, speed, airFrames };
  log.checks.push({ ...result, trace });
  console.log(JSON.stringify(result));
  await snap(label);
  assert.ok(Math.abs(speed - (slow ? 1.294652 : 4.4)) < .001);
  assert.equal(end.grounded, true);
  assert.equal(end.pos[1], climb || jump ? 19 : 18);
  if (jump) {
    assert.ok(peak > 19.35 && peak <= 19.5001 && airFrames > 0);
    assert.ok(trace.some(row => row[0] > wall.tick && row[4] > 0));
  } else {
    assert.equal(peak, climb ? 19 : 18);
    assert.equal(airFrames, 0);
    assert.ok(trace.every(row => row[4] === 0));
  }
};

try {
  await page.goto(url.href);
  await ready();
  for (const id of [1, 14011]) {
    await wait(id => window.dqbPlay?.scenePlayer?.script?.id === id, id, 20000);
    await press('Escape');
  }
  await free();
  log.map = await page.evaluate(() => {
    const block = dqbStore.getBlock(12, 18, 25);
    return { name: dqbPlay.options.levelName, block, type: dqbPlay.options.blockTable.get(block)?.name,
      backend: dqbRenderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2' };
  });
  console.log(JSON.stringify(log.map));
  assert.equal(log.map.name, 'stage01_01_tutorial01');
  assert.equal(log.map.block, 2); // Native soil block, not a riser, ramp, or BGParts marker.
  await approach('01-auto', { climb: true });
  await approach('02-slow', { slow: true });
  await press('t');
  const setting = page.locator('dialog.journey[open] button[data-key="auto-climb"]');
  await setting.waitFor({ state: 'visible' });
  const label = () => setting.evaluate(el => el.firstChild.textContent);
  assert.match(await page.locator('dialog.journey[open]').innerText(),/据点尚未建立/);
  const on = await label();
  assert.match(on, /开$/);
  await setting.click();
  const off = await label();
  assert.match(off, /关$/);
  log.option = { on, off };
  await snap('03-manual-setting');
  await press('Escape');
  await free();
  await approach('04-manual-wall');
  await approach('05-manual-jump', { jump: true });
  await press('b');
  await page.waitForTimeout(300);
  log.saved = await pose();
  await page.reload();
  await ready();
  await free();
  await wait(() => dqbPlayer.grounded);
  log.reload = await pose();
  assert.equal(log.reload.restored, true);
  assert.equal(log.reload.auto, false);
  assert.ok(log.saved.pos.every((v, i) => Math.abs(v - log.reload.pos[i]) < .001));
  await approach('06-reload-wall');
  await press('t');
  await setting.waitFor({ state: 'visible' });
  assert.equal(await label(), off);
  await setting.click();
  assert.equal(await label(), on);
  await press('Escape');
  await approach('07-restored-auto', { climb: true });
  assert.deepEqual(log.errors, []);
  log.ok = true;
} catch (error) {
  log.errors.push(String(error));
  await snap('failure').catch(() => {});
  throw error;
} finally {
  writeFileSync(join(out, 'climb.json'), JSON.stringify(log, null, 2) + '\n');
  await closeEdge(browser,log.ok);
}
setTimeout(() => process.exit(), 1000).unref();
