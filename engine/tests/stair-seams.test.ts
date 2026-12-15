import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseConfig } from '../src/core/config';
import { parseWorldFile } from '../src/assets/world-format';
import { Player } from '../src/player/player';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';
import { partShape } from '../src/world/part-shapes';
import { createRealLevelSource } from '../src/world/real-level';

const dir = join(process.cwd(),'public/assets');
const read = (s:string) => JSON.parse(readFileSync(join(dir,s),'utf8'));
const cfg = parseConfig(read('real/tables/config.json'));
const blocks = parseBlockTable(read('real/tables/blocks.json'));
const worlds = (read('real/manifest.json') as {kind:string;id:string;path:string}[]).filter(m=>m.kind==='world');
const directions = [[0,-1],[-1,0],[0,1],[1,0]];
const key = (x:number,y:number,z:number)=>[x,y,z].join(',');
const input = {consumeModeToggle:()=>false,consumeJump:()=>false,moveX:0,moveY:0,sprint:false};

// Authored rock and castle ceilings. Keep the directed route as well as the
// headroom check so a new collision elsewhere cannot silently replace one.
const expectedStops = [
  'stage04_01_iwayama2 21,9,23>20,10,23',
  ...[24,25,26].map(z=>`stage04_01_iwayama3 30,6,${z}>31,7,${z}`),
  ...[24,25,26,27].flatMap(z=>[
    `stage04_01_iwayama3 31,7,${z}>32,8,${z}`,
    `stage04_01_iwayama3 32,8,${z}>31,7,${z}`,
  ]),
  ...[32,33,34,35].map(z=>`stage04_01_iwayama3 5,15,${z}>4,16,${z}`),
  ...[31,32,33].map(x=>`stage04_04_castle1 ${x},5,4>${x},6,5`),
].sort();

