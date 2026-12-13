// Desktop QA. Isolated browser context, original DQBW and inventory actions.
// Run against preview with node qa/cave-parts.mjs or override DQB_BASE.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const {chromium} = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-cave-parts';
mkdirSync(out,{recursive:true});
const browser = await chromium.launch({
  executablePath: process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  args:['--use-angle=metal'],headless:true,
});
const errors = [];
try {
  const page = await browser.newPage({viewport:{width:1280,height:720}});
  page.on('pageerror', e=>errors.push(e.message));
  page.on('response', r=>{if(r.status()>=400 && !r.url().endsWith('/favicon.ico')) errors.push(r.url());});
  const url = new URL('?qa=1&lang=zh&level=stage01_01_tutorial01&chapter=1&video=off',base);
  if(process.env.DQB_WEBGL) url.searchParams.set('webgl','1');
  await page.goto(url.href);
  const ready = () => page.waitForFunction(()=> window.dqbPlay?.bgRenderer?.summary?.markerInstances > 0
    && window.dqbLoop && window.dqbManager.meshedChunks && !window.dqbManager.activeJobs);
  await ready();
  // A fresh chapter opens on two dialogue scenes. Reach free movement by
  // the regular skip key, without changing any quest or inventory state.
  for (const text of ['龙王','你醒来了吗']) {
    await page.locator('.dialogue-text:visible').filter({hasText:text}).first().waitFor({timeout:30000});
    await page.keyboard.press('Escape');
  }
  await page.waitForFunction(()=>!window.dqbPlay.menuOpen && window.dqbPlay.tutorial===14051);
  await page.waitForTimeout(600);
  const {png,...walk} = await page.evaluate(async()=>{
    const {dqbPlay:game,dqbPlayer:p,dqbLoop:loop,dqbManager:m,dqbCamera:c,dqbRenderer:r}=window;
    loop.stop();
    const store=game.options.store;
    const tick=(x=0)=>p.update({consumeModeToggle:()=>false,consumeJump:()=>false,moveX:x,moveY:0,sprint:false, slowWalk:true},1/60);
    p.yaw=0;
    p.teleport(3.45,5,8.5);
    const ys=[];
    for(let i=0;i<180;i++){ tick(1); ys.push(p.position.y); }
    const end=p.position.toArray();
    const land=(x,z)=>{
      p.teleport(x,6,z);
      for(let i=0;i<60;i++) tick();
      return p.position.y;
    };
    const grass=land(5.5,8.5),table=land(2.5,7.5),anchor=land(3.5,6.5);
    const canvas=r.domElement,out=document.createElement('canvas');
    out.width=canvas.width; out.height=canvas.height;
    c.position.set(6,7.95,9.1); c.lookAt(3,5.35,7);
    for(let i=0;i<3;i++){ await new Promise(requestAnimationFrame); r.render(m.scene,c); }
    out.getContext('2d').drawImage(canvas,0,0);
    const png=out.toDataURL();
    p.teleport(5.5,5,7.5);
    p.yaw=Math.PI;
    p.pitch=-Math.atan2(game.options.config.eyeHeight-0.5,1);
    loop.start();
    return {entry:[...document.querySelectorAll('script[type=module][src]')].at(-1)?.src,
      backend:r.backend.isWebGPUBackend?'WebGPU':'WebGL2',grass,table,anchor,end,
      min:Math.min(...ys),max:Math.max(...ys),raw:store.getBlock(5,5,8),png};
  });
  writeFileSync(join(out,'workbench.png'),Buffer.from(png.split(',')[1],'base64'));
  await page.waitForFunction(()=>{
    const h=window.dqbPlay.hover;
    return h && h.x===5 && h.y===5 && h.z===8;
  },null,{timeout:5000});
  const harvest=await page.evaluate(async()=>{
    const game=window.dqbPlay, before=game.inventory.count(1201);
    const tool=game.inventory.equippedToolId, part=game.partAtCell.get('5,5,8');
    if(!game.qaAttack())throw Error('Attack input rejected');
    const until=performance.now()+3500;
    while(game.options.store.getBlock(5,5,8)!==0&&performance.now()<until)await new Promise(requestAnimationFrame);
    return {tool,part,count:game.inventory.count(1201)-before,block:game.options.store.getBlock(5,5,8),save:game.saveNow('manual')};
  });
  await page.reload();
  await ready();
  const restored=await page.evaluate(()=>window.dqbStore.getBlock(5,5,8));
  const result={base,browser:browser.version(),walk,harvest,restored,errors};
  writeFileSync(join(out,'cave-parts.json'),JSON.stringify(result,null,2)+'\n');
  console.log(result);
  assert.deepEqual(errors,[]);
  assert.equal(walk.raw,255);
  assert.ok(walk.end[0]>7,'must cross all three grass anchors');
  assert.deepEqual([walk.min,walk.max,walk.grass,walk.anchor,walk.table],[5,5,5,5.75,5.75]);
  // BGParts 1 clears with empty hands. Only the gardening shovel returns
  // item 1201. qa/hardness.mjs exercises both branches with equipped tools.
  assert.deepEqual(harvest,{tool:0,part:1,count:0,block:0,save:true});
  assert.equal(restored,0);
} finally { await browser.close(); }
