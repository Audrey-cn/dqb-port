// Post-tomb route for the seed-12345 field. Do not invoke travel, set the
// avatar position or advance a scene directly. Check the intervening walk.
import {strict as assert} from 'node:assert';
import {join} from 'node:path';

export async function walkToTown(page,log,out){
  const route=log.town={frames:[],stops:[],meetings:[]};
  const key=k=>page.keyboard.press(k);
  const wait=(fn,arg,timeout=11000)=>page.waitForFunction(fn,arg,{timeout});
  const sleep=t=>page.waitForTimeout(t);
  const snap=name=>page.screenshot({path:join(out,'town-'+name+'.png')});
  const state=async label=>{
    const row=await page.evaluate(label=>{
      const g=dqbPlay,p=dqbPlayer;
      return {label,level:g.options.levelName,pos:p.position.toArray(),mode:p.mode,hp:g.playerHp,
        flag:g.inventory.count(1403),pillar:g.fx?.pillarActive,prompt:g.promptText,phase:g.townCeremony?.phase,
        scene:g.townCeremony?.currentLine?.id,line:g.dialogue?.index,speaker:g.dialogue?.npc?.townNpcKey,
        pippas:g.cast.npcs.filter(n=>n.townNpcKey===10005).length,quest:g.qaChapterQuests().find(q=>q.id===1)?.phase,
        music:dqbAudio?.status.bgmCue,role:dqbAudio?.status.bgmBindingRole,
        dialogue:document.querySelector('.dialogue-text')?.textContent,site:g.options.chapterMap?.at(p.position.x,p.position.z)?.id};
    },label);
    route.stops.push(row);console.log(JSON.stringify(row));return row;
  };
  const startUrl=page.url();
  const outside=await state('leave-tomb');
  assert.equal(outside.flag,1);
  assert.equal(outside.site,7);
  const metadata=await page.evaluate(()=>{
    const map=dqbPlay.options.chapterMap,town=map.site('stage01_01_town');
    return {seed:map.seed,spawn:town.spawn,origin:town.origin,flag:town.markers.find(m=>m.kind==='bgpart'&&m.id===189)};
  });
  route.map=metadata;
  assert.equal(metadata.seed,12345);
  const times=[];
  const maxima={chunks:0,models:0,heapMiB:0};
  const walk=async(x,z)=>{
    const result=await page.evaluate(async([x,z])=>{
      const frames=[],p=dqbPlayer,g=dqbPlay;
      const perf={chunks:0,models:0,heapMiB:0,times:[]};
      let last=performance.now();
      const stop=performance.now()+26000;
      let best=Infinity,progress=performance.now(),prev=dqbLoop.ticks-6,held=false;
      const send=t=>window.dispatchEvent(new KeyboardEvent(t,{code:'KeyW',key:'w',cancelable:true,bubbles:true}));
      const record=()=>frames.push([dqbLoop.ticks,...p.position.toArray(),g.options.levelName]);
      try{
        while(performance.now()<stop){
          const dx=p.position.x-x,dz=p.position.z-z,d=Math.hypot(dx,dz);
          if(dqbLoop.ticks-prev>=6){record();prev=dqbLoop.ticks;}
          if(d<.10){record();return {frames,perf,status:'arrived'};}
          if(d<best-.01){best=d;progress=performance.now();}
          if(g.inFilm||g.menuOpen||p.mode!=='walk')return {frames,status:'interrupted'};
          if(performance.now()-progress>1300)return {frames,status:'blocked'};
          p.yaw=Math.atan2(dx,dz);p.pitch=-.35;
          if(!held){send('keydown');held=true;}
          await new Promise(requestAnimationFrame);
          const now=performance.now();
          perf.times.push(now-last);last=now;
          perf.chunks=Math.max(perf.chunks,dqbManager.loadedChunks);
          perf.models=Math.max(perf.models,g.bgRenderer.summary.markerInstances);
          perf.heapMiB=Math.max(perf.heapMiB,Math.ceil((performance.memory?.usedJSHeapSize??0)/1048576));
        }
        return {frames,status:'timeout'};
      }finally{send('keyup');}
    },[x,z]);
    route.frames.push(...result.frames);
    if(result.perf){
      times.push(...result.perf.times);
      for(const k of Object.keys(maxima))maxima[k]=Math.max(maxima[k],result.perf[k]);
    }
    await wait(()=>dqbPlayer.grounded);
    const point=await state('walk '+[x,z]+' '+result.status);
    assert.equal(result.status,'arrived',JSON.stringify(point));
  };
  const {x,z}=metadata.origin;
  await walk(x+53.5,z+21.5);
  assert.equal(route.stops.at(-1).level,null);
  await snap('wild');
  await walk(x+24.5,z+21.5);
  await snap('arrival');
  for(const [dx,dz] of [[24.5,20.5],[23.5,20.5],[23.5,19.5],[20.5,19.5],[20.5,17.5],[17.5,17.5],[17.5,14.5]]){
    await walk(x+dx,z+dz);
  }
  const round=v=>Math.round(v*10)/10;
  times.sort((a,b)=>a-b);
  const p=q=>round(times[Math.ceil(q*times.length)-1]);
  route.walkPerf={frames:times.length,fps:round(1000*times.length/times.reduce((a,b)=>a+b,0)),
    p50ms:p(.50),p95ms:p(.95),p99ms:p(.99),maxMs:p(1),over50ms:times.filter(ms=>ms>50).length,maxima};
  console.log('walkPerf',JSON.stringify(route.walkPerf));
  await page.evaluate(()=>{
    const p=dqbPlayer,g=dqbPlay,goal=g.pillarPosition();
    p.yaw=Math.atan2(p.position.x-goal.x,p.position.z-goal.z);
    p.pitch=-.27;
  });
  await wait(()=>dqbPlay.promptText.startsWith('E　插下'),null,2200);
  const before=await state('pedestal');await snap('pedestal');
  assert.equal(before.site,38);assert.equal(before.flag,1);assert.equal(before.pippas,0);assert.equal(before.quest,'locked');
  assert.equal(page.url(),startUrl);
  assert.ok(route.frames.some(f=>f[4]===null));
  let distance=0;
  for(let i=1;i<route.frames.length;i++){
    const [t,a,,b]=route.frames[i-1],[u,c,,d]=route.frames[i];
    const step=Math.hypot(a-c,b-d);
    assert.ok(step<=(u-t)*4.4/60+.001,'unexpected field displacement '+[t,u,step]);
    distance+=step;
  }
  route.distance=distance;
  assert.ok(distance>=75);
  await key('e');
  await wait(()=>dqbPlay.townCeremony?.phase==='pillar');
  assert.equal((await state('ceremony')).flag,0);
  await wait(()=>dqbPlay.townCeremony?.phase==='reveal');
  await sleep(900);
  await state('reveal');await snap('reveal');
  const next=async(predicate,arg)=>{
    for(let i=0;i<3;i++){
      await key('e');await sleep(210);if(await page.evaluate(predicate,arg))return;
    }
    await wait(predicate,arg,2500);
  };
  await wait(()=>dqbPlay.townCeremony?.currentLine?.id===5000);
  await next(()=>dqbPlay.townCeremony?.currentLine?.id===5001);
  await next(()=>!dqbPlay.townCeremony?.currentLine);
  await wait(()=>dqbPlay.dialogue?.npc.townNpcKey===10005);
  route.pippa=await page.evaluate(()=>{
    const n=dqbPlay.dialogue.npc,{headIds,npcColors,npcTintCount}=n.scene.userData;
    const materials=new Set();
    n.scene.traverse(node=>{if(node.material?.colorNode)materials.add(node.material.name);});
    return {id:n.actorId,body:n.bodyModelId,headIds,npcColors,npcTintCount,materials:[...materials].sort()};
  });
  assert.deepEqual(route.pippa.headIds,['head:45','head:14']);
  assert.deepEqual(route.pippa.npcColors,[87,133,129]);
  for(const required of ['mat_c004h001','mat_c004f001_eye','mat_c004f001_face','mat_c004e008']){
    assert.ok(route.pippa.materials.includes(required),required+' missing in '+JSON.stringify(route.pippa));
  }
  for(let i=0;i<3;i++){
    await sleep(380);
    const row=await state('meet '+i);
    assert.equal(row.speaker,10005);assert.equal(row.line,i);assert.equal(row.pippas,1);
    route.meetings.push(i);await snap('meet-'+i);
    await next(index=>dqbPlay.dialogue?.index!==index,i);
  }
  await wait(()=>!dqbPlay.menuOpen);
  const ready=await state('ready for quest');await snap('quest');
  assert.equal(ready.quest,'available');assert.equal(ready.flag,0);assert.equal(ready.pippas,1);
  assert.equal(ready.pillar,false);assert.equal(page.url(),startUrl);
  route.ok=true;
}
