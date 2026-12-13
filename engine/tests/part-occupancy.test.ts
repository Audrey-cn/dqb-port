import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { dioramaIndex, parseWorldFile } from '../src/assets/world-format';
import { bgPartFootprint } from '../src/game/bgpart-geometry';
import type { BgPartDefinition } from '../src/game/bgparts';
import { PartOccupancy, canOverwrite } from '../src/game/part-occupancy';

import { readMining } from '../src/game/mining';
import { raycastScene } from '../src/game/part-raycast';

import { parseRoomParts } from '../src/game/room-parts';
import { ChunkStore } from '../src/world/chunk-store';
import { parseBlockTable } from '../src/world/blocks';

const root = 'public/assets';
const read = (name: string) => JSON.parse(readFileSync(join(root, name),'utf8'));
const rows: BgPartDefinition[] = read('real/bgp/index.json').parts.map((r:BgPartDefinition) =>
  ({...r, mining:readMining(r.mining)}));
const parts = new Map(rows.map(r => [r.key, r]));

it('resolves both halves of each soft branch, upper dead wood and rotated bench corners to their own anchor', () => {
  for (const [id, count] of [[221,2],[253,2],[42,4],[145,4]]) {
    const table = new PartOccupancy();
    const first = table.register(parts.get(id)!, -1,5,15,3);
    expect(first.cells.length).toBe(count);
    const {x,y,z} = first.cells[count-1];
    expect(table.at(x,y,z)).toBe(first);
    expect(table.at(-1,5,15)).toBe(first);
    expect(canOverwrite(first)).toBe(false);
    table.remove(first.key);
    expect(table.at(x,y,z)).toBeUndefined();
  }
});

it('gives an explicit anchor priority and restores underlying owners even on older overlapping saves', () => {
  const table = new PartOccupancy();
  const tree = table.register(parts.get(42)!, 5,3,9,0);
  const grass = table.register(parts.get(1)!, 5,4,9,2);
  expect(table.at(5,4,9)).toBe(grass);
  expect(table.allAt(5,4,9)).toHaveLength(2);
  expect(canOverwrite(grass)).toBe(true);
  table.remove(grass.key);
  expect(table.at(5,4,9)).toBe(tree);
  table.register(parts.get(30)!, 5,3,9,0);
  expect(table.at(5,4,9)).toBeUndefined();
  expect(table.get(tree.key)).toBe(30);
});

it('registers and releases every shipped footprint in all four rotations across chunk boundaries', () => {
  const table = new PartOccupancy();
  let n = 0;
  for (const row of rows) for (const dir of [0,1,2,3]) {
    const part = table.register(row,15,15,-16,dir);
    const cells = bgPartFootprint(part,row.cell,dir).cells;
    expect(new Set(part.cells.map(c=>[c.x,c.y,c.z].join(','))).size).toBe(row.cell.x*row.cell.y*row.cell.z);
    expect(cells.every(c=>table.at(c.x,c.y,c.z)===part)).toBe(true);
    table.remove(part.key);
    expect(cells.some(c=>table.at(c.x,c.y,c.z))).toBe(false);
    n++;
  }
  expect(n).toBe(378*4);
});

