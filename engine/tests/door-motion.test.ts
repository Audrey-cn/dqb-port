import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseDioramaWorld } from '../src/assets/world-format';
import { bgPartFootprint } from '../src/game/bgpart-geometry';
import { DOOR_MAX_ANGLE, doorAccessAllowed, doorAngle, doorAutoOpen,
  doorCenter, doorKey, doorShouldClose, doorSpec, lockTarget, stepDoor } from '../src/game/door-motion';

const ids = [69,70,71,72,73,206];
const origin = { x: 0, y: 0, z: 0 };
const assets = 'public/assets/real/';
const raw = '../pipeline/out/data/gop/';
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

describe('ordinary door motion', () => {
  it('keeps native angular speed and quantises only the rendered pose', () => {
    let angle = 0;
    const steps = [];
    for (let i = 0; i < 9; i++) {
      angle = stepDoor(angle, true, 1/60);
      steps.push(Math.round(doorAngle(angle,1)/DOOR_MAX_ANGLE*128));
    }
    expect(steps).toEqual([15,30,45,61,76,91,106,122,128]);
    expect(doorAngle(angle)).toBeCloseTo(-80*Math.PI/180);
    expect(doorAngle(angle,1)).toBeCloseTo(80*Math.PI/180);
    const partial = stepDoor(angle,false,0.05);
    expect(partial).toBeCloseTo(DOOR_MAX_ANGLE-0.5);
    expect(stepDoor(partial,true,0.05)).toBeCloseTo(DOOR_MAX_ANGLE);
    expect(doorAngle(stepDoor(angle,false,1))).toBe(0);
  });
  it('centres each logical footprint with the original direction signs', () => {
    expect([0,1,2,3].map(d => doorCenter(72,origin,d))).toEqual([
      {x:2,y:1.5,z:0.5}, {x:0.5,y:1.5,z:-1}, {x:-1,y:1.5,z:0.5}, {x:0.5,y:1.5,z:2},
    ]);
    expect(doorCenter(73,origin,0).y).toBe(1);
    expect(doorSpec(193)).toBeUndefined();
  });
  it('limits each lock and key to its original door type', () => {
    expect(ids.map(id=>doorKey(74,id))).toEqual([undefined,35,35,undefined,undefined,undefined]);
    expect(ids.map(id=>doorKey(251,id))).toEqual([undefined,undefined,undefined,36,undefined,undefined]);
    expect(doorKey(71)).toBeUndefined();
  });
  it('rejects locked and tutorial doors, idle controls, weak input, rear and out-of-height targets', () => {
    expect([0,1,52,53].map(i=>doorAccessAllowed(false,i))).toEqual([true,false,false,true]);
    expect(doorAccessAllowed(true)).toBe(false);
    const c = doorCenter(69,origin,0), feet = {x:1,y:0,z:2};
    const move = {x:0,z:-1};
    for (const z of [0,-0.75,1]) expect(doorAutoOpen(69,c,0,feet,{x:0,z})).toBe(false);
    expect(doorAutoOpen(69,c,0,feet,move,true)).toBe(false);
    expect(doorAutoOpen(69,c,0,{...feet,y:1.26},move)).toBe(false);
    expect(doorAutoOpen(69,c,0,feet,move)).toBe(true);
    expect(doorAutoOpen(69,c,0,{...feet,z:2.08},move,false,0.04)).toBe(false);
    expect(doorAutoOpen(69,c,0,{...feet,z:2.08},move,false,0.1)).toBe(true);
    expect(doorAutoOpen(69,c,0,{...feet,z:2.11},move,false,1)).toBe(false);
    // Far from the centre of a wide leaf, a sector still touches a door voxel.
    expect(doorAutoOpen(72,doorCenter(72,origin,0),0,{...feet,x:3.95},move)).toBe(true);
    expect(doorAutoOpen(69,c,0,{...feet,z:1.6},{x:1,z:0})).toBe(true);
    expect(doorAutoOpen(69,c,0,{...feet,z:1.95},{x:1,z:0})).toBe(false);
  });
  it('closes strictly beyond range and waits until NPCs leave all occupied cells', () => {
    const c = {x:0,y:1,z:0}, feet = {x:2.78,y:0.5,z:0};
    expect(doorShouldClose(69,c,feet)).toBe(false);
    expect(doorShouldClose(69,c,{...feet,x:2.79})).toBe(true);
    expect(doorShouldClose(72,c,{...feet,x:3.5})).toBe(false);
    const far = {...feet,x:5}, npc = {x:0,y:0,z:2.25,radius:0.25,height:1.5};
    expect(doorShouldClose(72,c,far,[npc],0)).toBe(true);
    expect(doorShouldClose(72,c,far,[npc],1)).toBe(false);
    expect(doorShouldClose(72,c,far,[{...npc,z:2.27}],1)).toBe(true);
  });
});

