// Fixed-step replay of original cave geometry. QA teleports to the
// beginning of each path only. No edits, simulated terrain or inventory grants.
// Run against preview with node qa/edge-motion.mjs or override DQB_BASE.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const {chromium} = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-edge-motion';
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

  const result = await page.evaluate(()=>{
    const {dqbPlay:game,dqbPlayer:p,dqbLoop:loop,dqbChase:chase,dqbStore:store}=window;
    loop.stop();
    const {blockTable:b,config}=game.options;
    const solid=(x,y,z)=>store.isSolidAt(x,y,z,b);
    const eye=p.position.clone();
    const run=({name,x,y,z,yaw,moveX=0,moveY=1,sprint=false,slowWalk=false,count=64,pitch=-.36})=>{
      const keys={moveX,moveY,sprint,slowWalk,consumeJump:()=>false,consumeModeToggle:()=>false};
      p.teleport(x,y,z);
      p.yaw=yaw; p.pitch=pitch;chase.initialized=false;chase.release=0;
      let latest,clips=[],flips=0;
      const samples=[];
      for(let i=0;i<count;i++){
        const pos=p.position.toArray();
        p.update(keys,1/60);
        p.cameraPosition(eye,1);
        chase.update(eye,p,config.eyeHeight,solid,1/60);
        const [px,py,pz]=p.position.toArray();
        const dy=py-pos[1],dd=i?chase.distance-latest.distance:0;
        if(i && dy*latest.dy<-0.00001) flips++;
        if(clips.at(-1)!==chase.clip)clips.push(chase.clip);
        latest={x:px,y:py,z:pz,dy,dd,distance:chase.distance,
          grounded:p.grounded,travel:Math.hypot(px-pos[0],pz-pos[2]),
          camera:i?Math.hypot(eye.x-latest.eye[0],eye.y-latest.eye[1],eye.z-latest.eye[2]):0,eye:eye.toArray()};
        samples.push(latest);
      }
      const round=n=>+n.toFixed(5);
      const max=k=>round(Math.max(...samples.map(s=>Math.abs(s[k]))));
      return {name,frames:count,start:[x,y,z],end:p.position.toArray().map(round),clips,flips,
        air:samples.filter(s=>!s.grounded).length,vertical:max('dy'),stride:max('travel'),
        cameraDelta:max('camera'),zoomDelta:max('dd'),maxPull:round(-Math.min(...samples.map(s=>s.dd)))};
    };
    if(!chase.actor || !chase.enabled) throw Error('Missing actor');
    return {entry:[...document.querySelectorAll('script[type=module][src]')].at(-1)?.src,
      half:config.playerWidth/2, routes:[
        run({name:'grazing corner',x:25.5,y:5,z:8.5,yaw:Math.PI/4+.065}),
        run({name:'soil rim',x:11.25,y:18,z:26+config.playerWidth/2,yaw:0,moveX:1,moveY:0.05,count:32}),
        run({name:'parallel',x:13.75,y:18,z:26+config.playerWidth/2,yaw:0,moveX:-1,moveY:0,count:32}),
        run({name:'step out',x:16.5,y:1,z:15.5,yaw:0,count:39}),
        run({name:'tomb stairs',x:25.5,y:10,z:27.5,yaw:Math.PI/2,slowWalk:true,count:239}),
        run({name:'end of rim',x:15.32,y:1,z:14+config.playerWidth/2,yaw:0,moveX:1,moveY:0.05,count:50}),
        run({name:'slow at full block',x:16.5,y:1,z:15.5,yaw:0,slowWalk:true,count:120}),
      ]};
  });
  const report={base,browser:browser.version(),errors,...result};
  writeFileSync(join(out,'edge-motion.json'),JSON.stringify(report,null,2)+'\n');
  for(const row of report.routes)console.log(JSON.stringify(row));
  assert.deepEqual(errors,[]);
  if(!process.argv.includes('--baseline')){
    const [corner,rim,parallel,step,stairs,end,slow]=report.routes;
    assert(corner.maxPull<0.3,'sudden boom contraction');
    for(const row of [rim,parallel]){
      assert.equal(row.air,0);
      assert.equal(row.vertical,0);
      assert(Math.abs(row.end[0]-row.start[0])>2);
    }
    // checkAutoClimb takes the curved input. Walk ~.294 < .89, full WASD >= .89.
    assert.equal(slow.end[1],1);
    assert.equal(slow.end[2],14.25);
    assert.equal(slow.air,0);
    assert.equal(slow.flips,0);
    assert.equal(step.end[1],2);
    assert.equal(stairs.end[1],12);
    assert.equal(end.end[1],2);
    for(const row of [step,stairs,end]){
      assert.equal(row.air,0);assert.equal(row.flips,0);
      assert(row.vertical<=1.1/0.24/60+1e-5);
      assert(!row.clips.some(n=>/_l?id0$/.test(n)));
    }
  }
} finally { await browser.close(); }
