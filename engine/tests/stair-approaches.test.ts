import { readFileSync } from 'node:fs';
import { it,expect } from 'vitest';
import { parseConfig } from '../src/core/config';
import { Player } from '../src/player/player';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';

const table=(name:string)=>JSON.parse(readFileSync('public/assets/real/tables/'+name+'.json','utf8'));
const config=parseConfig(table('config'));
const blocks=parseBlockTable(table('blocks'));
const directions=[[0,-1],[-1,0],[0,1],[1,0]];
const hz=config.simulationHz;
const run=5;
const target=(along:number)=>1+Math.max(0,Math.min(run,along));

// A flight across both X and Z chunk boundaries. Coordinates below are
// measured from the first low edge, relative to the uphill and lateral axes.
function course(dir:number,width=3,walls=false) {
  const store=new ChunkStore(config.chunkSize);
  const [dx,dz]=directions[dir];
  const side=(width-1)/2;
  for(const cx of [0,1]) for(const cz of [0,1]) {
    store.ensureChunk(cx,0,cz).blocks.fill(2,0,config.chunkSize**2);
  }
  const cell=(i:number,j:number)=>[15+i*dx-j*dz,15+i*dz+j*dx];
  const block=(i:number,j:number,y:number)=>{
    const [x,z]=cell(i,j);store.setBlock(x,y,z,2);
  };
  const part=(i:number,j:number,y:number,id:number,d=dir)=>{
    const [x,z]=cell(i,j);store.setBlock(x,y,z,255);store.parts.register(id,x,y,z,d);
  };
  for(let i=-2;i<run+3;i++) for(let j=-side;j<=side;j++) {
    const [x,z]=cell(i,j);
    for(let y=1;y<=Math.min(run,i);y++)block(i,j,y);
    if(i>=0 && i<run){
      store.setBlock(x,i+1,z,255);
      store.parts.register(j===0?61:207,x,i+1,z,dir);
    }
  }
  if(walls) for(let i=-2;i<run+3;i++) for(let y=1;y<run+5;y++) {
    block(i,-side-1,y);block(i,side+1,y);
  }
  const player=new Player(config,store,blocks);
  const p=player.position;
  const along=()=>0.5+(p.x-15.5)*dx+(p.z-15.5)*dz;
  const across=()=>-(p.x-15.5)*dz+(p.z-15.5)*dx;
  const tick=(a=0,b=0,sprint=false,jump=false)=>player.update({
    consumeModeToggle:()=>false,consumeJump:()=>jump,
    moveX:a*dx-b*dz,moveY:-(a*dz+b*dx),sprint,
  } as Parameters<Player['update']>[0],1/hz);
  const start=(a:number,b:number,h=target(a))=>{
    player.teleport(15.5+(a-0.5)*dx-b*dz,h,15.5+(a-0.5)*dz+b*dx);
    tick(); tick();
  };
  const snapshot=()=>[dir,along(),across(),p.y,player.grounded].join(' ');
  return {player,p,along,across,tick,start,block,part,snapshot};
}

