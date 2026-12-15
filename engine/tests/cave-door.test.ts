import {expect,it} from 'vitest';
import {adventures} from '../src/game/adventures';
import {doorAutoOpen,doorCenter} from '../src/game/door-motion';
import {tutorialDoorAllowed,exitInstruction,markerPoint,tutorialLanding} from '../src/game/tutorial';
import type {SpawnMarker} from '../src/world/sources';

const markers:SpawnMarker[]=[
  {kind:'npc',id:7,x:5,y:18,z:7,dir:0},
  {kind:'npc',id:8,x:16,y:18,z:4,dir:2},
  {kind:'bgpart',id:71,x:5,y:18,z:8,dir:0},
];
it('opens an unlocked door during the escape guide, without a mining check',()=>{
  const exit=markerPoint(markers,7)!;
  const stop={x:5.5,y:18,z:9.25};
  expect(stop.z-exit.z).toBeGreaterThan(1.2);
  expect(doorAutoOpen(71,doorCenter(71,markers[2],0),0,stop,{x:0,z:-1})).toBe(true);
  expect(tutorialDoorAllowed(14160,false)).toBe(false);
  expect(tutorialDoorAllowed(14168,false)).toBe(true);
  expect(tutorialDoorAllowed(14168,true)).toBe(false);
  expect(tutorialDoorAllowed(0,false)).toBe(true);
  expect(tutorialDoorAllowed(0,true)).toBe(false);
  expect(exitInstruction(false,'closed')).toMatch(/向前.*E/);
  expect(exitInstruction(false,'open')).not.toMatch(/土/);
  expect(exitInstruction(true,null)).toMatch(/土/);
});
it('resumes on marker 8 facing out, even when records are missing or reordered',()=>{
  expect(tutorialLanding([...markers].reverse())).toEqual({x:16.5,y:18,z:4.5,yaw:Math.PI});
  expect(tutorialLanding([])).toBeNull();
});
it('persists the opt-out across maps without changing a save or the QA profile',()=>{
  const values=new Map<string,string>();
  const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,v:string)=>{values.set(key,v);},
    removeItem:(key:string)=>{values.delete(key);}};
  const current=(q='')=>adventures(storage,new URLSearchParams(q));
  expect(current().autoClimb).toBe(true);
  current().setAutoClimb(false);
  expect(current('chapter=1').autoClimb).toBe(false);
  expect(current('qa=1').autoClimb).toBe(true);
  current().setAutoClimb(true);
  expect(current().autoClimb).toBe(true);
  expect(adventures(null,new URLSearchParams()).autoClimb).toBe(true);
});
it('targets the work surface, not the corner cell',()=>{
  expect(markerPoint([{kind:'npc',id:10,x:2,y:5,z:6,dir:0}],10)).toEqual({x:3,y:5.5,z:6});
});
