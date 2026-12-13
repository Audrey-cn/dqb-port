// Isolate CPU submission + GPU completion. No compositor, no FPS extrapolation.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-frames';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const browser=await chromium.launch({headless:true, executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
 args:['--use-angle=metal','--no-first-run']});
const report={browser:browser.version(),base,runs:[]};
try {
 for(const scale of [1,2]){
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:scale});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if (/assets\/index-.*\.js$/.test(r.url())) report.bundle=r.url().split('/').at(-1);});
  await page.goto(new URL('?chapter=1&lang=zh&qa=1',base).href);
  await page.locator('#loading').waitFor({state:'hidden'});
  await page.keyboard.press('Shift');
  for(const text of ['龙王','你醒来了吗']){
    await page.locator('.dialogue-text:visible').filter({hasText:text}).first().waitFor();
    await page.keyboard.press('Escape');
  }
  await page.locator('.interact-prompt:visible').filter({hasText:'WASD'}).waitFor();
  await page.waitForTimeout(2000);
  const times=await page.evaluate(async()=>{
    const {dqbRenderer:r,dqbCamera:c,dqbManager:m,dqbLoop:loop}=window;
    const queue=r.backend.device.queue, yaw=c.rotation.y;
    loop.stop();
    const samples=[];
    await queue.onSubmittedWorkDone();
    for(let i=-12;i<180;i++){
      c.rotation.y=yaw+Math.sin(i*Math.PI/90)*0.45;
      const t=performance.now();
      r.render(m.scene,c);
      await queue.onSubmittedWorkDone();
      if(i>=0) samples.push(performance.now()-t);
    }
    samples.sort((a,b)=>a-b);
    const p=q=>+samples[Math.ceil(samples.length*q)-1].toFixed(2);
    return {size:[r.domElement.width,r.domElement.height],samples:samples.length,
      p50ms:p(0.5),p95ms:p(0.95),p99ms:p(.99),maxMs:p(1),within16_67ms:samples.filter(t=>t<=1000/60).length};
  });
  console.log(times);
  assert.deepEqual(errors,[]);
  report.runs.push(times);
  await page.close();
 }
 writeFileSync(join(out,'gpu-headroom.json'),JSON.stringify(report,null,2));
} finally { await browser.close(); }
