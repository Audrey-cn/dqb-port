import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {parseConfig} from '../src/core/config';
import {parseWorldFile} from '../src/assets/world-format';
import {Player} from '../src/player/player';
import {parseBlockTable} from '../src/world/blocks';
import {ChunkStore} from '../src/world/chunk-store';
import {createRealLevelSource} from '../src/world/real-level';

const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
const table=(name:string)=>read('public/assets/real/tables/'+name+'.json');
const cfg=parseConfig(table('config')),blocks=parseBlockTable(table('blocks'));
const hz=cfg.simulationHz;
const wall=[[0,-1],[-1,0],[0,1],[1,0]];

function control(store:ChunkStore){
  const player=new Player(cfg,store,blocks,true);
  const tick=(moveY=0,moveX=0,jump=false,sprint=false,toggle=false)=>player.update({
    consumeModeToggle:()=>toggle,consumeJump:()=>jump,moveX,moveY,sprint,vertical:0,
  } as Parameters<Player['update']>[0],1/hz);
  const walk=(input:number,n:number)=>{for(let i=0;i<n;i++)tick(input);};
  return {store,player,tick,walk,p:player.position};
}
function course(dir=0,id=60){
  const store=new ChunkStore(16);
  store.ensureChunk(0,0,0).blocks.fill(2,0,256);
  const [dx,dz]=wall[dir];
  for(let y=1;y<=4;y++){
    store.setBlock(6+dx,y,6+dz,2);
    store.setBlock(6,y,6,255);
    store.parts.register(id,6,y,6,dir);
  }
  const c=control(store);
  c.player.yaw=dir*Math.PI/2;
  c.player.teleport(6.5,1,6.5);
  c.tick();
  return {...c,dx,dz};
}

it('uses exactly the three type 30 wall attachments and speed from GameConfig 319',()=>{
  const gop=(name:string):Record<string,number>[]=>read('../pipeline/out/data/gop/'+name+'Asset.json').assetList;
  const gimmicks=gop('BlockGimmick').filter(r=>r._Type===30).map(r=>r._key);
  const params=gop('BlockParam').filter(r=>gimmicks.includes(r._Gimmick));
  expect(params.every(p=>p._PutDependency===3)).toBe(true);
  const keys=gop('BGParts').filter(b=>params.some(p=>b._Param===p._key)).map(b=>b._key);
  expect(keys).toEqual([7,60,168]);
  const speed=gop('GameConfig').find(r=>r._key===319)!._Value*.1;
  for(const id of keys)for(const dir of [0,1,2,3]){
    const {player,p,tick,walk,store}=course(dir,id);
    expect(store.isSolidAt(6,1,6,blocks)).toBe(false);
    tick(1);
    expect(player.ladderDirection).toBe(dir);
    expect(p.y).toBeCloseTo(1.3);
    const y=p.y;
    for(let i=0;i<hz/2;i++)tick(.25,0,false,true);
    expect(p.y-y).toBeCloseTo(speed/2);
    walk(.249,hz);
    expect(p.y-y).toBeCloseTo(speed/2);
    expect(player.velocity.y).toBe(0);
    tick(0,1);
    expect(player.ladderActive).toBe(true);
    expect(p.x).toBe(6.5);
    expect(p.z).toBe(6.5);
    walk(-1,hz/2);
    expect(p.y).toBeCloseTo(y);
  }
});

function roundTrip(c:ReturnType<typeof control>,x:number,y:number,z:number,dir:number,height:number,floor=true){
  const {p,player,tick,walk}=c;
  const [dx,dz]=wall[dir];
  player.teleport(x+.5,y,z+.5);
  player.yaw=dir*Math.PI/2;
  if(floor)tick();
  tick(1);
  expect(player.ladderDirection).toBe(dir);
  for(let i=0;i<hz*height && player.ladderActive;i++)tick(1);
  expect(player.ladderActive).toBe(false);
  expect([p.x,p.y,p.z]).toEqual([x+.5+dx,y+height,z+.5+dz]);
  expect(player.grounded).toBe(true);
  walk(0,hz/2);
  for(let i=0;i<hz/2 && !player.ladderActive;i++)tick(-1);
  expect(player.ladderDirection).toBe(dir);
  for(let i=0;i<hz*height && player.ladderActive;i++)tick(-1);
  expect([p.x,p.y,p.z]).toEqual([x+.5,y,z+.5]);
  expect(player.grounded).toBe(floor);
  expect(player.ladderActive).toBe(false);
  if(!floor){
    tick();
    expect(p.y).toBeLessThan(y);
  }
}

it('stands on the supporting ledge and descends without hopping in all rotations',()=>{
  for(const id of [60,7,168])for(let dir=0;dir<4;dir++)roundTrip(course(dir,id),6,1,6,dir,4);
});

it('brakes at the lip on an immediate reversal until the reuse delay has elapsed',()=>{
  for(const backwards of [true,false]){
    const {player,p,tick}=course();
    tick(1);
    for(let i=0;i<hz*3 && player.ladderActive;i++)tick(1);
    if(!backwards)player.yaw=Math.PI;
    const axis=backwards?-1:1;
    for(let i=0;i<hz/2-1;i++)tick(axis,0,false,true);
    expect(player.ladderActive).toBe(false);
    expect(p.y).toBe(5);
    expect(p.z).toBeLessThan(6);
    tick(axis);
    expect(player.ladderActive).toBe(true);
    const before=p.y;
    tick(axis);
    expect(p.y).toBeLessThan(before);
  }
});

