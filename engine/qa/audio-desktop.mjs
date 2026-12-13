import {enterTitle} from './title-entry.mjs';
// Desktop audio regression. Observe the WebAudio graph from a fresh Edge
// profile. No autoplay bypass, app audio calls, save injection or volume changes.
// The meter is parallel to the application's existing output connections.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-audio-desktop';
mkdirSync(out, {recursive:true});
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  args: ['--use-angle=metal', '--no-first-run', '--autoplay-policy=document-user-activation-required'],
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
page.setDefaultTimeout(14000);
const result = {base, assets: [], errors: [], streams: [], samples: []};
if (process.argv.includes('--aac')) {
  // Corrupt only the 354-byte Opus probe, then require real AAC playback.
  await page.route('**/audio/se_148.opus', route => route.fulfill({status:200, body:'probe-failure'}));
  result.forcedProbeFailure = true;
}
page.on('pageerror', error => result.errors.push(error.message));
page.on('response', response => {
  const { pathname } = new URL(response.url());
  if (response.status() >= 400 && pathname !== '/favicon.ico') result.errors.push(response.status() + ' ' + pathname);
  if (/\/audio\/.*\.(opus|m4a)$/.test(pathname)) result.streams.push(pathname.split('/').pop());
  if (/\/assets\/index-[^/]+\.js$/.test(pathname)) result.assets.push(pathname);
});
await page.addInitScript(() => {
  performance.setResourceTimingBufferSize(8000);
  const connect = AudioNode.prototype.connect;
  const meters = {};
  const stats = {};
  // Associate decoded buffers with real responses even though decodeAudio()
  // copies and detaches their ArrayBuffers. Observe individual post-gain SE
  // to distinguish footsteps from a continuous cave ambience on the SE bus.
  const files = new Map();
  const decoded = new WeakMap();
  const starts=[];
  const start=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(...args) {
    starts.push({stem:decoded.get(this.buffer),when:this.context.currentTime,loop:this.loop,
      loopStart:this.loopStart,loopEnd:this.loopEnd});
    return start.apply(this,args);
  };
  const key = bytes => bytes.byteLength + ':' + new Uint8Array(bytes, Math.max(0, bytes.byteLength - 96)).join(',');
  const read = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = async function() {
    const data = await read.call(this);
    const match = /\/audio\/((?:se|bgm)_\d+)\.(?:opus|m4a)$/.exec(this.url);
    if (match) files.set(key(data), match[1]);
    return data;
  };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function(data, ...rest) {
    const file = files.get(key(data));
    const result = decode.call(this, data, ...rest);
    if (file) result.then(buffer => decoded.set(buffer, file), () => {});
    return result;
  };
  let master;
  const buses = ['bgm', 'se', 'me'];
  function meter(name, node) {
    const analyser = node.context.createAnalyser();
    analyser.fftSize = 4096;
    connect.call(node, analyser);
    meters[name] = {analyser, data: new Float32Array(analyser.fftSize)};
    stats[name] = {peak: 0, rms: 0, frames: 0};
  }
  AudioNode.prototype.connect = function(target, ...args) {
    const ret = connect.call(this, target, ...args);
    if (this instanceof GainNode && target instanceof AudioDestinationNode) {
      master = this;
      meter('master', this);
    } else if (this instanceof GainNode && target === master && buses.length) {
      meter(buses.shift(), this);
    } else if (this instanceof AudioBufferSourceNode && decoded.has(this.buffer)) {
      const stem = decoded.get(this.buffer);
      const name = /^se_2[2-6]\d$/.test(stem) ? 'step' :
        /^se_(3[89]\d|40[01])$/.test(stem) ? 'land' : stem;
      meter(name, target);
    }
    return ret;
  };
  setInterval(() => {
    for (const [name, {analyser, data}] of Object.entries(meters)) {
      analyser.getFloatTimeDomainData(data);
      const s = stats[name];
      let power = 0;
      for (const value of data) {
        s.peak = Math.max(s.peak, Math.abs(value));
        power += value * value;
      }
      s.rms = Math.max(s.rms, Math.sqrt(power / data.length));
      if (power > .001) s.frames++;
    }
  }, 20);
  window.soundTest = {
    stats, starts,
    context: () => master.context,
    reset() {
      for (const name in stats) stats[name] = {peak: 0, rms: 0, frames: 0};
    },
    movie() {
      const video = document.querySelector('.opening-video-media');
      const stream = video.captureStream();
      if (stream.getAudioTracks().length === 0) throw Error('Movie has no live audio track');
      meter('movie', master.context.createMediaStreamSource(stream));
    },
  };
});