for(const dir of [0,1,2,3]){
  it('crosses adjacent lanes and diagonal corners in both directions, dir '+dir,()=>{
    const {start,tick,along,p,player,snapshot}=course(dir,7);
    for(const sprint of [false,true]) for(const sign of [1,-1]) {
      for(const [side,drift] of [[0.49,0],[-0.4,0],[-3,1],[2,-0.65],[0.25,-0.2]]) {
        start(sign===1?-0.5:run+0.5,side);
        for(let i=0;i<12*hz;i++){
          const before=along();
          tick(sign,drift,sprint);
          if((along()-before)*sign<1e-5 || !player.grounded || Math.abs(p.y-target(along()))>1e-4)
            throw new Error('interrupted at '+snapshot()+' start '+[side,drift,sign,sprint]);
          if(sign===1 ? along()>=run+0.5 : along()<=-0.5)break;
        }
        expect(p.y).toBe(sign===1 ? run+1 : 1);
      }
    }
  });

  it('slides against either cheek wall on a narrow stair, dir '+dir,()=>{
    const {start,tick,along,across,p,player,snapshot}=course(dir,1,true);
    for(const side of [-1,1]) {
      start(-0.5,0);
      for(const sign of [1,-1]){
        for(let i=0;i<6*hz;i++){
          const before=along();
          tick(sign,side,true);
          if((along()-before)*sign<=0 || Math.abs(across())>0.251 || !player.grounded ||
             Math.abs(p.y-target(along()))>1e-4) throw new Error('wall '+snapshot());
          if(sign===1 ? along()>=run+0.5 : along()<=-0.5)break;
        }
        expect(p.y).toBe(sign===1 ? run+1 : 1);
      }
    }
  });

  it('takes the low side face from flat ground and turns uphill, dir '+dir,()=>{
    const {start,tick,across,along,p,snapshot}=course(dir,1);
    for(const a of [0.1,0.25,0.5,0.75,0.95])for(const side of [-1,1]){
      start(a,side*1.5,1);
      for(let i=0;i<2*hz && side*across()>0;i++)tick(0,-side);
      expect(Math.abs(across()),snapshot()).toBeLessThan(0.15);
      expect(p.y).toBeCloseTo(target(a),5);
      for(let i=0;i<2*hz && along()<2;i++)tick(1,0,true);
      expect(along()).toBeGreaterThanOrEqual(2);
      expect(p.y).toBeCloseTo(target(along()),5);
    }
  });

  it('lands from jumps and falls without passing through the ramp, dir '+dir,()=>{
    const {start,tick,along,p,player,snapshot}=course(dir);
    for(const jump of [false,true]) for(const sign of [1,-1]) {
      for(const offset of [0.01,0.14,0.23,0.33,0.47,0.62,0.79,0.88,0.99]){
        const a=(sign>0?0:run-1)+offset;
        start(a,0.45,target(a)+(jump?0:1.1+offset));
        let landed=false;
        for(let i=0;i<hz*2;i++){
          const before=along();
          tick(sign,0,true,jump&&i===0);
          if(p.y<target(along())-0.0001 || (along()-before)*sign<1e-5)
            throw new Error('clipped '+snapshot()+' offset '+[offset,jump,sign]);
          if(player.grounded){
            expect(p.y,snapshot()).toBeCloseTo(target(along()),4);
            landed=true;break;
          }
        }
        expect(landed).toBe(true);
      }
    }
  });

  it('steps from a half-height part onto a neighbouring tread, dir '+dir,()=>{
    const {start,tick,across,p,part,snapshot}=course(dir,1);
    part(0,-1,1,122);
    for(const a of [0.25,0.5,0.75,0.95]){
      start(a,-1,1.5);
      for(let i=0;i<2*hz && across()<0;i++)tick(0,1);
      for(let i=0;i<hz;i++)tick();
      expect(Math.abs(across()),snapshot()).toBeLessThan(0.15);
      expect(p.y,snapshot()).toBeCloseTo(target(a),5);
    }
  });

  it('keeps the high face of a reversed stair solid, dir '+dir,()=>{
    const {start,tick,along,part,p,snapshot}=course(dir,1);
    part(1,0,2,61,(dir+2)%4);
    start(0.5,0);
    for(let i=0;i<hz;i++)tick(1,0,true);
    expect(along(),snapshot()).toBeCloseTo(1-config.playerWidth/2,4);
    expect(p.y,snapshot()).toBeCloseTo(target(along()),5);
  });

  it('stops beneath low clearance and can reverse back out, dir '+dir,()=>{
    const {start,tick,along,p,player,block,snapshot}=course(dir);
    block(1,0,4);
    start(-0.5,0);
    for(let i=0;i<2*hz;i++)tick(1,0,true);
    expect(along()).toBeGreaterThan(1.3);
    expect(p.y).toBeLessThanOrEqual(2.50001);
    expect(player.grounded).toBe(true);
    for(let i=0;i<hz*2 && along()>-0.4;i++)tick(-1,0,true);
    expect(p.y,snapshot()).toBeCloseTo(1,5);
  });
}