it('keeps the trigger passable across the wall, when facing away and while flying',()=>{
  for(const dir of [0,1,2,3]){
    const {player,tick,p,walk}=course(dir);
    tick(0,1);
    expect(player.ladderActive).toBe(false);
    tick(-1);
    expect(player.ladderActive).toBe(false);
    expect(p.y).toBe(1);
    player.teleport(6.5,1,6.5);
    tick(1);
    expect(player.ladderActive).toBe(true);
    tick(0,0,false,false,true);
    expect(player.mode).toBe('fly');
    expect(player.ladderActive).toBe(false);
    walk(1,5);
    expect(p.y).toBeCloseTo(1.3);
  }
});

it('cancels on jump with reuse delay, removal, streaming and teleport',()=>{
  for(const action of ['jump','remove','unload','teleport']){
    const {player,p,store,tick,walk}=course();
    walk(1,12);
    expect(player.ladderActive).toBe(true);
    if(action==='remove')store.setBlock(6,1,6,0);
    if(action==='unload')store.deleteChunk(0,0,0);
    if(action==='teleport')player.teleport(4.5,1,4.5);
    const y=p.y;
    tick(0,0,action==='jump');
    expect(player.ladderActive).toBe(false);
    if(action!=='teleport')expect(p.y).toBeLessThan(y);
    if(action==='jump'){
      walk(1,hz/2-1);
      expect(player.ladderActive).toBe(false);
      tick(1);
      expect(player.ladderActive).toBe(true);
    }
  }
});

it('never dismounts through a blocked top, ceiling, gap, turned rung or the world limit',()=>{
  for(const scenario of ['top','ceiling','gap','turned','bounds']){
    const {store,player,p,walk,tick}=course();
    if(scenario==='top')store.setBlock(6,5,5,2);
    if(scenario==='ceiling')store.setBlock(6,4,6,2);
    if(scenario==='gap')store.setBlock(6,3,6,0);
    if(scenario==='turned')store.parts.register(7,6,3,6,2);
    if(scenario==='bounds')player.setBounds({minX:0,minY:0,minZ:0,maxX:16,maxY:5,maxZ:16});
    walk(1,3*hz);
    expect(player.ladderDirection).toBe(0);
    expect(p.z).toBe(6.5);
    expect(p.y).toBeLessThanOrEqual(scenario==='top'?4.5:scenario==='bounds'?3.5:2.5+1e-5);
    for(let i=0;i<3*hz && player.ladderActive;i++)tick(-1);
    expect(player.grounded,scenario).toBe(true);
    expect(p.y).toBe(1);
  }
});

it('allows only a top obstacle strictly lower than half a cell',()=>{
  for(const id of [80,94]){
    const {store,p,player,tick}=course();
    store.setBlock(6,5,5,255);
    store.parts.register(id,6,5,5,0);
    tick(1);
    for(let i=0;i<3*hz&&player.ladderActive;i++)tick(1);
    expect(player.ladderActive).toBe(id===94);
    if(id===80)expect(p.y).toBeCloseTo(5.3);
  }
});

it('checks all real ladder stacks and round trips every unobstructed upper landing',()=>{
  const manifest=read('public/assets/real/manifest.json') as {kind:string;id:string;path:string}[];
  const totals={markers:0,stacks:0,unsupportedTop:0,blockedTop:0,grounded:0,hanging:0};
  for(const entry of manifest.filter(r=>r.kind==='world')){
    const data=readFileSync('public/assets/'+entry.path);
    const world=parseWorldFile(Uint8Array.from(data).buffer);
    if(world.format!=='real')throw Error(entry.id);
    const d=world.diorama;
    const records=d.bgParts.filter(m=>[7,60,168].includes(m.id));
    if(!records.length)continue;
    totals.markers+=records.length;
    const source=createRealLevelSource(d,entry.id.slice(6),16,null,blocks);
    const store=new ChunkStore(16);
    for(let x=0;x<d.sizeX;x+=16)for(let z=0;z<d.sizeZ;z+=16)for(let y=0;y<source.bounds!.maxY;y+=16){
      const chunk=[x>>4,y>>4,z>>4] as const;
      store.ensureChunk(...chunk).blocks.set(source.provider(...chunk)!);
    }
    for(const m of d.bgParts)store.parts.register(m.id,m.x,m.y,m.z,m.dir);
    const c=control(store);
    c.player.setBounds(source.bounds!);
    const h=(x:number,y:number,z:number)=>store.collisionHeightAt(x,y,z,blocks);
    for(const {x,y,z,dir} of records){
      expect(store.getBlock(x,y,z)).toBe(255);
      if(store.parts.ladderAt(x,y-1,z)?.dir===dir)continue;
      totals.stacks++;
      let n=1;
      while(store.parts.ladderAt(x,y+n,z)?.dir===dir)n++;
      const [dx,dz]=wall[dir],tx=x+dx,tz=z+dz,top=y+n;
      if(h(tx,top-1,tz)<1){totals.unsupportedTop++;continue;}
      if(h(tx,top,tz)>=.5 || h(tx,top+1,tz) || h(x,top,z) || h(x,top+1,z)){
        totals.blockedTop++;
        continue;
      }
      // Hanging vines are probed from their first grip in mid-air. This
      // does not assert that the lower end is reachable from a spawn.
      const floor=y===0||h(x,y-1,z)>=1;
      if(floor)totals.grounded++;else totals.hanging++;
      try { roundTrip(c,x,y,z,dir,n,floor); }
      catch(e){throw Error([entry.id,x,y,z,dir,n].join(',')+' '+String(e),{cause:e});}
    }
  }
  expect(totals).toEqual({markers:2120,stacks:553,unsupportedTop:37,blockedTop:145,grounded:82,hanging:289});
},15000);
