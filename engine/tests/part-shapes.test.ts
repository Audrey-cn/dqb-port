import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { dioramaIndex, parseWorldFile } from '../src/assets/world-format';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';
import { createPartCollider, isPassablePart } from '../src/world/part-collision';
import { partShape } from '../src/world/part-shapes';

const gop = join(process.cwd(), '../pipeline/out/data/gop');
const assets = join(process.cwd(), 'public/assets');
const read = (root: string, name: string) => JSON.parse(readFileSync(join(root,name),'utf8'));
const blocks = parseBlockTable(read(assets,'real/tables/blocks.json'));

it.skipIf(!existsSync(join(gop,'BGPartsAsset.json')))('checks every local collision row against both GOP tables', () => {
  type SourceShape = { _key: number; _ShapeType: number; _Params: number[] };
  type SourcePart = { _key: number; _CollisionShape: number; _SubCollisionShape: number };
  const shapes: SourceShape[] = read(gop,'CollisionShapeAsset.json').assetList;
  const parts: SourcePart[] = read(gop,'BGPartsAsset.json').assetList;
  let boxes = 0, soft = 0, slopes = 0, spheres = 0, secondary = 0;
  for (const p of parts) {
    if (!p._key) continue;
    const row = shapes.find(s=>s._key===p._CollisionShape)!;
    const def = partShape(p._key);
    expect(def?.key).toBe(row._key);
    expect(def?.type).toBe(row._ShapeType);
    expect(def?.params.map(Math.fround)).toEqual(row._Params);
    if (row._ShapeType === 2) {
      spheres++;
      expect(createPartCollider(p._key,0,0,0,0)).toBeUndefined();
    }
    else if (row._ShapeType === 6) slopes++;
    else if (row._key === 0) soft++;
    else boxes++;
    if (p._SubCollisionShape) {
      const sub = shapes.find(s=>s._key===p._SubCollisionShape)!;
      expect(sub._ShapeType).toBe(1);
      expect(def?.secondary?.key).toBe(sub._key);
      expect(def?.secondary?.params.map(Math.fround)).toEqual(sub._Params);
      secondary++;
    } else expect(def?.secondary).toBeUndefined();
  }
  expect({boxes,soft,slopes,spheres,secondary}).toEqual({boxes:218,soft:90,slopes:4,spheres:66,secondary:7});
});

function instance(id: number, dir = 0) {
  const store = new ChunkStore(16);
  store.ensureChunk(0,0,0);
  store.setBlock(6,3,6,255);
  store.parts.register(id,6,3,6,dir);
  return store;
}

it('samples the continuous terrain slope from world coordinates in all rotations', () => {
  for (const id of [61,176,185,207]) for (const dir of [0,1,2,3]) {
    const store = instance(id,dir);
    expect(store.slopeAt(6,3,6)).toBe(dir);
    expect(store.slopeAt(6,2,6)).toBeUndefined();
    expect(store.collisionHeightAt(6,3,6,blocks)).toBe(0.5);
    for (const f of [-1,0,0.125,0.25,0.75,1,1.25]) {
      const dx = dir & 1 ? f : 0.37;
      const dz = dir & 1 ? 0.87 : f;
      const target = Math.min(1,Math.max(0,dir < 2 ? 1-f : f));
      expect(store.collisionHeightAt(6,3,6,blocks,6+dx,6+dz)).toBeCloseTo(target,6);
    }
    store.setBlock(6,3,6,2);
    expect(store.slopeAt(6,3,6)).toBeUndefined();
    expect(store.collisionHeightAt(6,3,6,blocks)).toBe(1);
    store.setBlock(6,3,6,255);
    expect(store.slopeAt(6,3,6)).toBeUndefined();
    expect(store.collisionHeightAt(6,3,6,blocks)).toBe(1);
  }
});

it('keeps doors walkable without treating arbitrary 255 markers as empty', () => {
  for (const id of [69,70,71,72,73,206]) {
    const s = instance(id);
    expect(s.isSolidAt(6,3,6,blocks)).toBe(false);
    expect(s.getBlock(6,3,6)).toBe(255);
  }
  for (const id of [211,113,312,9999]) {
    expect(isPassablePart(id)).toBe(false);
    expect(instance(id).isSolidAt(6,3,6,blocks)).toBe(true);
  }
});

