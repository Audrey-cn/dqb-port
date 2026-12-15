// Real DQBW stair flights in desktop Edge. Drive the normal fixed-step
// Player controller after moving to the lower landing, without editing
// terrain, inventory, camera collision, quest state or vertical velocity.
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-stairs';
mkdirSync(out,{recursive:true});
const browser = await chromium.launch({
  executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true, args:['--use-angle=metal','--no-first-run'],
});
const report = { base, browser:browser.version(), when:new Date().toISOString(), rows: [], errors:[] };
// First ascending anchor, direction, run length, part id. Every sampled flight
// has a real landing at either end. No hand-built terrain or ramp fixtures.
const routes = {
  stage02_03_accent02: [[11,1,17,0,8,61]],
  stage04_02_battle04: [[19,1,47,1,7,61],[32,1,47,3,7,61]],
  stage04_03_refugees02: [[31,7,15,2,10,61]],
  freecraft_ship: [[9,1,14,0,9,207]],
  stage01_01_tutorial01: [[23,10,27,1,2,61]],
};

async function exercise([x,y,z,dir,n,id]) {
  const {dqbPlayer:p, dqbStore:store, dqbLoop:loop, dqbPlay:game, dqbWorld:world,
    dqbRenderer:renderer, dqbCamera:camera, dqbManager:manager} = window;
  loop.stop();
  const [dx,dz] = [[0,-1],[-1,0],[0,1],[1,0]][dir];
  const hz = game.options.config.simulationHz;
  const input = { consumeModeToggle:()=>false, consumeJump:()=>false, moveX:0, moveY:0, sprint:false };
  const markers=[];
  for(let i=0;i<n;i++) {
    const xx=x+dx*i, yy=y+i, zz=z+dz*i;
    const m=world.markers.find(m=>m.kind==='bgpart' && m.x===xx && m.y===yy && m.z===zz);
    markers.push([m?.id,m?.dir,store.getBlock(xx,yy,zz),store.slopeAt(xx,yy,zz)]);
  }
  const x0=x+0.5-dx, z0=z+0.5-dz;
  const progress = () => (p.position.x-x0)*dx + (p.position.z-z0)*dz;
  const move = forward => {
    p.yaw=Math.atan2(-dx*forward,-dz*forward);
    input.moveY=1;
    const trace=[];
    let airborne=0, reverse=0, maxStep=0, maxDeviation=0;
    for(let t=0;t<hz*(n+4);t++) {
      const old=p.position.y;
      p.update(input,1/hz);
      const change=(p.position.y-old)*forward;
      maxStep=Math.max(maxStep,Math.abs(change));
      if(change < -0.0001) reverse++;
      if(!p.grounded) airborne++;
      const along = progress();
      const rise = p.position.y-y;
      maxDeviation=Math.max(maxDeviation,Math.abs(Math.min(n,Math.max(0,along-0.5))-rise));
      trace.push([along,rise]);
      if(forward===1?along>=n+1:along<=0) break;
    }
    input.moveY=0;
    for(let i=0;i<hz/2;i++) p.update(input,1/hz);
    return {ticks:trace.length,airborne,reverse,maxStep,maxDeviation,
      endY:p.position.y,along:progress(),grounded:p.grounded,trace};
  };
  p.teleport(x0,y,z0);
  for(let i=0;i<hz/2;i++) p.update(input,1/hz);
  const up=move(1),down=move(-1);
  const trials=[];
  const runTrial=(lateral,drift,sprint,slowWalk=false)=>{
    p.teleport(x0-lateral*dz,y,z0+lateral*dx);
    input.moveX=0;input.moveY=0;input.sprint=sprint;input.slowWalk=slowWalk;
    for(let i=0;i<hz/2;i++) p.update(input,1/hz);
    const legs=[];
    for(const sign of [1,-1]){
      const ax=sign*(dx-dz*drift),az=sign*(dz+dx*drift);
      p.yaw=Math.atan2(-ax,-az);
      input.moveY=1;
      let airborne=0,err=0,stall=0,ticks=0,speed=0,sideError=0;
      for(;ticks<hz*(n+4);ticks++){
        const old=progress();
        p.update(input,1/hz);
        speed=Math.max(speed,p.groundSpeed);
        const along=progress();
        const actualSide=(p.position.z-z0)*dx-(p.position.x-x0)*dz;
        sideError=Math.max(sideError,Math.abs(actualSide-lateral-drift*along));
        err=Math.max(err,Math.abs(Math.min(n,Math.max(0,along-0.5))-(p.position.y-y)));
        if(!p.grounded) airborne++;
        if((along-old)*sign<1e-6)stall++;
        if(stall>15 || (sign===1?along>=n+1:along<=0.00001))break;
      }
      legs.push({sign,airborne,err,sideError,stall,ticks:ticks+1,speed,along:progress(),height:p.position.y});
    }
    trials.push({lateral,drift,sprint,slowWalk,legs});
  };
  runTrial(0,0,true);
  runTrial(0,0,false,true);
  for(const side of [-1,1]){
    if(!markers.every((_,i)=>store.slopeAt(x+i*dx-dz*side,y+i,z+i*dz+dx*side)===dir))continue;
    for(const [dash,slow] of [[false,false],[true,false],[false,true]]){
      runTrial(0.49*side,0,dash,slow);
      runTrial(0,side/(n+1),dash,slow);
    }
  }
  // Probe the actual, decoded and transformed treads. Both GLTFLoader's
  // legacy mirror and the instanced mesh transform affect the final axis.
  const treads=[];
  const centre=p.position.clone(),v=p.position.clone();
  manager.scene.updateMatrixWorld(true);
  manager.scene.traverseVisible(mesh=>{
    if(!mesh.isMesh || !mesh.name.startsWith('bgp_'+id)) return;
    const pos=mesh.geometry.getAttribute('position');
    for(let i=0;i<(mesh.isInstancedMesh?mesh.count:1);i++){
      const matrix=mesh.matrixWorld.clone();
      if(mesh.isInstancedMesh){
        const local=matrix.clone();
        mesh.getMatrixAt(i,local);
        matrix.multiply(local);
      }
      centre.setFromMatrixPosition(matrix);
      if(centre.distanceToSquared(v.set(x+0.5,y,z+0.5))>1e-5)continue;
      const peaks=[0,0,0,0],indices=mesh.geometry.index;
      for(let j=0;j<(indices?.count??pos.count);j+=3){
        let min=Infinity,max=-Infinity,a=0;
        for(let h=0;h<3;h++){
          v.fromBufferAttribute(pos,indices?indices.getX(j+h):j+h).applyMatrix4(matrix).sub(centre);
          min=Math.min(min,v.y);max=Math.max(max,v.y);
          a+=v.x*dx+v.z*dz+0.5;
        }
        if(max-min>0.001)continue; // ignore vertical risers
        const k=Math.floor(a/3*4);
        if(k>=0&&k<4)peaks[k]=Math.max(peaks[k],max);
      }
      treads.push({batched:!!mesh.isInstancedMesh,peaks});
    }
  });
  // Fixed camera image of the real flight. Physics assertions below read
  // player foot positions and do not use geometry or camera pose as a proxy.
  camera.position.set(x0-dx*1.3-dz*0.3,y+1.9,z0-dz*1.3+dx*0.3);
  camera.lookAt(x0+dx*(n/2+0.5),y+n/2,z0+dz*(n/2+0.5));
  const canvas=renderer.domElement, readback=document.createElement('canvas');
  readback.width=canvas.width;
  readback.height=canvas.height;
  for(let i=0;i<3;i++) {
    await new Promise(requestAnimationFrame);
    renderer.render(manager.scene,camera);
  }
  readback.getContext('2d').drawImage(canvas,0,0);
  return {x,y,z,dir,n,id,hz,markers,mode:p.mode,up,down,trials,treads,png:readback.toDataURL(),
    backend:renderer.backend.isWebGPUBackend?'WebGPU':'WebGL2',
    entry:[...document.querySelectorAll('script[type=module][src]')].at(-1)?.src};
}