it.skipIf(!existsSync(raw+'BlockGimmickAsset.json'))('matches the full gimmick, SE and configuration tables', () => {
  const rows = (name:string):Record<string,any>[] => read(raw+name+'Asset.json').assetList;
  const map = (name:string) => new Map(rows(name).map(r=>[r._key,r]));
  const params = map('BlockParam'), gm = map('BlockGimmick'), settings = map('GameConfig'), sounds = map('SE');
  const found: number[] = [];
  for (const p of rows('BGParts')) {
    const type = gm.get(params.get(p._Param)?._Gimmick)?._Type;
    if (type===21) expect(doorKey(p._key)).toBe(p._key===74 ? 35 : 36);
    if (type!==6 && type!==10) { expect(doorSpec(p._key)).toBeUndefined(); continue; }
    found.push(p._key);
    const d = doorSpec(p._key)!;
    expect(d.kind).toBe(type);
    expect(p._DefaultActivateFlag).toBe(0);
    expect(d.closeRange).toBe(settings.get(p._key===72 ? 158 : 157)!._Value/100);
    const index = p._key===71 ? 1 : p._key===72 ? 2 : 0;
    expect(d.openSe).toBe(sounds.get(54+index)!._FileName);
    expect(d.closeSe).toBe(sounds.get(242+index)!._FileName);
  }
  expect(found).toEqual(ids);
  expect([630,631,632,633].map(id=>settings.get(id)!._Value)).toEqual([75,100,50,90]);
  expect([35,36].map(id=>map('Item').get(id)!._ItemUse)).toEqual([35,35]);
  expect(map('ItemUse').get(35)!._Action).toBe(46);
  expect(map('Action').get(46)!._Effects[0]).toBe(57);
  expect(map('ActionEffect').get(57)!._Type).toBe(10);
  expect(sounds.get(249)!._FileName).toBe('se_lock');
});

it.skipIf(!existsSync(assets+'bgp/index.json'))('checks leaf order and all lock targets in the shipped DQBW set', () => {
  const parts = new Map<number,any>(read(assets+'bgp/index.json').parts.map((p:{key:number})=>[p.key,p]));
  for (const id of ids) {
    const d = doorSpec(id)!;
    expect(parts.get(id).cell).toEqual({x:d.width,y:d.height,z:1});
    const bytes = gunzipSync(readFileSync(assets+'bgp/'+id+'.glb.gz'));
    const glb = JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString());
    const x = (i:number) => glb.accessors[glb.meshes[0].primitives[i].attributes.POSITION];
    expect(Math.abs(x(0).min[0]-d.hingeX)).toBeLessThan(0.06);
    if (d.kind===10) {
      expect(x(0).max[0]).toBeCloseTo(0);
      expect(x(1).min[0]).toBeCloseTo(0);
      expect(Math.abs(x(1).max[0]+d.hingeX)).toBeLessThan(0.06);
    }
  }
  const totals = [0,0];
  for (const name of readdirSync(assets+'world').filter(n=>n.endsWith('.blocks.bin'))) {
    const {bgParts} = parseDioramaWorld(Uint8Array.from(readFileSync(assets+'world/'+name)).buffer);
    const doors = bgParts.filter(m=>doorSpec(m.id));
    for (const lock of bgParts) {
      const key = doorKey(lock.id);
      if (!key) continue;
      const t = lockTarget(lock);
      const targets = doors.filter(m=>bgPartFootprint(m,parts.get(m.id).cell,m.dir).cells
        .some(q=>q.x===t.x && q.y===t.y && q.z===t.z));
      expect(targets,name).toHaveLength(1);
      expect(doorKey(lock.id,targets[0].id)).toBe(key);
      totals[key-35]++;
    }
  }
  expect(totals).toEqual([17,5]);
});