it('honours physical half steps, travelling portals, thin rail and tall tree dimensions', () => {
  for (const [id,height] of [[30,0.5],[94,0.5],[122,0.5],[145,0.75],[175,0.25],[183,0.01],[193,0.14]]) {
    expect(instance(id).collisionHeightAt(6,3,6,blocks)).toBeCloseTo(height,6);
  }
  const s = instance(31);
  expect(s.collisionHeightAt(6,9,6,blocks)).toBe(1);
  expect(s.collisionHeightAt(6,10,6,blocks)).toBe(0.5);
  expect(s.collisionHeightAt(6,11,6,blocks)).toBe(0);
  s.setBlock(6,3,6,0);
  expect(s.isSolidAt(6,10,6,blocks)).toBe(false);
});

it('rotates the throne back and seat independently, and clips partial-width shapes', () => {
  for (const [dir,dx,dz] of [[0,0,-1],[1,-1,0],[2,0,1],[3,1,0]]) {
    const s = instance(136,dir);
    expect(s.collisionHeightAt(6,3,6,blocks)).toBe(0.5);
    expect(s.collisionHeightAt(6+dx,3,6+dz,blocks)).toBe(1);
    expect(s.collisionHeightAt(6+dx,4,6+dz,blocks)).toBe(1);
    expect(s.collisionHeightAt(6+dx,5,6+dz,blocks)).toBe(0);
    s.setBlock(6,3,6,0);
    expect(s.parts.at(6+dx,4,6+dz)).toBeUndefined();
  }
  const thin = instance(255);
  expect(thin.collisionHeightAt(6,3,6,blocks,6.5,6.05)).toBe(1);
  expect(thin.collisionHeightAt(6,3,6,blocks,6.5,6.95)).toBe(0);
});

it('checks slope orientation and source marker bytes across the complete DQBW catalogue', () => {
  const manifest = read(assets,'real/manifest.json') as { kind: string; path: string; id: string }[];
  const counts = new Map<number,number>();
  const embedded: string[] = [];
  let joined = 0, inverted = 0, raw = 0;
  for (const entry of manifest.filter(r=>r.kind==='world')) {
    const file = parseWorldFile(Uint8Array.from(readFileSync(join(assets,entry.path))).buffer);
    if (file.format !== 'real') throw new Error(entry.id);
    const d = file.diorama;
    const at = (x: number, y: number, z: number) => [x,y,z].join(',');
    const stairs = d.bgParts.filter(p=>partShape(p.id)?.key===20);
    const map = new Map(stairs.map(p=>[at(p.x,p.y,p.z),p]));
    const store = new ChunkStore(16);
    for (const {x,y,z,dir,id} of stairs) {
      counts.set(id, (counts.get(id)??0)+1);
      const voxel = d.cells[dioramaIndex(x,y,z,d.sizeX,d.sizeZ)];
      store.ensureChunk(x>>4,y>>4,z>>4);
      store.setBlock(x,y,z,voxel);
      store.parts.register(id,x,y,z,dir);
      if (voxel === 255) {
        expect(store.slopeAt(x,y,z)).toBe(dir);
        raw++;
      } else {
        expect(store.slopeAt(x,y,z)).toBeUndefined();
        embedded.push([entry.id,id,x,y,z,voxel].join(','));
      }
      const [dx,dz] = [[0,-1],[-1,0],[0,1],[1,0]][dir];
      const next = map.get(at(x+dx,y+1,z+dz));
      if (next?.id===id && next.dir===dir) joined++;
      if (map.get(at(x-dx,y+1,z-dz))?.id===id) inverted++;
    }
  }
  expect(Object.fromEntries(counts)).toEqual({61:1069,176:1308,185:22,207:101});
  expect({joined,inverted,raw}).toEqual({joined:1459,inverted:0,raw:2498});
  expect(embedded).toEqual(['world:stage03_02_joyful05,185,5,0,13,61','world:stage03_02_joyful05,185,13,0,13,61']);
});
