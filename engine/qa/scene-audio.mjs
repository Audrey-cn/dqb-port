import {enterTitle} from './title-entry.mjs';
// Run against a private dev/preview URL. DQB_BASE=http://127.0.0.1:5192/ node qa/scene-audio.mjs
// --aac rejects only the Opus probe. New temporary desktop profile; ordinary keys
// and travel controls. Read QA physics and animation state, never advance them.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-scene-audio';
const aac = process.argv.includes('--aac');
mkdirSync(out, {recursive:true});
const browser = await chromium.launch({
  headless: true, executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  args: ['--use-angle=metal', '--no-first-run', '--autoplay-policy=document-user-activation-required'],
});
const page = await browser.newPage({viewport:{width:1366,height:768}});
const report = {base, browser:browser.version(), aac, errors:[], audioWarnings:[], scenes:[], pages:[]};
page.setDefaultTimeout(22000);
if (aac) await page.route('**/audio/se_148.opus', route => route.fulfill({status:200,body:'probe-failure'}));
page.on('pageerror', error => report.errors.push(error.message));
page.on('console', msg=>{
  if (msg.type()==='warning' && msg.text().includes('[audio]')) {
    report.audioWarnings.push({url:page.url(), warning:msg.text()});
  }
});
page.on('response', response => {
  const path = new URL(response.url()).pathname;
  if (response.status() >= 400 && path !== '/favicon.ico') report.errors.push([path,response.status()]);
});
await page.addInitScript(() => {
  const log = window.audioTrace = {events:[], frames:[]};
  const record = (kind, data={}) => log.events.push({kind, ms:performance.now(), ...data});
  // decodeAudioData detaches a copy. Match it to its response by size and
  // content, then observe source.start(), including cache hits and replays.
  const files = new Map(), buffers = new WeakMap();
  const fingerprint = b => b.byteLength+':'+new Uint8Array(b, Math.max(0,b.byteLength-96)).join(',');
  const read = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = async function() {
    const data = await read.call(this);
    const match = /\/audio\/((?:se|bgm)_\d+\.(?:m4a|opus))$/.exec(this.url);
    if (match) files.set(fingerprint(data),match[1]);
    return data;
  };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function(data,...args) {
    const file = files.get(fingerprint(data));
    const pending = decode.call(this,data,...args);
    if (file) pending.then(buffer=>buffers.set(buffer,file),()=>{});
    return pending;
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(...args) {
    const file = buffers.get(this.buffer);
    const when = args[0] ?? 0, context = this.context;
    const at = performance.now();
    const result = start.apply(this,args);
    if (file) {
      const channel = this.buffer.getChannelData(0);
      let index = 0;
      const max = Math.min(channel.length, Math.ceil(this.buffer.sampleRate*.2));
      while (index<max && Math.abs(channel[index]) < .00316) index++;
      record('start',{ms:at, file, when, clock:context.currentTime,
        onsetMs:index<max ? index*1000/this.buffer.sampleRate : null,
        baseLatency:context.baseLatency, outputLatency:context.outputLatency,
        loop:this.loop, tutorial:window.dqbPlay?.tutorial});
    }
    return result;
  };
  window.addEventListener('keydown',e=>{
    if (!e.repeat) record('key',{key:e.code});
  },true);
  function sample() {
    const player = window.dqbPlayer, chase = window.dqbChase;
    if (player && !log.tracing) {
      log.tracing=true;
      const update = player.update;
      player.update = function(...args) {
        const grounded = this.grounded;
        const result = update.apply(this,args);
        if (grounded && !this.grounded && this.velocity.y>0) record('takeoff');
        if (!grounded && this.grounded) record('landing');
        return result;
      };
    }
    // A separate rAF subscriber can run immediately before the mixer and
    // attribute the previous pose to this frame. Observe the actual update.
    if (chase && player && !log.tracingFrames) {
      log.tracingFrames=true;
      const mix = chase.update;
      chase.update = function(...args) {
        const result = mix.apply(this,args);
        if (this.active) {
          const phase = this.active.time / this.active.getClip().duration;
          log.frames.push({ms:performance.now(),clip:this.clip,phase,speed:player.groundSpeed,grounded:player.grounded});
        }
        return result;
      };
    }
    if (!log.tracingFrames) requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
});

const stem = file=>file.split('.')[0];
const starts = (log, re)=>log.events.filter(e=>e.kind==='start' && re.test(stem(e.file)));
const wait = (fn,arg)=>page.waitForFunction(fn,arg,{timeout:45000});
const key = k=>page.keyboard.press(k);
const snapshot = async label => {
  const log = await page.evaluate(()=>window.audioTrace);
  report.pages.push({label,...log});
  return log;
};
async function music(label, wanted) {
  await wait(name=>window.audioTrace.events.some(e=>e.file?.split('.')[0]===name),wanted);
  const scene = await page.evaluate(label=>({
    label, current:window.dqbAudio?.status.bgmCue,
    music:window.audioTrace.events.filter(e=>e.file?.startsWith('bgm_')).map(e=>e.file),
  }),label);
  report.scenes.push(scene);
  assert.equal(stem(scene.music.at(-1)), wanted);
  console.log(label,scene.music.at(-1),scene.current ?? '');
}
function sync(log) {
  const keys = log.events.filter(e=>e.key==='Space');
  const jumps = starts(log,/^se_342$/);
  const lands = starts(log,/^se_(3[89]\d|40[01])$/);
  const steps = starts(log,/^se_2[2-6]\d$/);
  const takeoffs = log.events.filter(e=>e.kind==='takeoff');
  const exit = log.events.find(e=>e.key==='KeyK').ms;
  const landings = log.events.filter(e=>e.kind==='landing' && e.ms>keys[0].ms && e.ms<exit);
  const firstClip = (key,clip) => log.frames.find(f=>f.ms>=key.ms && f.clip===clip)?.ms;
  assert.equal(takeoffs.length,keys.length);
  assert.equal(jumps.length,keys.length);
  assert.equal(lands.length,keys.length);
  assert.equal(landings.length,keys.length);
  const ms = v=>Math.round(v*10)/10;
  report.jumpTiming = keys.map((k,i)=>({
    keyToTakeoff:ms(takeoffs[i].ms-k.ms), keyToSource:ms(jumps[i].ms-k.ms),
    jumpSourceMinusPose:ms(jumps[i].ms-firstClip(k,'cbbm_jump_1')),
    landingSourceMinusPose:ms(lands[i].ms-firstClip(k,'cbbm_jump_a_3')),
    takeoffToSource:ms(jumps[i].ms-takeoffs[i].ms),
    landingToSource:ms(lands[i].ms-landings[i].ms),
    jumpPcmLead:jumps[i].onsetMs, landingPcmLead:lands[i].onsetMs,
  }));
  // Compare source start to the closest frame in which the animated foot
  // crosses its marker. This measures mixer time, not display scanout.
  const contacts = [];
  let previous = null;
  for (const f of log.frames) {
    const run = f.clip==='cbnm_run';
    const movement = run || f.clip==='cbnm_walk';
    if (movement) {
      const phase = f.phase*2 - (run ? .1 : 0);
      if ((!previous && phase>=0) || (previous && phase>=0 && Math.floor(previous.phase)!==Math.floor(phase))) {
        contacts.push({ms:f.ms,clip:f.clip});
      }
      previous = {phase};
    } else previous=null;
  }
  report.stepTiming = steps.map(s=>{
    const frame = contacts.reduce((best,f)=>!best||Math.abs(f.ms-s.ms)<Math.abs(best.ms-s.ms)?f:best,null);
    return {file:s.file,clip:frame?.clip,sourceMinusFrame:frame ? ms(s.ms-frame.ms) : null,pcmLead:s.onsetMs};
  });
  console.log('jumps',report.jumpTiming,'steps',report.stepTiming);
  assert(steps.length>=4,'expected alternating walk/run contacts');
  assert(report.stepTiming.some(e=>e.clip==='cbnm_walk') && report.stepTiming.some(e=>e.clip==='cbnm_run'));
  assert(report.stepTiming.every(e=>e.sourceMinusFrame!==null && Math.abs(e.sourceMinusFrame)<120));
  assert(report.jumpTiming.every(e=>e.takeoffToSource<120 && e.landingToSource<120));
}
try {
  await page.goto(new URL('?qa=1&lang=zh',base).href);
  await enterTitle(page);
  await page.locator('.title-menu button').first().waitFor();
  await key('Shift');
  await music('title','bgm_2');
  await snapshot('title');
  await page.getByRole('button',{name:'开始冒险'}).first().click();
  await page.waitForURL(/chapter=1/);
  await wait(()=>window.dqbPlay?.qaCutsceneState.sceneId===1);
  await key('Shift');
  await music('throne','bgm_6');
  await key('Escape');
  await wait(()=>window.dqbPlay?.qaCutsceneState.sceneId===14011);
  await wait(()=>window.audioTrace.events.some(e=>e.file?.startsWith('se_172.')));
  await key('Escape');
  await music('tomb','bgm_18');
  await wait(()=>window.dqbPlayer?.grounded && window.dqbChase?.clip==='cbbm_id0');
  await page.waitForTimeout(450);
  for (let i=1;i<=3;i++) {
    await key('Space');
    await wait(n=>window.audioTrace.events.filter(e=>e.kind==='takeoff').length>=n && window.dqbPlayer.grounded,i);
    await page.waitForTimeout(350);
  }
  await page.keyboard.down('z');
  await page.keyboard.down('w');
  await page.waitForTimeout(820);
  await page.keyboard.up('w');
  await page.keyboard.up('z');
  // The first wall in front of the spawn is close. Run back across the
  // same floor to observe two planted strides before a collision stops us.
  await page.waitForTimeout(250);
  await page.keyboard.down('Shift');
  await page.keyboard.down('s');
  await page.waitForTimeout(830);
  await page.keyboard.up('s');
  await page.keyboard.up('Shift');
  await page.waitForTimeout(400);
  await key('KeyK');
  await wait(()=>window.dqbPlay?.qaCutsceneState.sceneId===14201);
  await music('outside','bgm_3');
  await key('Escape');
  await wait(()=>!window.dqbPlay.inFilm);
  const opening = await snapshot('chapter');
  sync(opening);
  assert.deepEqual(starts(opening,/^bgm_/).map(e=>stem(e.file)),['bgm_6','bgm_18','bgm_3']);
  await key('KeyT');
  await page.locator('[data-key="stage01_01_town"]').first().click();
  await page.waitForURL(/level=stage01_01_town/);
  await wait(()=>!!window.dqbPlay);
  await key('Shift');
  await music('before-banner','bgm_3');
  await snapshot('town');
  assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.audioWarnings,[]);
  const ext = aac ? '.m4a' : '.opus';
  assert(report.pages.every(log=>starts(log,/./).every(e=>e.file.endsWith(ext))));
  report.passed=true;
} catch(error) {
  report.failure=String(error);
  console.error(await page.evaluate(()=>({
    url:location.href,text:document.body.innerText.slice(0,260), scene:window.dqbPlay?.qaCutsceneState.sceneId,
    audio:window.dqbAudio?.status,events:window.audioTrace.events.slice(-8),
  })).catch(()=>null));
  await snapshot('failure').catch(()=>{});
  throw error;
} finally {
  writeFileSync(join(out,aac?'scene-aac.json':'scene-opus.json'),JSON.stringify(report,null,2));
  await browser.close();
}
