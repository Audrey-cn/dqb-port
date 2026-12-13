import {it,expect} from 'vitest';
import {FireShot} from '../src/game/fire-sword';
import {actionFor} from '../src/game/melee';
import {fixedDamage} from '../src/game/combat';
const shot=()=>new FireShot({x:1,y:2,z:3},{x:1,z:0});
const target={x:6,y:2,z:3,height:1.5,radius:.35};
it('spawns only on action 103, moves from the leading edge and expires into an explosion',()=>{
  expect(actionFor(306,'charge')?.fire).toBe(.4);
  expect(actionFor(306,'normal')?.fire).toBe(-1);
  const f=shot();
  expect(f.point).toEqual({x:1.25,y:2.75,z:3});
  f.tick(.1,()=>false);expect(f.point.x).toBeCloseTo(4.25);
  f.tick(1.45,()=>false);
  expect(f.point.x).toBeCloseTo(46.25);
  expect(f.exploded).toBe(true);
  f.tick(.06,()=>false);expect(f.done).toBe(true);
});
it('finds a capsule between frames and keeps the blast stationary for 100 ms',()=>{
  const f=shot();
  f.tick(.15,()=>f.touches(target));
  expect(f.exploded).toBe(true);
  const x=f.point.x;
  expect(x).toBeCloseTo(5.15,1);
  expect(f.touches(target)).toBe(true);
  expect(f.touches({...target,y:3.6})).toBe(false);
  f.tick(.04,()=>false);
  expect(f.done).toBe(false);
  expect(f.point.x).toBe(x);
  f.tick(.06,()=>false);expect(f.done).toBe(true);
  expect([fixedDamage(373,()=>0),fixedDamage(373,()=>.9999)]).toEqual([20,25]);
});
it('checks for a wall before a target, even at coarse timesteps',()=>{
  const f=shot();
  f.tick(.1,p=>p.x+.5>=3.5||f.touches(target));
  expect(f.point.x).toBeCloseTo(3,1);
  expect(f.touches(target)).toBe(false);
});
