// Desktop gameplay only. Real Chromium display cadence, no RAF overrides,
// no debug overlay, recording, teleports or modified physics.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-frames';
mkdirSync(out,{recursive:true});
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const uncapped=process.argv.includes('--uncapped');
const browser=await chromium.launch({headless:true, executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
 args:['--use-angle=metal','--no-first-run',...(uncapped?['--disable-frame-rate-limit','--disable-gpu-vsync']:[])]});
const report={browser:browser.version(),base,uncapped,runs:[]};
try {
 for(const scale of (process.env.DQB_DPRS ?? '1,2').split(',').map(Number)){
  const viewport={width:1440,height:900};
  const page=await browser.newPage({viewport,deviceScaleFactor:scale});
  const run={viewport,scale,errors:[]};
  report.runs.push(run);
  page.on('pageerror',e=>run.errors.push(e.message));
  page.on('response',r=>{if (/assets\/index-.*\.js$/.test(r.url())) run.bundle=r.url().split('/').at(-1);});
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(name,...args){
      const result=get.call(this,name,...args);
      if(this.id==='viewport' && result) window.gpuBackend=name;
      return result;
    };
    let passes=0;
    // Count submitted draw commands independently of display refresh.
    const proto=window.GPURenderPassEncoder?.prototype;
    if(proto) for(const name of ['draw','drawIndexed','drawIndirect','drawIndexedIndirect']){
      const original=proto[name];
      if(!original) continue;
      proto[name]=function(...args){ passes++; return original.apply(this,args); };
    }
    const longTasks=[];
    new PerformanceObserver(list=>{for(const e of list.getEntries()) longTasks.push([e.startTime,e.duration]);}).observe({type:'longtask'});
    window.beginMeasurement=()=>{
      const draws=passes;
      const ms=[],timestamps=[],sizes=[],actual=[];
      const canvas=document.querySelector('#viewport');
      let last,raf;
      const frame=now=>{
        if (last!==undefined) ms.push(now-last);
        last=now;
        timestamps.push(now);
        actual.push(performance.now());
        const size=canvas.width+'x'+canvas.height;
        if(size!==sizes.at(-1)) sizes.push(size);
        raf=requestAnimationFrame(frame);
      };
      raf=requestAnimationFrame(frame);
      window.readMeasurement=()=>{
        cancelAnimationFrame(raf);
        const elapsed=timestamps.at(-1)-timestamps[0];
        ms.sort((a,b)=>a-b);
        const delta=actual.slice(1).map((t,i)=>t-actual[i]).sort((a,b)=>a-b);
        const p=q=>+ms[Math.ceil(ms.length*q)-1].toFixed(2);
        return {backend:window.gpuBackend,drawsPerFrame:passes?+((passes-draws)/timestamps.length).toFixed(2):null,sizes,frames:ms.length,elapsedMs:Math.round(elapsed),
          fps:+(1000*ms.length/elapsed).toFixed(2),wallP99:+delta[Math.floor(delta.length*.99)].toFixed(2),wallOver25:delta.filter(t=>t>25).length,p50:p(.5),p95:p(.95),p99:p(.99),max:p(1),
          over25:ms.filter(t=>t>25).length,over50:ms.filter(t=>t>50).length,
          longTasks:longTasks.filter(([t])=>t>=timestamps[0]&&t<=timestamps.at(-1)).map(([,d])=>d)};
      };
    };
  });
  await page.goto(base+'?chapter=1&lang=zh'+(process.argv.includes('--webgl')?'&webgl=1':''));
  await page.locator('#loading').waitFor({state:'hidden'});
  await page.keyboard.press('Shift');
  for(const text of ['龙王','你醒来了吗']) {
    await page.locator('.dialogue-text:visible').filter({hasText:text}).first().waitFor();
    await page.keyboard.press('Escape');
  }
  await page.locator('.interact-prompt:visible').filter({hasText:'WASD'}).waitFor();
  await page.waitForTimeout(1800);
  assert(!await page.evaluate(()=>!!window.dqbPlay));
  await page.evaluate(()=>window.beginMeasurement());
  const keys=page.keyboard;
  await keys.down('w');
  await page.waitForTimeout(370);
  await keys.press('Space');
  await page.waitForTimeout(1350);
  await keys.down('Shift');
  for(let i=0;i<3;i++){
    await keys.press('Space');
    await page.waitForTimeout(840);
  }
  await keys.up('Shift');
  await keys.up('w');
  for(const k of ['d','a','s','d']){
    await keys.down(k);
    await page.waitForTimeout(830);
    await keys.up(k);
  }
  run.movement=await page.evaluate(()=>window.readMeasurement());
  console.log(JSON.stringify(run));
  assert.deepEqual(run.errors,[]);
  assert(run.movement.frames>0);
  await page.close();
 }
} finally {
 writeFileSync(out+(uncapped?'/uncapped.json':'/frames.json'),JSON.stringify(report,null,2));
 await browser.close();
}
