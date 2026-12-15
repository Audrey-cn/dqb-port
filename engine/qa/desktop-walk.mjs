import {enterTitle} from './title-entry.mjs';
// Local desktop review. Record just the game page and the live game mix.
// Isolated profile, no camera, microphone or system capture. --stairs
// uses QA only to position the actor at the foot of an original stair flight.
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
function localFfmpeg() {
  if (process.env.DQB_FFMPEG) return process.env.DQB_FFMPEG;
  const lib = fileURLToPath(new URL('../../.venv/lib/',import.meta.url));
  const packageDir = join(lib,readdirSync(lib).find(path=>path.startsWith('python')), 'site-packages/imageio_ffmpeg/binaries');
  return join(packageDir,readdirSync(packageDir).find(path=>path.startsWith('ffmpeg-')));
}
const ffmpeg = localFfmpeg();
const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? import.meta.url)('playwright');
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-walk';
mkdirSync(out, {recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true, args:['--use-angle=metal','--no-first-run']
});
try {
  const page = await browser.newPage({viewport:{width:1280,height:720}});
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(target,...args) {
      const result = connect.call(this,target,...args);
      if (this instanceof GainNode && target === this.context.destination) window.reviewMaster = this;
      return result;
    };
  });
  const stairs=process.argv.includes('--stairs');
  const gear=process.argv.includes('--gear');
  assert(!(stairs&&gear));
  const base=process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
  if (gear) {
    // Isolated QA slot, same real landing and loadout as grip.mjs.
    await page.goto(new URL('?qa=1&lang=zh&chapter=1&level=stage01_01_town',base).href);
    await page.waitForFunction(()=>window.dqbChase?.actor?.visible && !dqbPlay.menuOpen);
    await page.evaluate(()=>{
      document.body.classList.remove('diagnostics');
      for(const id of [310,317,339])dqbPlay.inventory.add(id,1);
      dqbPlayer.teleport(19.5,2,9.5);
      dqbPlayer.yaw=0;
      dqbPlayer.pitch=-.16;
    });
    await page.keyboard.press('g');
    for (const [slot,id] of [[0,310],[5,317],[1,339]]) {
      await page.locator('.gear-slots [data-slot="'+slot+'"]').click();
      await page.locator('.gear-bag [data-item="'+id+'"]').click();
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>dqbChase.actor.userData.equipment.endsWith('/13/24') && dqbPlayer.grounded);
  } else {
  await page.goto(stairs ? new URL('?qa=1&lang=zh&chapter=1',base).href : base);
  if (!stairs) await enterTitle(page);
  if (!stairs) await page.getByRole('button',{name:'开始冒险'}).first().click();
  await page.waitForURL(/chapter=1/);
  await page.keyboard.press('Shift');
  for (const text of ['龙王','你醒来了吗']) {
    await page.locator('.dialogue-text:visible').filter({hasText:text}).first().waitFor();
    await page.keyboard.press('Escape');
  }
  await page.locator('.interact-prompt').filter({hasText:'WASD'}).waitFor();
  if (stairs) await page.evaluate(()=>{
    const p=window.dqbPlayer;
    document.body.classList.remove('diagnostics');
    p.teleport(25.5,10,27.99);
    p.yaw=Math.PI/2;
    p.pitch=-.42;
  });
  }
  await page.waitForTimeout(1400);
  const frames = [];
  const client = await page.context().newCDPSession(page);
  client.on('Page.screencastFrame',({data,metadata,sessionId})=>{
    void client.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
    frames.push({data, time:metadata.timestamp});
  });
  // The WebGPU canvas may yield a blank captureStream. Record the tab's
  // composited frames with their actual presentation times, including HUD.
  await client.send('Page.startScreencast',{format:'jpeg', quality:92, everyNthFrame:1});
  const start = await page.evaluate(stairs=>{
    if (!!window.dqbPlay!==stairs || window.reviewMaster?.context.state !== 'running') throw Error('Unexpected game or audio state');
    const port = window.reviewMaster.context.createMediaStreamDestination();
    window.reviewMaster.connect(port);
    const mimeType = 'audio/webm;codecs=opus';
    const recorder = new MediaRecorder(port.stream, {mimeType, audioBitsPerSecond:192000});
    const parts = [];
    recorder.ondataavailable = e=>parts.push(e.data);
    window.finishReview = () => new Promise((resolve, reject)=>{
      recorder.onstop = ()=>{
        const reader = new FileReader();
        reader.onload = ()=>resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(new Blob(parts,{type:mimeType}));
      };
      recorder.stop();
    });
    recorder.start();
    return Date.now()/1000;
  },stairs || gear);
  const pause = ms=>page.waitForTimeout(ms);
  const keys = page.keyboard;
  if (gear) {
    const stride=async(key,modifier,duration,target,jump=false)=>{
      if (modifier) await keys.down(modifier);
      await keys.down(key);
      await page.waitForFunction(v=>Math.abs(dqbPlayer.groundSpeed-v)<.01,target,{timeout:2600});
      await pause(180);
      if (jump) await keys.press('Space');
      await pause(duration-180);
      await keys.up(key);
      if (modifier) await keys.up(modifier);
      await pause(360);
    };
    await pause(600);
    await stride('d','z',1260,1.29465);
    await stride('d',null,690,4.4);
    await stride('a','Shift',785,5.94,true);
    await keys.press('x');
    await page.waitForFunction(()=>dqbChase.actor.userData.equipment.endsWith('/1/24'));
    await pause(420);
    await stride('d',null,890,4.4);
    await stride('a',null,900,4.4);
    await pause(420);
  } else if (stairs) {
    await pause(550);
    await keys.down('z');
    await keys.down('w');
    await page.waitForFunction(()=>dqbPlayer.position.x<20.45);
    await keys.up('w');
    assert.equal(await page.evaluate(()=>dqbPlayer.position.y),12);
    await pause(550);
    await keys.down('s');
    await page.waitForFunction(()=>dqbPlayer.position.x>25.3);
    await keys.up('s');
    await keys.up('z');
    assert.equal(await page.evaluate(()=>dqbPlayer.position.y),10);
    await pause(600);
  } else {
  await pause(850);
  await keys.down('w');
  await pause(360);
  await keys.press('Space');
  await pause(1450);
  await keys.down('Shift');
  for(let i=0;i<3;i++) {
    await keys.press('Space');
    await pause(840);
  }
  await keys.up('Shift');
  await keys.up('w');
  await pause(450);
  await keys.down('d');
  await pause(1050);
  await keys.up('d');
  await keys.down('a');
  await pause(1250);
  await keys.up('a');
  await pause(450);
  await keys.down('s');
  await pause(1050);
  await keys.up('s');
  await pause(850);
  }
  const data = await page.evaluate(()=>window.finishReview());
  await client.send('Page.stopScreencast');
  const audio = Buffer.from(data,'base64');
  const selected = frames.filter(f=>f.time>=start);
  console.log(selected.length,'frames,',audio.length,'bytes of sound');
  assert.deepEqual(errors,[]);
  assert(selected.length>120 && audio.length>30000);
  const tmp = mkdtempSync(join(tmpdir(),'dqb-capture-'));
  try {
    writeFileSync(join(tmp,'sound.webm'),audio);
    const list = ['ffconcat version 1.0'];
    let last = start;
    for (const [i,frame] of selected.entries()) {
      const next = selected[i+1]?.time ?? frame.time+1/30;
      const name = 'frame-'+i+'.jpg';
      writeFileSync(join(tmp,name),Buffer.from(frame.data,'base64'));
      list.push('file '+name, 'option framerate 1000','duration '+Math.max(0.001,next-last).toFixed(6));
      last = next;
    }
    writeFileSync(join(tmp,'frames.txt'),list.join('\n')+'\n');
    execFileSync(ffmpeg,['-loglevel','error','-y','-safe','0','-f','concat','-i',join(tmp,'frames.txt'),
      '-i',join(tmp,'sound.webm'),'-vf','fps=30,format=yuv420p','-c:v','libx264','-crf','17',
      '-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart',join(out,gear?'desktop-gear.mp4':stairs?'desktop-stairs.mp4':'desktop-walk.mp4')]);
  } finally {
    rmSync(tmp,{recursive:true,force:true});
  }
} finally {
  await browser.close();
}