it('rebuilds all source occupancies with no overlaps or hidden blocks on any of the original 342 maps', () => {
  const manifest: {kind:string; path:string; id:string}[] = read('real/manifest.json');
  let worlds = 0, anchors = 0, extents = 0, outside = 0, conflicts = 0, branches = 0;
  const raw: Record<number,number> = {};
  for (const e of manifest.filter(e=>e.kind==='world')) {
    const map = parseWorldFile(Uint8Array.from(readFileSync(join(root,e.path))).buffer);
    if (map.format!=='real') throw Error(e.id);
    const d = map.diorama, table = new PartOccupancy();
    worlds++;
    for (const p of d.bgParts) {
      const part = table.register(parts.get(p.id)!,p.x,p.y,p.z,p.dir);
      anchors++;
      if (p.id===221 || p.id===253) branches++;
      for (const [i,{x,y,z}] of part.cells.entries()) {
        if (table.allAt(x,y,z).length!==1 || table.at(x,y,z)!==part) conflicts++;
        if (!i) continue;
        extents++;
        if (x<0 || y<0 || z<0 || x>=d.sizeX || y>=d.sizeY || z>=d.sizeZ) { outside++; continue; }
        const v = d.cells[dioramaIndex(x,y,z,d.sizeX,d.sizeZ)];
        raw[v]=(raw[v]??0)+1;
      }
    }
  }
  expect({worlds,anchors,extents,outside,conflicts,branches,raw}).toEqual({
    worlds:342,anchors:16126,extents:5954,outside:4,conflicts:0,branches:338,raw:{0:5770,16:126,80:54},
  });
});

it('uses real target shapes for grass, stairs, branches and logs, while the surrounding cells still belong to them', () => {
  const index = new PartOccupancy();
  const shoot = (x:number,y:number,z:number,dx:number,dy:number,dz:number) =>
    raycastScene(index,{x,y,z},{x:dx,y:dy,z:dz},6,(_x,y,_z)=>y<1);
  index.register(parts.get(1)!,0,1,0,0);
  expect(shoot(.5,1.5,2,0,0,-1)).toBeNull();
  expect(shoot(.5,2,.5,0,-1,0)).toMatchObject({y:1,ny:1,distance:.75});
  index.register(parts.get(221)!,0,1,0,0);
  expect(shoot(2,1.5,-.5,-1,0,0)).toMatchObject({x:0,y:1,z:-1,nx:1,distance:1});
  index.register(parts.get(61)!,0,1,0,0);
  expect(shoot(.5,3,.25,0,-1,0)).toMatchObject({y:1,ny:1,distance:1.25});
  index.register(parts.get(23)!,0,1,0,0);
  expect(shoot(2.5,2,2,0,0,-1)).toBeNull();
  expect(shoot(2.5,3,2,0,0,-1)).toMatchObject({x:2,y:3,z:0,nz:1});
  index.register(parts.get(189)!,0,1,0,0);
  expect(shoot(.5,2.2,.5,0,-1,0)).toMatchObject({x:0,y:0,z:0,ny:1});
});

it('reads chapter-specific workstation ids and six room doors from the gimmick table',()=>{
  const rooms=parseRoomParts(read('real/tables/room_parts.json'));
  expect(rows.filter(p=>rooms.door(p.key)).map(p=>p.key)).toEqual([69,70,71,72,73,206]);
  expect(rooms.get(145)?.stationIds).toEqual([1,20,40,60,81]);
  expect(rooms.get(147)?.stationIds).toEqual([3,0,0,61,83]);
  const stations=read('real/tables/stations.json').stations as {id:number;item:number}[];
  for (const row of rows) {
    const info=rooms.get(row.key)!;
    expect(info.glb).toBe(row.glb);
    if (info.kind!==2) continue;
    expect(info.stationIds).toHaveLength(5);
    for (const id of info.stationIds!) if (id) expect(stations.some(s=>s.id===id)).toBe(true);
  }
});

it('changes both sides of every doorway in a single collision update without touching the anchor byte',()=>{
  const store=new ChunkStore(16);
  const blocks=parseBlockTable(read('real/tables/blocks.json'));
  store.ensureChunk(0,0,0);
  store.setBlock(8,1,8,255);
  for (const id of [69,70,71,72,73,206]) for (const dir of [0,1,2,3]) {
    const cells=bgPartFootprint({x:8,y:1,z:8},parts.get(id)!.cell,dir).cells;
    for (const closed of [true,false,true]) {
      store.parts.register(id,8,1,8,dir,closed);
      expect(cells.filter(c=>c.y===1).every(c=>store.isSolidAt(c.x,c.y,c.z,blocks)===closed)).toBe(true);
      expect(store.getBlock(8,1,8)).toBe(255);
    }
  }
});