// Full fixed-step simulation + render + WebGPU queue completion, paced in wall time.
// This never measures physical scanout. The browser's rAF remains unmodified.
// From engine/: DQB_QA_OUT=/tmp/dqb-high-refresh node qa/high-refresh.mjs
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-high-refresh';
const file = join(out, 'high-refresh.json');
const viewport = { width: 1440, height: 900 };
const frames = 300, warmup = 24;
mkdirSync(out, { recursive: true });

const round = x => +x.toFixed(3);
function summary(values) {
  const a = [...values].sort((x, y) => x - y);
  const p = q => round(a[Math.ceil(a.length * q) - 1]);
  return { mean: round(a.reduce((s, x) => s + x, 0) / a.length),
    p50: p(.5), p95: p(.95), p99: p(.99), max: p(1) };
}

// Browser realm. Pace from absolute slot times. A late frame can miss slots,
// in which case skip those slots instead of submitting synthetic catch-up frames.
async function measure({ targetHz, frames, warmup }) {
  const { dqbRenderer: r, dqbPlayer: player, dqbLoop: loop, dqbPlay: play } = window;
  const device = r.backend.device;
  if (!r.backend.isWebGPUBackend || !device?.queue) throw Error('A WebGPU device is required');
  if (device.adapterInfo?.isFallbackAdapter) throw Error('Fallback adapter is not a hardware test');
  if (document.hidden || !loop.running || play.menuOpen || play.inFilm) throw Error('Inactive gameplay');
  const { queue } = device;
  const period = 1000 / targetHz;
  const startYaw = player.yaw;
  const schedule = loop.schedule;
  const samples = [];
  let lost = false;
  device.lost.then(() => { lost = true; });
  const waitUntil = async time => {
    // Yield most of the gap, then wait for the final sub-millisecond boundary.
    const remaining = time - performance.now();
    if (remaining > 1.75) {
      if (globalThis.scheduler?.postTask) await scheduler.postTask(() => {}, { delay: remaining - 1.25 });
      else await new Promise(resolve => setTimeout(resolve, remaining - 1.25));
    }
    while (performance.now() < time) { /* only the final pacing margin */ }
  };

  loop.stop();
  loop.schedule = () => {};
  try {
    await queue.onSubmittedWorkDone();
    loop.start();
    const origin = loop.lastTime;
    let target = origin, tickStart, accumulatorStart, clockStart, previous = origin;
    for (let i = -warmup; i < frames; i++) {
      if (i === 0) {
        tickStart = loop.ticks;
        accumulatorStart = loop.accumulator;
        clockStart = previous;
      }
      target += period;
      await waitUntil(target);
      const skipped = Math.max(0, Math.floor((performance.now() - target) / period));
      target += skipped * period;
      if (document.hidden || loop.hidden || !loop.running || loop.rafId || play.menuOpen ||
          play.inFilm || lost) throw Error('Playback interrupted, visibility changed or device lost');
      // The real render callback follows the player, so change yaw, not the camera matrix.
      player.yaw = startYaw + .45 * Math.sin(2 * Math.PI * i / frames);
      const calls = r.info.render.calls, ticks = loop.ticks;
      const start = performance.now();
      loop.frame(start);
      const submitted = performance.now();
      await queue.onSubmittedWorkDone();
      const end = performance.now();
      if (loop.lastTime !== start || loop.rafId || r.info.render.calls <= calls) {
        throw Error('Missing full loop frame or unexpected automatic scheduling');
      }
      if (i >= 0) samples.push({
        slotOffsetMs: target - clockStart, startOffsetMs: start - clockStart, intervalMs: start - previous,
        lateMs: start - target, cpuMs: submitted - start, queueWaitMs: end - submitted,
        workMs: end - start, deadlineDeltaMs: end - (target + period),
        ticks: loop.ticks - ticks, renderCalls: r.info.render.calls - calls, skipped,
      });
      previous = start;
    }
    const timingMs = previous - clockStart;
    const adapter = device.adapterInfo;
    return {
      backend: 'webgpu', adapter: adapter && { vendor: adapter.vendor, architecture: adapter.architecture,
        description: adapter.description, fallback: adapter.isFallbackAdapter },
      size: [r.domElement.width, r.domElement.height], scene: play.tutorial,
      simulationHz: 1 / loop.step, ticks: loop.ticks - tickStart, timingMs,
      expectedTicks: Math.floor((accumulatorStart + timingMs / 1000) / loop.step + 1e-9),
      samples,
    };
  } finally {
    loop.stop();
    loop.schedule = schedule;
    player.yaw = startYaw;
    loop.start();
  }
}

