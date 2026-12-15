// Isolated Edge context. Run with DQB_BASE=http://127.0.0.1:5201/ node qa/swamp-parts.mjs.
// Use unmodified Chapter 2 terrain and the regular Player.update fixed step.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-swamp-parts';
const level='stage02_01_startpoint';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true,args:['--use-angle=metal','--no-first-run'],
});
const errors=[];
try{
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const url=new URL('?qa=1&video=off&lang=zh&level='+level,base);
  if(process.env.DQB_WEBGL)url.searchParams.set('webgl','1');
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400 && !r.url().endsWith('/favicon.ico'))errors.push(r.url());});
  await page.goto(url.href);
  await page.waitForFunction(()=>window.dqbLoop && window.dqbManager.meshedChunks &&
    !window.dqbManager.activeJobs && !window.dqbManager.pendingLoadChunks,
    null,{timeout:45000});
  for(let i=0;i<6 && await page.evaluate(()=>window.dqbPlay.menuOpen);i++){
    await page.evaluate(()=>window.dqbPlay.qaSkipScene());
    await page.waitForTimeout(150);
  }
  await page.waitForFunction(()=>!window.dqbPlay.menuOpen && window.dqbChase.clip);
  const {png,...row}=await page.evaluate(async()=>{
    const {dqbLoop:loop,dqbStore:s,dqbPlayer:p,dqbPlay:game,dqbChase:chase,
      dqbRenderer:r,dqbCamera:c,dqbManager:m}=window;
    loop.stop();
    const {config:cfg,blockTable:blocks}=game.options;
    const hz=cfg.simulationHz, pos=p.position;
    const tick=(moveX=0,moveY=0,jump=false,sprint=false)=>p.update({
      consumeModeToggle:()=>false,consumeJump:()=>jump,moveX,moveY,sprint,
    },1/hz);
    const start=(x,y,z)=>{p.teleport(x,y,z);p.yaw=0;p.pitch=0;tick();};
    const part=s.parts.anchorAt(3,0,6),raw=s.getBlock(3,0,6);
    const gap=s.collisionIntervalsAt(2,1,4,blocks);
    const trials=[];
    for(const sprint of [false,true]){
      start(.5,0,4.5);
      let walkY=0,air=0;
      for(let i=0;i<hz && pos.x<4.4;i++){
        tick(1,0,false,sprint);
        walkY=Math.max(walkY,Math.abs(pos.y));
        if(!p.grounded)air++;
      }
      const cross=pos.x;
      start(2.5,0,4.5);
      let apex=0;
      for(let i=0;i<hz;i++){
        tick(0,0,i===0,sprint);
        apex=Math.max(apex,pos.y);
      }
      for(let i=0;i<hz;i++)tick(0,-1,false,sprint);
      const stop=pos.toArray();
      start(2.5,5,4.5);
      for(let i=0;i<hz;i++)tick();
      trials.push({sprint,cross,walkY,air,apex,stop,land:pos.y,grounded:p.grounded});
    }
    start(2.5,0,4.5);
    p.yaw=-Math.PI/2;
    const eye=pos.clone(),solid=(x,y,z)=>s.collisionFacesAt(x,y,z,blocks);
    for(let i=0;i<hz;i++){
      p.cameraPosition(eye,1);
      chase.update(eye,p,cfg.eyeHeight,solid,1/hz);
    }
    c.position.copy(eye);
    c.rotation.set(p.pitch,p.yaw,0);
    const canvas=r.domElement,shot=document.createElement('canvas');
    shot.width=canvas.width;shot.height=canvas.height;
    for(let i=0;i<3;i++){await new Promise(requestAnimationFrame); r.render(m.scene,c);}
    shot.getContext('2d').drawImage(canvas,0,0);
    // Independent geometry probe. The source uses two boxes for this
    // curved log. Compare the actual lowest triangle above each centre
    // with the physical underside, without changing the collision test.
    const sample=[3.5,4,4.5,5,5.25].map(z=>({x:2.5,z,lowest:Infinity}));
    const a=pos.clone(),b=pos.clone(),v=pos.clone();
    m.scene.traverseVisible(mesh=>{
      if(!mesh.isMesh||!mesh.name.startsWith('bgp_23'))return;
      const index=mesh.geometry.index;
      for(let i=0;i<(mesh.isInstancedMesh?mesh.count:1);i++){
        const matrix=mesh.matrixWorld.clone();
        if(mesh.isInstancedMesh){
          const local=matrix.clone();
          mesh.getMatrixAt(i,local);
          matrix.multiply(local);
        }
        const vertex=(to,j)=>mesh.getVertexPosition(index?index.getX(j):j,to).applyMatrix4(matrix);
        for(let j=0;j<(index?.count??mesh.geometry.getAttribute('position').count);j+=3){
          vertex(a,j);vertex(b,j+1).sub(a);vertex(v,j+2).sub(a);
          const d=b.x*v.z-b.z*v.x;
          if(Math.abs(d)<1e-10)continue;
          for(const q of sample){
            const u=((q.x-a.x)*v.z-(q.z-a.z)*v.x)/d;
            const w=((q.z-a.z)*b.x-(q.x-a.x)*b.z)/d;
            if(u>=0 && w>=0 && u+w<=1)q.lowest=Math.min(q.lowest,a.y+b.y*u+v.y*w);
          }
        }
      }
    });
    let heroTop=-Infinity;
    chase.actor.traverseVisible(mesh=>{
      if(!mesh.isMesh)return;
      for(let i=0;i<mesh.geometry.getAttribute('position').count;i++){
        mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld);
        heroTop=Math.max(heroTop,v.y);
      }
    });
    return {raw,id:part?.id,dir:part?.dir,boxes:part?.boxes,hz,gap,mode:p.mode,trials,
      eye:eye.toArray(),sample,heroTop,png:shot.toDataURL(),radius:cfg.playerWidth/2,height:cfg.playerHeight,
      backend:r.backend.isWebGPUBackend?'WebGPU':'WebGL2'};
  });
  const result={base,level,browser:browser.version(),...row,errors};
  const path=join(out,'swamp-'+row.backend);
  writeFileSync(path+'.png',Buffer.from(png.split(',')[1],'base64'));
  writeFileSync(path+'.json',JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result));
  assert.deepEqual(errors,[]);
  assert.deepEqual([row.mode,row.raw,row.id,row.dir],['walk',16,23,1]);
  assert.ok(Math.abs(row.gap[0].minY-1.7)<1e-5);
  for(const t of row.trials){
    assert.ok(t.cross>=4.4 && !t.air && !t.walkY);
    assert.ok(Math.abs(t.apex+row.height-1.7)<1e-5);
    assert.ok(Math.abs(t.stop[2]+row.radius-5.5)<1e-5 && !t.stop[1]);
    assert.ok(Math.abs(t.land-2.7)<1e-5 && t.grounded);
  }
}finally{await browser.close();}