async function sample(step, buses) {
  await page.waitForFunction(names => names.every(name => window.soundTest.stats[name]?.rms > .0005), buses);
  const row = await page.evaluate(step => {
    const api = window.soundTest;
    const video = document.querySelector('.opening-video-media');
    return {
      phase: step, state: api.context().state, ...api.stats,
      video: video ? {muted: video.muted, volume: video.volume, position: video.currentTime} : null,
    };
  }, step);
  result.samples.push(row);
  console.log(step, row.state, ...buses.map(k => k + '=' + row[k].rms.toFixed(5)));
  assert.equal(row.state, 'running');
  return row;
}
const reset = () => page.evaluate(() => window.soundTest.reset());
const has = re => result.streams.some(s => re.test(s));
try {
  await page.goto(base);
  await page.locator('.title-enter, .title-menu button').first().waitFor();
  result.requiresGesture=await page.locator('.title-enter').isVisible();
  if (result.requiresGesture) await page.screenshot({path:join(out,'entry.png')});
  if (result.requiresGesture && process.argv.includes('--keyboard')) {
    await page.keyboard.press('Enter');
    result.gesture = 'Enter';
  } else await enterTitle(page);
  const first = page.locator('.title-menu button').first();
  await first.waitFor();
  await page.waitForFunction(() => !!window.soundTest.stats.master);
  await sample('menu-before-navigation', ['master','bgm','bgm_2']);
  await page.screenshot({path:join(out,'menu.png')});
  result.music=await page.evaluate(()=>window.soundTest.starts.find(s=>s.stem==='bgm_2'));
  assert.equal(result.music.loop,true);
  assert.equal(result.music.loopStart,1.909);
  assert.equal(result.music.loopEnd,34.777);
  if (process.argv.includes('--loop')) {
    await page.waitForFunction(t=>window.soundTest.context().currentTime>t,result.music.when+35.2,{timeout:50000});
    await reset();
    await sample('title-second-loop',['master','bgm','bgm_2']);
    assert.equal(await page.evaluate(()=>window.soundTest.starts.filter(s=>s.stem==='bgm_2').length),1);
  }
  await page.keyboard.press('ArrowDown');
  await sample('title', ['master','bgm','se','bgm_2','se_115']);
  assert(has(/^bgm_2\./), 'missing title menu music');
  const movie = page.getByRole('button', {name:'开场动画'});
  if (await movie.isVisible()) {
    await movie.click();
    await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.4);
    await page.evaluate(() => window.soundTest.movie());
    await reset();
    const clip = await sample('opening', ['movie']);
    assert.equal(clip.video.muted, false);
    assert(clip.video.volume > 0);
    assert(clip.master.peak < .001, 'game audio overlaps movie');
    await page.locator('.opening-video-skip').click();
    await reset();
    await sample('title-restored', ['master', 'bgm']);
  }
  // Simulate an OS/browser interruption. A genuine key must resume audio.
  await page.evaluate(() => window.soundTest.context().suspend());
  await reset();
  await page.keyboard.press('ArrowUp');
  await sample('resume', ['master', 'bgm', 'se']);
  if (!process.argv.includes('--title-only')) {
    await first.click();
    await page.waitForURL(/chapter=1/);
    await page.locator('#loading').waitFor({state:'hidden', timeout:55000});
    await page.keyboard.press('Shift');
    await sample('throne', ['master', 'bgm', 'bgm_6']);
    for (let i=0; i<10; i++) {
      if (await page.locator('.hud-btn').first().isVisible() && !(await page.locator('.dialogue-box').first().isVisible())) break;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(340);
    }
    await page.locator('.hud-btn').first().waitFor({state:'visible'});
    await page.waitForTimeout(900);
    await reset();
    await sample('cave', ['master', 'bgm','bgm_18']);
    await reset();
    await page.keyboard.down('w');
    try {
      // Files may have been preloaded. Wait for the meter on the actual source.
      await sample('walk', ['master','se','step']);
    } finally {
      await page.keyboard.up('w');
    }
    await page.waitForTimeout(800);
    await reset();
    await page.keyboard.press('Space');
    // Wait for the landing source, not for the network response.
    await sample('jump-land', ['master','se','se_342','land']);
    assert(has(/^se_342\./), 'missing jump cue');
    await page.waitForTimeout(500);
    await reset();
    await page.getByRole('button',{name:'委托 J'}).first().click();
    await sample('interaction', ['master','se','se_345']);
  }
  assert.deepEqual(result.errors, []);
  if (result.forcedProbeFailure) {
    assert(has(/^bgm_2\.m4a$/));
    assert(result.streams.every(name => name === 'se_148.opus' || name.endsWith('.m4a')));
  }
  result.passed = true;
} catch (error) {
  result.failed = String(error);
  result.current = await page.evaluate(() => ({url:location.href, text:document.body.innerText.slice(0,300), meters: window.soundTest.stats})).catch(()=>null);
  console.error(result.current, result.errors, result.streams);
  throw error;
} finally {
  writeFileSync(join(out,'audio.json'), JSON.stringify(result,null,2));
  await browser.close();
}