it('walks both ways across every same-direction stair, roof and rail seam in DQBW',()=>{
  const failures: {level:string;id:number;dir:number;from:number[];to:number[];up:boolean;why:string;
    end:number[];obstacles:string[];walls:string[]}[]=[];
  const flights:Record<number,number>={};
  const parallel={seams:0,withOverhead:0,tests:0,passed:0,stopped:0};
  const unexpected:unknown[]=[];
  let worldsWithSeams=0, runs=0, overhead=0, lateral=0, both=0, passed=0;
  const round=(x:number)=>Number(x.toFixed(5));
  for (const world of worlds) {
    const level=world.id.slice(6);
    const file=parseWorldFile(Uint8Array.from(readFileSync(join(dir,world.path))).buffer);
    if (file.format!=='real') throw new Error(world.id);
    const d=file.diorama;
    const slope=d.bgParts.filter(p=>partShape(p.id)?.key===20);
    const map=new Map(slope.map(p=>[key(p.x,p.y,p.z),p]));
    const pairs=slope.flatMap(p=>{
      const [dx,dz]=directions[p.dir];
      const q=map.get(key(p.x+dx,p.y+1,p.z+dz));
      return q?.dir===p.dir && q.id===p.id ? [{p,q,dx,dz}]:[];
    });
    if(!pairs.length)continue;
    worldsWithSeams++;
    const n=cfg.chunkSize;
    const source=createRealLevelSource(d,level,n,null,blocks);
    const store=new ChunkStore(n);
    for(let cy=0;cy<source.verticalChunks;cy++)for(let cz=0;cz*n<d.sizeZ;cz++)for(let cx=0;cx*n<d.sizeX;cx++) {
      store.ensureChunk(cx,cy,cz).blocks.set(source.provider(cx,cy,cz)!);
    }
    for(const m of d.bgParts) store.parts.register(m.id,m.x,m.y,m.z,m.dir);
    const player=new Player(cfg,store,blocks);
    const tick=()=>player.update(input as Parameters<Player['update']>[0],1/cfg.simulationHz);
    player.setBounds(source.bounds??null);
    for(const {p,q,dx,dz} of pairs){
      flights[p.id]=(flights[p.id]??0)+1;
      const obstacles:string[]=[],walls:string[]=[];
      for(const t of [p,q]){
        const inspect=(x:number,y:number,z:number,list:string[])=>{
          if(!store.isSolidAt(x,y,z,blocks))return;
          list.push(key(x,y,z)+'='+store.getBlock(x,y,z));
        };
        for(const h of [1,2]) {
          inspect(t.x,t.y+h,t.z,obstacles);
          for(const sign of [-1,1])inspect(t.x+dz*sign,t.y+h,t.z+dx*sign,walls);
        }
      }
      for(const up of [true,false]){
        input.sprint=false;
        const from=up?p:q, to=up?q:p, sign=up?1:-1;
        runs++;
        if(obstacles.length)overhead++;
        if(walls.length)lateral++;
        if(obstacles.length&&walls.length)both++;
        player.teleport(from.x+0.5,from.y+0.5,from.z+0.5);
        player.yaw=Math.atan2(-dx*sign,-dz*sign);
        input.moveY=0;
        tick();
        tick();
        input.moveY=1;
        let travel=0,why='';
        const pos=player.position;
        for(let i=0;i<cfg.simulationHz*2 && travel<1-1e-6;i++){
          const prev=pos.y;
          tick();
          travel=((pos.x-from.x-0.5)*dx+(pos.z-from.z-0.5)*dz)*sign;
          if(!why && !player.grounded) why='lost contact';
          if(!why && (pos.y-prev)*sign < -1e-5) why='reversed';
          if(!why && Math.abs(pos.y-(from.y+0.5+travel*sign))>1e-4) why='off slope';
        }
        if(travel<1-1e-6)why='blocked';
        if(!why) {passed++; continue;}
        failures.push({level,id:p.id,dir:p.dir,from:[from.x,from.y,from.z],to:[to.x,to.y,to.z],up,why,
          end:[pos.x,pos.y,pos.z].map(round),obstacles,walls});
      }
      // Inspect each shared edge once, then cross near it from either lane,
      // or diagonally from one centre to the other through the same corner.
      const sx=dz,sz=dx;
      if(![p,q].every(t=>store.slopeAt(t.x+sx,t.y,t.z+sz)===p.dir))continue;
      parallel.seams++;
      const headroom=[p,q].some(t=>[1,2].some(h=>store.isSolidAt(t.x+sx,t.y+h,t.z+sz,blocks))) ||
        obstacles.length>0;
      if(headroom)parallel.withOverhead++;
      for(const sign of [1,-1])for(const sprint of [false,true])for(const lane of [0,1]){
        for(const diagonal of [false,true]){
          parallel.tests++;
          const from=sign>0?p:q;
          const offset=diagonal ? lane : 0.49+lane*0.02;
          const drift=diagonal ? 1-2*lane : 0;
          const startX=from.x+0.5+sx*offset,startZ=from.z+0.5+sz*offset;
          player.teleport(startX,from.y+0.5,startZ);
          player.yaw=Math.atan2(-dx*sign-sx*drift,-dz*sign-sz*drift);
          input.moveY=0;input.sprint=sprint;tick();tick();
          input.moveY=1;
          let travel=0,interrupted=false;
          const pos=player.position;
          for(let i=0;i<2*cfg.simulationHz && travel<1-1e-6;i++){
            const old=travel;
            tick();
            travel=((pos.x-startX)*dx+(pos.z-startZ)*dz)*sign;
            const side=(pos.x-startX)*sx+(pos.z-startZ)*sz;
            if(!player.grounded || travel<=old+1e-6 || Math.abs(side-travel*drift)>1e-4 ||
              Math.abs(pos.y-from.y-0.5-travel*sign)>1e-4){
              interrupted=true;
              break;
            }
          }
          if(!interrupted && travel>=1-1e-6)parallel.passed++;
          else if(headroom)parallel.stopped++;
          else unexpected.push({level,id:p.id,dir:p.dir,from:[p.x,p.y,p.z],sign,sprint,lane,diagonal,
            end:[pos.x,pos.y,pos.z].map(round)});
        }
      }
    }
  }
  const report={worldsWithSeams,runs,passed,overhead,lateral,both,flights,failures,parallel,unexpected};
  if(process.env.DQB_STAIRS_REPORT)writeFileSync(process.env.DQB_STAIRS_REPORT,JSON.stringify(report,null,2)+'\n');
  console.log({...report,failures:failures.length,unexpected:unexpected.length});
  expect(unexpected.slice(0,5)).toEqual([]);
  expect(parallel.seams).toBe(1085);
  expect(parallel.withOverhead).toBe(11);
  expect(parallel.tests).toBe(1085*16);
  expect(parallel.passed).toBeGreaterThanOrEqual((parallel.seams-parallel.withOverhead)*16);
  expect(runs).toBe(2918);
  expect(flights).toEqual({61:544,176:842,185:3,207:70});
  expect(failures.filter(f=>f.id!==61 || f.why!=='blocked' || !f.obstacles.length)).toEqual([]);
  expect(failures.map(f=>`${f.level} ${f.from}>${f.to}`).sort()).toEqual(expectedStops);
},30000);
