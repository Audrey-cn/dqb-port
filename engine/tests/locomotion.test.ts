import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { parseConfig } from '../src/core/config';
import { Player } from '../src/player/player';
import { parseBgPartTable } from '../src/game/bgparts';
import { boomLength } from '../src/player/chase-camera';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';

const load = (p:string) => JSON.parse(readFileSync(p,'utf8'));
const table = (n:string) => load('public/assets/real/tables/'+n+'.json');
const config = parseConfig(table('config'));
const blocks = parseBlockTable(table('blocks'));
const data = load('../pipeline/out/data/gop/GameConfigAsset.json').assetList;
const raw = (n:number):number=>data.find((r:{_SelfId:number})=>r._SelfId===n)._Value;

function course(){
  const store = new ChunkStore(16);
  for (const cx of [-1,0,1]) for(const cz of [-1,0,1]) {
    store.ensureChunk(cx,0,cz).blocks.fill(2,0,256);
  }
  const player = new Player(config,store,blocks);
  const tick=(moveX=0,moveY=0,sprint=false,jump=false,slowWalk=false)=>player.update({
    consumeModeToggle:()=>false, consumeJump:()=>jump, moveX, moveY, sprint,slowWalk,
  } as Parameters<Player['update']>[0],1/60);
  const start=(x:number,y:number,z:number)=>{player.teleport(x,y,z);tick();};
  const block=(x:number,y:number,z:number)=>store.setBlock(x,y,z,2);
  const ramp=(x:number,y:number,z:number,dir:number,id=61)=>{
    store.setBlock(x,y,z,255);store.parts.register(id,x,y,z,dir);
  };
  return {player,store,block,ramp,start,tick,p:player.position};
}

it('applies the keyboard walk modifier before curve 3 and the dash multiplier afterwards',()=>{
  const {start,tick,p}=course();
  for(const [slow,dash,expected] of [[false,false,4.4],[true,false,1.294651905],[false,true,5.94]] as const){
    for(const z of [0,1]){
      start(0.5,1,1.5);
      for(let i=0;i<60;i++) tick(1,z,dash,false,slow);
      expect(Math.hypot(p.x-0.5,p.z-1.5)).toBeCloseTo(expected,6);
    }
  }
});

it('maps the entire joystick range with the movement thresholds from GameConfig',()=>{
  const {start,tick,p}=course();
  expect(config.moveInput).toEqual({min:.22,max:.95,curve:3,run:.60});
  for(let i=0;i<=100;i++){
    const t=Math.max(0,Math.min(1,(i-raw(615))/(raw(616)-raw(615))));
    const rate=t<.5 ? 2*t*t : 1-2*(1-t)**2;
    start(.5,1,1.5);
    tick(i/100);
    expect((p.x-.5)*60).toBeCloseTo(rate*raw(8)/100,6);
  }
});

it('uses player terrain diameter, height, gravity and jump from the game configuration',()=>{
  expect(config.playerWidth).toBe(raw(12)*2/100);
  expect(config.playerHeight).toBe(raw(18)/100);
  expect(config.gravity).toBe(-raw(0)/100);
  expect(config.jumpVelocity**2).toBeCloseTo(2*config.gravity*raw(13)/100,6);
});

it('matches the jump apex and lands once even at a chunk seam',()=>{
  const {start,tick,player,p}=course();
  start(15.99,1,4.5);
  let top=1,landings=0;
  for(let i=0;i<60;i++){
    const prev=player.grounded;
    tick(1,0,false,i===0);
    if(player.grounded&&!prev) landings++;
    top=Math.max(top,p.y);
  }
  expect(p.x).toBeGreaterThan(16);
  expect(top-1).toBeCloseTo(1.5,2);
  expect(landings).toBe(1);
  expect(p.y).toBe(1);
});

it('slides along a tall wall without changing support or oscillating at seams',()=>{
  const {start,tick,player,p,block}=course();
  for(let z=-6;z<31;z++)for(let y=1;y<=3;y++)block(4,y,z);
  start(4-config.playerWidth/2,1,20);
  for(let i=0;i<300;i++){
    const z=p.z;
    tick(0.25,1);
    expect(p.z).toBeCloseTo(z-4.4/60/Math.hypot(1,0.25),6);
    expect(p.x).toBeCloseTo(4-config.playerWidth/2,3);
    expect(p.y).toBe(1);
    expect(player.grounded).toBe(true);
  }
});

it('does not climb a rim when walking nearly parallel, even with a small inward input',()=>{
  const {start,tick,p,block}=course();
  for(let z=-8;z<30;z++)block(4,1,z);
  start(4-config.playerWidth/2,1,20);
  for(let i=0;i<240;i++){tick(0.08,1);expect(p.y).toBe(1);}
  expect(p.z).toBeLessThan(3);
});

it('does not pin on an outside corner that is clear of the actual player radius',()=>{
  const {start,tick,p,block}=course();
  block(4,1,4);block(4,2,4);
  start(3.745,1,3.79);
  tick(1,1);
  expect(p.x).toBeGreaterThan(3.755);
  expect(p.z).toBeLessThan(3.79);
});

it('eases up one soil step with held input, never jumps into the second wall',()=>{
  const {start,tick,p,block,player}=course();
  for(let x=4;x<8;x++) block(x,1,3);
  block(7,2,3);block(7,3,3);
  start(2.5,1,3.5);
  let rising=0;
  for(let i=0;i<245;i++){
    const y=p.y;tick(1);
    if(p.y>y)rising++;
    expect(p.y-y).toBeGreaterThanOrEqual(-1e-6);
    expect(p.y-y).toBeLessThanOrEqual(1.1/0.24/60+1e-6);
    expect(player.grounded).toBe(true);
  }
  expect(rising).toBeGreaterThan(10);
  expect(p.y).toBe(2);
  expect(p.x).toBeCloseTo(7-config.playerWidth/2,3);
});