function summarize(raw, targetHz) {
  const { samples, timingMs, ...info } = raw;
  const budget = 1000 / targetHz;
  const histogram = {};
  for (const { ticks } of samples) histogram[ticks] = (histogram[ticks] ?? 0) + 1;
  const stats = field => summary(samples.map(sample => sample[field]));
  return {
    ...info, targetHz, budgetMs: round(budget), frames: samples.length,
    timingMs: round(timingMs), measuredLoopHz: round(1000 * samples.length / timingMs),
    measuredTickHz: round(1000 * info.ticks / timingMs), ticksPerFrameHistogram: histogram,
    cpuMs: stats('cpuMs'), queueWaitMs: stats('queueWaitMs'), workMs: stats('workMs'),
    frameIntervalMs: stats('intervalMs'), startLatenessMs: stats('lateMs'),
    workOverBudget: samples.filter(s => s.workMs > budget).length,
    missedDeadlines: samples.filter(s => s.deadlineDeltaMs > 0).length,
    skippedSlots: samples.reduce((sum, s) => sum + s.skipped, 0),
    renderCalls: samples.reduce((sum, s) => sum + s.renderCalls, 0),
  };
}

const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true, args: ['--use-angle=metal', '--no-first-run'],
});
const town=process.argv.includes('--town');
const report = {
  browser: browser.version(), base, viewport, warmup, frames, physicalRefreshHz: null,
  scope: 'Headless Edge, ' + (town?'ch1 town':'ch1 tutorial cave after both skips') + ', one player yaw sweep per run. ' +
    'Work spans the real loop.frame through queue.onSubmittedWorkDone. Queue wait includes callback overhead. ' +
    'Measures neither physical refresh nor compositor presentation. Headless rAF is a separate baseline.',
  runs: [], errors: [],
};
try {
  for (const scale of [1, 2]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
    let bundle;
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('response', response => {
      const path = new URL(response.url()).pathname;
      if (/\/assets\/index-[^/]+\.js$/.test(path)) bundle = path.split('/').at(-1);
      if (response.status() >= 400 && path !== '/favicon.ico') report.errors.push([path, response.status()]);
    });
    await page.goto(new URL('?chapter=1&lang=zh&qa=1'+(town?'&level=stage01_01_town':''), base).href);
    await page.locator('#loading').waitFor({state: 'hidden', timeout: 60000});
    await page.keyboard.press('Shift');
    for (const id of (town?[]:[1, 14011])) {
      await page.waitForFunction(id => window.dqbPlay?.qaCutsceneState?.sceneId === id &&
        [...document.querySelectorAll('.dialogue-text')].some(el => el.getClientRects().length && el.textContent.trim()), id);
      await page.keyboard.press('Escape');
    }
    await page.waitForFunction(town => window.dqbLoop?.running && !window.dqbPlay.menuOpen &&
      (town ? window.dqbPlay.options.levelName==='stage01_01_town' : window.dqbPlay.tutorial === 14051) && window.dqbManager.meshedChunks && !window.dqbManager.activeJobs,town);
    await page.waitForTimeout(1800);
    const raf = await page.evaluate(async () => {
      const times = [];
      for (let i = 0; i <= 45; i++) times.push(await new Promise(resolve => requestAnimationFrame(resolve)));
      return times.slice(1).map((t, i) => t - times[i]);
    });
    const headlessRafHz = round(1000 * raf.length / raf.reduce((sum, ms) => sum + ms, 0));
    for (const targetHz of [90, 120]) {
      const raw = await page.evaluate(measure, { targetHz, frames, warmup });
      const run = { scale, bundle, headlessRafHz, headlessRafIntervalMs: summary(raf), ...summarize(raw, targetHz) };
      report.runs.push({ ...run, samples: raw.samples.map(row =>
        Object.fromEntries(Object.entries(row).map(([key, value]) => [key, round(value)]))) });
      console.log(JSON.stringify(run));
      assert.equal(run.frames, frames);
      assert.deepEqual(run.size, [viewport.width * scale, viewport.height * scale]);
      assert.ok(run.ticks > 0 && run.renderCalls >= frames);
      assert.ok(run.ticks <= run.expectedTicks + 1);
      assert.deepEqual(report.errors, []);
    }
    await page.close();
  }
  assert.equal(new Set(report.runs.map(r => r.bundle)).size, 1, 'Build changed between pages');
} catch (error) {
  report.errors.push(String(error));
  throw error;
} finally {
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  console.log('Report', file);
  await browser.close();
}
// Edge's detached helpers can retain Node's inherited pipes after browser.close().
// The report was flushed synchronously and all assertions completed above.
setTimeout(() => process.exit(), 1000).unref();
