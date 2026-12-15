import {describe,expect,it} from 'vitest';
import {frontCell,monsterBody,meleeSet,actionFor,intersectsBody,intersectsBox,attackVolume,StrikeQueue,cellsIn, type Direction} from '../src/game/melee';
import {physicalRoll} from '../src/game/combat';

const feet={x:0.5,y:4,z:0.5},face={x:0,z:-1};
const box=(x:number,y:number,z:number)=>({minX:x,minY:y,minZ:z,maxX:x+1,maxY:y+1,maxZ:z+1});
function volume(item:number,kind:'terrain'|'actor',level:Direction=0,mode:'normal'|'jump'|'charge'='normal'){
  const fx=actionFor(item,mode)!.effects.find(f=>f.kind===kind)!;
  return attackVolume(fx,feet,face,level);
}
const body=(x:number,z:number,y=4,radius=.25,height=.5)=>({x:x+.5,y,z:z+.5,radius,height});

describe('GOP action contacts',()=>{
 it('resolves item keys, combo variants, airborne and charged rows',()=>{
   expect(meleeSet(310).normal.map(a=>a.id)).toEqual([114,115]);
   expect(actionFor(0,'charge')).toBeUndefined();
   expect(actionFor(395,'jump')?.effects.map(e=>e.kind)).toEqual(['actor']);
   expect(actionFor(317,'jump')?.effects[0].damage).toBe(8);
   expect(actionFor(326,'jump')?.effects[0].damage).toBe(7);
   expect(actionFor(319,'charge')?.id).toBe(660);
   expect(actionFor(330,'charge')?.id).toBe(661);
   expect(actionFor(308,'normal')?.effects.map(e=>e.damage)).toEqual([43,11,44,10]);
   expect(actionFor(307,'charge')?.effects[0].damage).toBe(35);
 });
 it('cannot nick the floor on an empty level swing even if the camera ray points down',()=>{
   for(const item of [0,301,304,317,326,319,308,330]){
     const v=volume(item,'terrain');
     expect(cellsIn(v).some(c=>c.y<4)).toBe(false);
     expect(intersectsBox(v,box(0,4,-1))).toBe(true);
     expect(intersectsBox(v,box(0,4,-2))).toBe(false);
     expect(intersectsBox(volume(item,'terrain',-1),box(0,3,-1))).toBe(true);
     expect(intersectsBox(volume(item,'terrain',1),box(0,5,-1))).toBe(true);
   }
 });
 it('uses finite sectors including side contacts and targets that overlap the arc or origin',()=>{
   const blade=volume(310,'actor');
   expect(intersectsBody(blade,body(2,-.1))).toBe(true);
   expect(intersectsBody(blade,body(0,-2.34))).toBe(true);
   expect(intersectsBody(blade,body(0,-2.36))).toBe(false);
   expect(intersectsBody(blade,body(0,1))).toBe(false);
   expect(intersectsBody(blade,body(0,0))).toBe(true);
   expect(intersectsBody(volume(0,'actor'),body(1.8,-.4))).toBe(false);
   expect(intersectsBody(volume(317,'actor',0,'jump'),body(1,-.5))).toBe(false);
   expect(intersectsBody(volume(310,'actor',0,'jump'),body(1.5,-.1))).toBe(true);
 });
 it('checks body height, different elevations, and fractional feet',()=>{
   const v=volume(301,'actor');
   expect(intersectsBody(v,body(0,-1,5.31))).toBe(false);
   expect(intersectsBody(v,body(0,-1,3))).toBe(false);
   expect(intersectsBody(volume(301,'actor',-1),body(0,-1,3))).toBe(true);
   expect(intersectsBody(v,body(0,-1,3,.4,1.8))).toBe(true);
   const fx=actionFor(301,'normal')!.effects[1];
   expect(cellsIn(attackVolume(fx,{...feet,y:3.99999},face,0)).every(c=>c.y===4)).toBe(true);
 });
 it('distinguishes the royal sword spin and the hammer slam',()=>{
   expect(intersectsBody(volume(307,'actor',0,'charge'),body(0,3.99))).toBe(true);
   expect(intersectsBody(volume(301,'actor',0,'charge'),body(0,3.99))).toBe(false);
   expect(intersectsBody(volume(317,'actor',0,'charge'),body(0,-3))).toBe(true);
   expect(intersectsBody(volume(317,'actor',0,'charge'),body(0,1))).toBe(false);
   expect(cellsIn(volume(317,'terrain',0,'charge')).some(c=>c.y<4)).toBe(false);
 });
 it('reports the very same critical roll used by the damage path',()=>{
   const rolls=[0,.5];
   expect(physicalRoll(20,100,1,()=>rolls.shift()!)).toEqual({damage:20,critical:true});
   expect(rolls).toHaveLength(0);
 });
});