function crossHalfStep() {
  const {dqbPlayer:p,dqbWorld:world,dqbPlay:game,dqbStore:store} = window;
  const part=world.markers.find(m=>m.kind==='bgpart' && m.x===20 && m.y===2 && m.z===17);
  const hz=game.options.config.simulationHz;
  const input={consumeModeToggle:()=>false,consumeJump:()=>false,moveX:0,moveY:0,sprint:false};
  p.teleport(20.5,2,15.5);
  p.yaw=Math.PI;
  for(let tick=0;tick<30;tick++) p.update(input,1/hz);
  input.moveY=1;
  let onTop=false,peak=0;
  for(let tick=0;tick<5*hz && p.position.z<19.5;tick++) {
    p.update(input,1/hz);
    peak=Math.max(peak,p.position.y);
    if(Math.abs(p.position.z-17.5)<0.2 && p.grounded && Math.abs(p.position.y-2.5)<0.001) onTop=true;
  }
  return {id:part?.id,block:store.getBlock(20,2,17),onTop,peak,endY:p.position.y,endZ:p.position.z};
}

try {
  for(const [level,tracks] of Object.entries(routes)) {
    const url = new URL('?qa=1&lang=zh&video=off&level='+level,base);
    if(level==='stage01_01_tutorial01') url.searchParams.set('chapter','1');
    if(process.env.DQB_WEBGL) url.searchParams.set('webgl','1');
    const page=await browser.newPage({viewport:{width:1280,height:720}});
    page.on('pageerror',err=>report.errors.push(level+' '+err.message));
    page.on('response',r=>{if(r.status()>=400 && !r.url().endsWith('/favicon.ico')) report.errors.push(r.url());});
    try {
      await page.goto(url.href);
      await page.waitForFunction(()=>window.dqbLoop && window.dqbManager.meshedChunks &&
        !window.dqbManager.activeJobs && !window.dqbManager.queuedJobs && !window.dqbManager.pendingLoadChunks,
        null,{timeout:45000});
      if(level==='stage01_01_tutorial01') {
        // Use the existing Esc path so the test does not depend on the exact
        // dialogue text, language, or timing of the nested throne scene.
        for(let attempt=0;attempt<8;attempt++) {
          if(!await page.evaluate(()=>window.dqbPlay.menuOpen)) break;
          await page.evaluate(()=>window.dqbPlay.qaSkipScene());
          await page.waitForTimeout(200);
        }
      }
      await page.waitForFunction(()=>!window.dqbPlay.menuOpen,null,{timeout:10000});
      // A distant landing may be outside the original warm-up window.
      // Wait for normal streaming before the synchronous physics probe.
      await page.evaluate(([x,y,z])=>window.dqbPlayer.teleport(x+0.5,y+1,z+0.5),tracks[0]);
      await page.waitForFunction(paths=>paths.every(([x,y,z,dir,n])=>{
        const [dx,dz]=[[0,-1],[-1,0],[0,1],[1,0]][dir];
        for(let i=0;i<n;i++) if(window.dqbStore.getBlock(x+dx*i,y+i,z+dz*i)!==255) return false;
        return true;
      }),tracks,{timeout:15000});
      await page.waitForTimeout(300);
      for(const track of tracks) {
        const {png,...result}=await page.evaluate(exercise,track);
        report.rows.push({level,...result});
        writeFileSync(join(out,level+'-'+result.dir+'.png'),Buffer.from(png.split(',')[1],'base64'));
        console.log(level,result.dir,result.backend,result.up.endY,result.down.endY,
          'step',result.up.maxStep,result.down.maxStep,'reversals',result.up.reverse,result.down.reverse);
      }
      if(level==='stage01_01_tutorial01') {
        report.halfStep=await page.evaluate(crossHalfStep);
        console.log('cave half step',report.halfStep);
      }
    } finally {await page.close();}
  }
} finally {
  writeFileSync(join(out,'stairs.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
assert.deepEqual(report.errors,[]);
assert.equal(report.halfStep.id,122);
assert.equal(report.halfStep.block,255);
assert.ok(report.halfStep.onTop && report.halfStep.peak===2.5);
assert.ok(report.halfStep.endY===2 && report.halfStep.endZ>=19.5);
for(const r of report.rows) {
  const name = r.level+' '+r.dir;
  assert.equal(r.mode,'walk',name);
  for (const marker of r.markers) assert.deepEqual(marker,[r.id,r.dir,255,r.dir],name);
  for (const [leg,targetY] of [[r.up,r.y+r.n],[r.down,r.y]]) {
    assert.ok(Math.abs(leg.endY-targetY)<0.001,name+' landing height');
    assert.ok(leg.grounded,name+' landing contact');
    assert.equal(leg.airborne,0,name+' lost contact with the slope');
    assert.ok(leg.maxDeviation<0.001,name+' left the authored ramp plane');
    assert.equal(leg.reverse,0,name+' height changed in the opposite direction');
    assert.ok(leg.maxStep < 0.5,name+' jumped half a block in one tick');
  }
  assert.ok(r.up.along>=r.n+1 && r.down.along<=0,name+' horizontal distance');
  assert.equal(r.treads.length,1,name+' missing or duplicate model');
  assert.equal(r.trials.length,r.id===207 ? 2 : 14,name+' lateral lanes');
  for(const [k,h] of [0.25,0.5,0.73,1].entries()) {
    assert.ok(Math.abs(r.treads[0].peaks[k]-h)<0.001,name+' reversed or shifted step '+k);
  }
  for(const t of r.trials)for(const leg of t.legs){
    const tag=name+' '+JSON.stringify(t);
    assert.ok(leg.sign===1?leg.along>=r.n+1:leg.along<=0.00001,tag);
    assert.equal(leg.airborne,0,tag);
    assert.equal(leg.stall,0,tag);
    assert.ok(leg.err<0.001,tag);
    assert.ok(leg.sideError<0.001,tag);
  }
}