it('rejects a step under a low ceiling, with weak input, or into a two-high wall',()=>{
  const {start,tick,p,block}=course();
  for(let z=2;z<=4;z++)block(4,1,z);
  block(4,3,2);block(4,2,4);
  for(const z of [2.5,3.5,4.5]){
    start(3.25,1,z);
    for(let i=0;i<100;i++){tick(z===3.5?0.5:1);expect(p.y).toBe(1);}
    expect(p.x).toBeCloseTo(4-config.playerWidth/2,3);
  }
});

for(const [dir,dx,dz,id] of [[0,0,-1,61],[1,-1,0,207],[2,0,1,176],[3,1,0,185]]) {
  it('walks up and back down a continuous three-tile slope, direction '+dir,()=>{
    const {start,tick,p,ramp,block,player}=course();
    for(let i=0;i<=4;i++){
      const x=15+i*dx,z=15+i*dz;
      for(let h=1;h<=Math.min(i,3);h++)block(x,h,z);
      if(i<3)ramp(x,i+1,z,dir,id);
    }
    start(15.5-1.5*dx,1,15.5-1.5*dz);
    for(const sign of [1,-1]){
      for(let i=0;i<67;i++){
        const y=p.y;
        tick(sign*dx,-sign*dz);
        expect(Math.abs(p.y-y)).toBeLessThanOrEqual(4.4/60+0.0002);
        expect((p.y-y)*sign,JSON.stringify({i,sign,y,p})).toBeGreaterThanOrEqual(-0.0002);
        expect(player.grounded).toBe(true);
        expect(player.velocity.y).toBe(0);
      }
      expect(p.y).toBe(sign===1?4:1);
    }
  });
}

it('holds a mid-slope position when stopped and releases it on removal',()=>{
  const {start,tick,ramp,store,p,player}=course();
  ramp(4,1,4,3);
  start(4.5,3,4.5);
  for(let i=0;i<60;i++)tick();
  expect(p.y).toBeCloseTo(1.5,3);
  expect(player.grounded).toBe(true);
  expect(player.shadowHeight(p.x,p.y,p.z)).toBeCloseTo(1.5,3);
  store.setBlock(4,1,4,0);
  expect(player.shadowHeight(p.x,p.y,p.z)).toBe(1);
  tick(); expect(player.grounded).toBe(false);
  for(let i=0;i<40;i++)tick();
  expect(p.y).toBe(1);
});

it('steps onto a low static part without a jump',()=>{
  const {store,start,tick,player,p}=course();
  store.setBlock(4,1,3,255);
  store.parts.register(175,4,1,3,0);
  start(3.4,1,3.5);
  let highest=1;
  for(let i=0;i<16;i++){
    tick(1);
    highest=Math.max(highest,p.y);
    expect(player.grounded).toBe(true);
  }
  expect(highest).toBe(1.25);
  expect(p.x).toBeGreaterThan(4.35);
});

it('retains the original stone, wood and rail footstep rows across the part catalog',()=>{
  const parts=parseBgPartTable(load('public/assets/real/bgp/index.json'));
  const rows=load('../pipeline/out/data/gop/BGPartsAsset.json').assetList;
  const params=load('../pipeline/out/data/gop/BlockParamAsset.json').assetList;
  let tested=0;
  for(const row of rows){
    const part=parts.get(row._key);
    if(!part)continue;
    const expected=params.find((r:{_key:number})=>r._key===row._Param)._Footsteps;
    expect(part.footstep).toBe(expected);
    tested++;
  }
  expect(tested).toBe(378);
  expect([61,207,185].map(id=>parts.get(id)?.footstep)).toEqual([2,5,6]);
});

it('keeps the running animation during ascent instead of a one-frame idle at the wall',()=>{
  const {start,tick,p,player,block}=course();
  for(let x=4;x<8;x++)block(x,1,3);
  start(2.5,1,3.5);
  for(let i=0;i<34;i++){
    const y=p.y;
    tick(1,0,true);
    if(p.y>y) expect(player.groundSpeed).toBeGreaterThan(2.6);
  }
  expect(p.y).toBe(2);
});

it('cannot launch a second jump off an unfinished climb into a higher wall',()=>{
  const {start,tick,p,block}=course();
  block(4,1,3);
  start(3.5,1,3.5);
  for(let i=0;i<9;i++)tick(1);
  expect(p.y).toBeGreaterThan(1);
  let top=1;
  for(let i=0;i<20;i++){tick(1,0,false,i===0);top=Math.max(top,p.y);}
  expect(top).toBeLessThanOrEqual(2);
});

it('uses the original light-input cliff guard only at a drop deeper than one cell',()=>{
  const {start,tick,p,block}=course();
  for(let h=1;h<=2;h++)block(3,h,3);
  start(3.5,3,3.5);
  for(let i=0;i<250;i++)tick(0.35);
  expect(p.y).toBe(3);
  expect(p.x).toBeLessThan(4);
  for(let i=0;i<100;i++)tick(1);
  expect(p.y).toBe(1);
  block(4,1,3);
  start(3.5,3,3.5);
  for(let i=0;i<250;i++)tick(0.35);
  expect(p.y).toBe(2);
});

it('camera distance changes continuously along a wall, including at slow walk speeds',()=>{
  const eye = new Vector3(4,2.55,1.5);
  const back = new Vector3(0,0,1);
  const solid = (_x:number,_y:number,z:number)=>z===5;
  const distance=boomLength(eye,back,solid);
  for(let i=1;i<42;i++){
    eye.z+=0.01;
    expect(boomLength(eye,back,solid)).toBeCloseTo(distance-i*.01,4);
  }
});