describe('timed actions',()=>{
 it('buffers only one follow-up in the combo window without click spam bypassing recovery',()=>{
   const q=new StrikeQueue(),started:number[]=[],contacts:number[]=[];
   const press=()=>q.request(310,'normal',0,false);
   const tick=(dt:number)=>q.tick(dt,false,s=>started.push(s.action.id),(_,f)=>contacts.push(f.damage));
   press();tick(.06);expect(contacts).toEqual([]);
   press();press();tick(.04);expect(contacts).toEqual([1,11]);
   tick(.24);expect(started).toEqual([114,115]);
   tick(.1);expect(contacts).toEqual([1,11,1,11]);
   tick(.7);press();tick(.01);expect(started).toEqual([114,115,114]);
 });
 it('replays held mining tools only and clears pending contacts on cancellation',()=>{
   const q=new StrikeQueue(),started:number[]=[],contacts:number[]=[];
   const tick=(dt:number)=>q.tick(dt,true,s=>started.push(s.action.id),(_,f)=>contacts.push(f.damage));
   q.request(317,'normal',0,false);tick(.35);expect(started).toEqual([54,54]);
   q.clear();tick(.5);expect(contacts).toEqual([3,11]);
   q.request(310,'normal',0,false);tick(.55);expect(started).toEqual([54,54,114]);
 });
});

describe('target and timers',()=>{
 it('uses the single nearby cell for eight-way tool swings',()=>{
   expect(frontCell(feet,face,-1)).toEqual({x:0,y:3,z:-1});
   const diagonal={x:Math.SQRT1_2,z:-Math.SQRT1_2};
   expect(frontCell(feet,diagonal,0)).toEqual({x:1,y:4,z:-1});
   expect(frontCell({...feet,x:.9,z:.8},diagonal,0)).toEqual({x:1,y:4,z:0});
   expect(frontCell({...feet,x:.1,z:.2},diagonal,0)).toEqual({x:0,y:4,z:-1});
   expect(frontCell({...feet,z:.8},face,0,true)).toEqual({x:0,y:4,z:0});
 });
 it('scales the collision shape and only halves the downed condor pillar',()=>{
   const m={...feet,monsterId:90,definition:{height:3,radius:1.5}};
   expect(monsterBody({...m,frozen:true})).toMatchObject({radius:1.875,height:3.75,y:4.25});
   expect(monsterBody({...m,flying:true})).toMatchObject({radius:3.75,height:7.5,y:6});
 });
 it('supports moving through jump strikes but locks movement through a ground swing',()=>{
   expect(actionFor(310,'jump')?.move).toBe(0);
   expect(actionFor(310,'normal')?.move).toBe(.37);
   expect(actionFor(317,'charge')?.move).toBe(1);
   expect(actionFor(317,'charge')?.armor).toBe(1);
   expect(actionFor(307,'charge')?.armor).toBe(0);
 });
 it('keeps the charged actor volume live across frames but only hits terrain once',()=>{
   const q=new StrikeQueue(),times:number[]=[],ground:number[]=[];
   q.request(310,'charge',-1,false);
   for(let i=0;i<100;i++)q.tick(.01,false,s=>expect(s.level).toBe(0),(s,fx)=>(fx.kind==='actor'?times:ground).push(s.time));
   expect(times[0]).toBeCloseTo(.3);
   expect(times.at(-1)).toBeCloseTo(.69);
   expect(ground).toHaveLength(1);
   expect(ground[0]).toBeCloseTo(.4);
 });
});

it('normal flat and jump attacks across all equipped combos never intersect the lower layer',()=>{
  const keys=[0,...Array.from({length:31},(_,i)=>301+i),395];
  const seen=new Set<number>();
  for(const tool of keys){
    const combo=meleeSet(tool);
    for(const a of [...combo.normal,combo.jump,combo.charge].filter(Boolean)){
      seen.add(a!.id);
      for(const fx of a!.effects){
        if(fx.kind!=='terrain')continue;
        for(let i=0;i<16;i++){
          const angle=i*Math.PI/8;
          const v=attackVolume(fx,{x:-.498,y:2,z:.001},{x:Math.sin(angle),z:Math.cos(angle)},0);
          expect(cellsIn(v).some(c=>c.y<2),String(a!.id)).toBe(false);
        }
      }
    }
  }
  expect(seen.size).toBe(41);
});