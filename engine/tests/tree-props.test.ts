import {existsSync,readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {InstancedMesh,Matrix4,Mesh,Scene,Vector3,type Object3D} from 'three/webgpu';
import type {AssetRegistry} from '../src/assets/registry';
import type {ManifestEntry} from '../src/assets/types';
import {parseDioramaWorld,type SpawnRecord} from '../src/assets/world-format';
import {BgPartRenderer,bgPartMatrixElements,parseBgPartTable} from '../src/game/bgparts';
import {lampSources} from '../src/render/lamps';
import {createPartCollider,isPassablePart} from '../src/world/part-collision';

const ids=[42,221,253,22,23,27,28,29,31,30,32,33,34,35,249,36,37,38,39,40,1,2,9,12,13];
const assets='public/assets/';
const index=assets+'real/bgp/index.json';
const registry={baseUrl:assets} as AssetRegistry;
const table=parseBgPartTable(existsSync(index)?JSON.parse(readFileSync(index,'utf8')):{parts:[]});
const markers=(id:number)=>[0,1,2,3].map(dir=>({id,x:2+3*dir,y:7,z:6,dir}));
const key=(r:SpawnRecord)=>[r.x,r.y,r.z].join(',');

function meshes(root:Object3D) {
  const draws:Mesh[]=[];
  root.updateMatrixWorld(true);
  root.traverseVisible(node=>{if (node instanceof Mesh) draws.push(node);});
  return draws;
}

// GLB v1 stores raw Unity vertex positions. Retain a private copy of them
// before loading. Exclude image requests in Node, as in grip.test.ts.
// v2.2（Meshopt 落地）：shipped BGP 带 EXT_meshopt_compression 时 bufferView
// 为压缩流且 quantize 会压紧共享 accessor（顶点重排），裸 Unity float 布局只
// 存在于 pipeline 原件——顶点保序参照与引擎载入副本一律改用原件（POSITION
// 未量化，解码字节与原件恒等；产物侧等价性由 pipeline/tools/v22-meshopt-bgp.mjs
// 回读校验 + artifacts/screenshots/v2.2-polish 像素平价留证）。
function source(url:string) {
  let file=url;
  {
    const probe=gunzipSync(readFileSync(url));
    const l=probe.readUInt32LE(12);
    const d=JSON.parse(probe.toString('utf8',20,l+20));
    if ((d.extensionsUsed??[]).includes('EXT_meshopt_compression')) {
      file=url.replace('public/assets/real/bgp/','../pipeline/out/art/bgp/').replace(/\.glb\.gz$/,'.glb');
    }
  }
  const data=file.endsWith('.gz')?gunzipSync(readFileSync(file)):readFileSync(file);
  const length=data.readUInt32LE(12);
  const doc=JSON.parse(data.toString('utf8',20,length+20));
  const positions:Float32Array[]=[];
  delete doc.images; delete doc.textures; delete doc.materials;
  for (const mesh of doc.meshes) for (const p of mesh.primitives) {
    delete p.material;
    const a=doc.accessors[p.attributes.POSITION];
    const offset=28+length+(doc.bufferViews[a.bufferView].byteOffset??0)+(a.byteOffset??0);
    positions.push(new Float32Array(data.buffer,data.byteOffset+offset,a.count*3));
  }
  const json=Buffer.from(JSON.stringify(doc));
  data.fill(32,20,20+length);
  json.copy(data,20);
  return {positions,response:new Response(Uint8Array.from(data))};
}

function transform(m:number[],x:number,y:number,z:number) {
  return [0,1,2].map(i=>m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12]);
}

// Independent Unity CreateModel / GetWorldPositionXZ reference. Read raw
// source positions before mirrorLegacyGeometry. No engine yaw helper.
function error(draw:Mesh,raw:Float32Array,r:SpawnRecord,index?:number) {
  const {x:w,z:d}=table.get(r.id)!.cell;
  const matrix=new Matrix4();
  if (index!==undefined) (draw as InstancedMesh).getMatrixAt(index,matrix);
  const m=matrix.premultiply(draw.matrixWorld).elements;
  const vertices=draw.geometry.getAttribute('position')!.array;
  expect(vertices.length).toBe(raw.length);
  let worst=0;
  for (let i=0;i<raw.length;i+=3) {
    const x=raw[i],z=raw[i+2];
    const [dx,dz]=[
      [w/2-x,1-d/2+z],[1-d/2+z,1-w/2+x],[1-w/2+x,d/2-z],[d/2-z,w/2-x],
    ][r.dir];
    const [a,b,c]=transform(m,vertices[i],vertices[i+1],vertices[i+2]);
    worst=Math.max(worst,Math.abs(a-r.x-dx),Math.abs(b-r.y-raw[i+1]),Math.abs(c-r.z-dz));
  }
  return worst;
}

afterEach(()=>vi.unstubAllGlobals());
describe.skipIf(!existsSync(index))('chapter-one town pedestal',()=>{
  const counts=(root:Object3D)=>meshes(root).map(m=>m.geometry.getIndex()!.count);
  it('keeps only the intended level, including when the save loads before the GLB',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    const fetch=vi.fn((url:string)=>source(url).response);
    vi.stubGlobal('fetch',fetch);
    const r={id:189,x:18,y:3,z:16,dir:1};
    const raw=source(assets+table.get(r.id)!.glb).positions;
    const pending=renderer.renderMarkers([r]);
    renderer.setFlagRaised(false);
    await pending;
    expect(counts(scene)).toEqual([2316]);
    expect(error(meshes(scene)[0],raw[0],r)).toBeLessThan(1e-5);
    renderer.setFlagRaised(true);
    renderer.setFlagRaised(true);
    expect(counts(scene)).toEqual([732,2514]);
    meshes(scene).forEach((m,i)=>expect(error(m,raw[i+1],r)).toBeLessThan(1e-5));
    renderer.setFlagRaised(false);
    expect(counts(scene)).toEqual([2316]);
    renderer.removeAt(key(r));
    expect(counts(scene)).toEqual([]);
    const instance=await renderer.place(189,r.x,r.y,r.z,r.dir);
    expect(instance!.scene.position).toMatchObject({x:17.5,y:3,z:15.5});
    expect(counts(scene)).toEqual([2316]);
    renderer.removeAt(key(r));
    renderer.setFlagRaised(true);
    expect(counts(instance!.scene)).toEqual([2316]);
    expect(fetch).toHaveBeenCalledTimes(1);
    renderer.dispose();
  });
  it('keeps raised by default and never batches incompatible flag variants or changes chapter two',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    vi.stubGlobal('fetch',(url:string)=>source(url).response);
    await renderer.renderMarkers(markers(189));
    expect(counts(scene)).toEqual([732,2514,732,2514,732,2514,732,2514]);
    expect(meshes(scene).some(m=>m instanceof InstancedMesh)).toBe(false);
    const other=(await renderer.place(190,17,1,8,0))!.scene;
    const original=counts(other);
    expect(original).toHaveLength(2);
    renderer.setFlagRaised(false);
    expect(counts(scene)).toEqual([2316,2316,2316,2316,...original]);
    renderer.dispose();
    renderer.setFlagRaised(true);
    expect(counts(scene)).toEqual([]);
  });
});

describe.skipIf(!existsSync(index))('tree and ground cover geometry',()=>{
  it('matches raw Unity vertices for standalone, instanced and compacted GLBs in all four directions',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    const fetch=vi.fn((url:string)=>source(url).response);
    vi.stubGlobal('fetch',fetch);
    for (const id of ids) {
      const raw=source(assets+table.get(id)!.glb).positions;
      const records=markers(id);
      for (const r of records) {
        const placed=await renderer.place(id,r.x,r.y,r.z,r.dir);
        const draws=meshes(placed!.scene);
        expect(draws.length).toBeGreaterThan(0);
        draws.forEach((draw,p)=>expect(error(draw,raw[p],r)).toBeLessThan(1e-5));
        renderer.removeAt(key(r));
      }
      await renderer.renderMarkers(records);
      const draws=meshes(scene);
      expect(draws.length).toBeGreaterThan(0);
      for (const index of [1,0,1,0]) {
        draws.forEach((draw,p)=>{
          expect(draw).toBeInstanceOf(InstancedMesh);
          expect((draw as InstancedMesh).count).toBe(records.length);
          records.forEach((r,i)=>expect(error(draw,raw[p],r,i)).toBeLessThan(1e-5));
        });
        renderer.removeAt(key(records[index]));
        const last=records.pop()!;
        if (index<records.length) records[index]=last;
      }
      expect(meshes(scene)).toHaveLength(0);
      expect(renderer.summary.markerInstances).toBe(0);
    }
    expect(fetch).toHaveBeenCalledTimes(ids.length);
    renderer.dispose();
  });

  it('keeps low trunk centres on the primary boxes across actual map anchors',()=>{
    const roots=new Map<number,number[]>();
    for (const id of ids) {
      const v=source(assets+table.get(id)!.glb).positions[0];
      let lowest=Infinity;
      for(let i=1;i<v.length;i+=3) lowest=Math.min(lowest,v[i]);
      roots.set(id,[0,2].map(axis=>{
        const low=[];
        for(let i=0;i<v.length;i+=3) if(v[i+1]<lowest+.2) low.push(v[i+axis]);
        return (Math.min(...low)+Math.max(...low))/2;
      }));
    }
    const manifest=JSON.parse(readFileSync(assets+'real/manifest.json','utf8')) as ManifestEntry[];
    const maps=manifest.filter(e=>e.kind==='world');
    const counts=new Map<number,number>();
    for (const {path} of maps) {
      const world=parseDioramaWorld(Uint8Array.from(readFileSync(assets+path)).buffer);
      for (const r of world.bgParts) {
        const root=roots.get(r.id);
        if (!root) continue;
        counts.set(r.id,1+(counts.get(r.id)??0));
        const m=bgPartMatrixElements(r,table.get(r.id)!.cell);
        const [x,,z]=transform(m,root[0],0,-root[1]);
        const physical=createPartCollider(r.id,r.x,r.y,r.z,r.dir);
        if (!physical) {
          expect(isPassablePart(r.id)).toBe(true);
          continue;
        }
        const b=physical.boxes[0];
        const centreError=Math.max(Math.abs(x-(b.minX+b.maxX)/2),Math.abs(z-(b.minZ+b.maxZ)/2));
        expect(centreError,path+' #'+r.id+' '+key(r)).toBeLessThan(.06);
      }
    }
    expect(maps.length).toBeGreaterThanOrEqual(342);
    expect([23,42,221,253].map(id=>counts.get(id))).toEqual([18,50,259,79]);
  });

  it('retries failed preparation and replaces a temporary marker exactly once',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    const fetch=vi.fn((url:string)=>source(url).response)
      .mockImplementationOnce(()=>new Response(null,{status:503}))
      .mockImplementationOnce(()=>new Response(null,{status:503}));
    vi.stubGlobal('fetch',fetch);
    expect(await renderer.prepare(30)).toBe(false);
    expect(meshes(scene)).toHaveLength(0);
    expect(await renderer.place(30,1,2,3,0,true)).toBeNull();
    expect(meshes(scene)).toHaveLength(1);
    expect(renderer.summary.missing).toBe(1);
    expect(await Promise.all([renderer.prepare(30),renderer.prepare(30)])).toEqual([true,true]);
    expect(await renderer.place(30,1,2,3,0,true)).not.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(renderer.summary).toMatchObject({placed:1,missing:0});
    renderer.removeAt('1,2,3');
    expect(meshes(scene)).toHaveLength(0);
    renderer.dispose();
  });

  it('invalidates pending markers on removal, replacement, duplicate anchors and scene disposal',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    vi.stubGlobal('fetch',(url:string)=>source(url).response);
    const r=markers(31)[0];
    const pending=renderer.renderMarkers([r,r,...markers(31).slice(1)]);
    renderer.removeAt(key(r));
    await pending;
    expect(renderer.summary.markerInstances).toBe(3);
    const old=renderer.place(31,r.x,r.y,r.z,0,true);
    const stump=renderer.place(30,r.x,r.y,r.z,0,true);
    expect(await old).toBeNull();
    expect((await stump)?.key).toBe(30);
    expect(renderer.summary.placed).toBe(1);
    const pendingFallback=renderer.renderMarkers([{...r,id:99999}]);
    const loading=renderer.place(221,r.x,r.y,r.z,0,true);
    renderer.dispose();
    await pendingFallback;
    expect(await loading).toBeNull();
    expect(await renderer.prepare(31)).toBe(false);
    expect(meshes(scene)).toHaveLength(0);
  });
});

describe.skipIf(!existsSync(index))('native part lights and switches',()=>{
  it('retains the closest six shader lights with a stable tie order and no stale entries',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    vi.stubGlobal('fetch',(url:string)=>source(url).response);
    for(const x of [2,-2,12,-12,4,-4,9,-9,8,-8,0,40]) await renderer.place(82,x,0,0,0);
    const eye=new Vector3(.5,1,.5);
    const lamps=lampSources(scene,eye,0);
    expect(lamps).toHaveLength(11);
    const buffer:typeof lamps=[];
    for(const x of [.5,-2,3,7,2,10]){
      eye.x=x;
      const expected=[...lamps].sort((a,b)=>a.centre.distanceTo(eye)-b.centre.distanceTo(eye)).slice(0,6);
      expect(lampSources(scene,eye,0,0,6,buffer)).toBe(buffer);
      expect(buffer).toEqual(expected);
    }
    expect(lampSources(scene,eye,0,0,0,buffer)).toHaveLength(0);
    expect(lampSources(new Scene(),eye,0,0,6,buffer)).toHaveLength(0);
    expect(lamps).toHaveLength(11);
    renderer.dispose();
  });

  it('uses exact point centres, colours and emitter mounts, including both three-arm candles',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    vi.stubGlobal('fetch',(url:string)=>source(url).response);
    const all=table.all().filter(p=>p.lightRadius>0);
    expect(all).toHaveLength(15);
    const eye=new Vector3(0,2,4);
    for (const part of all) for(const dir of [0,1,2,3]) {
      const id=part.key;
      const root=(await renderer.place(id,0,0,0,dir))!.scene;
      const lights=lampSources(scene,eye,0);
      expect(lights).toHaveLength(1);
      const lamp=lights[0];
      expect(lamp.radius).toBe(part.lightRadius);
      expect(lamp.centre).toEqual(new Vector3(root.position.x,
        part.cell.y*.5+(id===307 ? .5 : 0),root.position.z));
      expect(lamp.colour.x).toBe(id>=306 ? 110/255 : 1);
      expect(lamp.colour.y).toBe(id===230 ? 0 : id>=306 ? 222/255 : 154/255);
      expect(lamp.flames.length).toBe([82,230,306,307].includes(id)?0:id===83||id===84?3:1);
      if (id===84) {
        const f=lamp.flames[1];
        expect(f.position.y-f.scale.y*.5).toBeCloseTo(.885);
        const p=f.position.clone().applyEuler(root.rotation);
        expect(p.x).toBeCloseTo([0,-.23,0,.23][dir]);
        expect(p.z).toBeCloseTo([-.23,0,.23,0][dir]);
      }
      const allowed=![81,107,151,153].includes(id);
      expect(renderer.setLight('0,0,0',false)).toBe(allowed);
      expect(lampSources(scene,eye,0)).toHaveLength(allowed?0:1);
      expect(lamp.flames.every(s=>s.visible===!allowed)).toBe(true);
      renderer.removeAt('0,0,0');
      expect(renderer.offLights).toEqual([]);
      expect(lampSources(scene,eye,0)).toHaveLength(0);
    }
    renderer.dispose();
  });

  it('toggles a five-wide plane once per lamp footprint, animates the cap only and restores state',async()=>{
    const scene=new Scene(),renderer=new BgPartRenderer(scene,registry,table);
    vi.stubGlobal('fetch',(url:string)=>source(url).response);
    const anchor={x:10,y:1,z:10};
    const plate=(await renderer.place(171,10,1,10,0))!.scene;
    const draws=meshes(plate);
    expect(draws).toHaveLength(2);
    await renderer.place(78,8,2,8,0);
    await renderer.place(82,8,1,8,0);
    await renderer.place(83,13,2,8,0);
    // The second x-cell is in range, two z-cells overlap the plane.
    await renderer.place(307,13,2,10,2);
    await renderer.place(81,9,2,11,0);
    expect(renderer.toggleBySwitch(anchor,171)).toEqual(['8,2,8','13,2,10']);
    const off=renderer.offLights;
    expect(off).toEqual(['8,2,8','13,2,10']);
    const advance=(dt:number)=>lampSources(scene,new Vector3(),0,dt);
    advance(.05);
    expect(draws[0].position.y).toBe(0);
    expect(draws[1].position.y).toBeCloseTo(-54*.3/128);
    advance(3.2);
    expect(Math.abs(draws[1].position.y)).toBe(0);
    expect(renderer.toggleBySwitch(anchor,171)).toEqual(off);
    expect(renderer.offLights).toEqual([]);
    const wall=(await renderer.place(172,10,1,10,3))!.scene;
    const button=meshes(wall);
    expect(renderer.toggleBySwitch(anchor,172)).toEqual(['8,1,8']);
    advance(.1);
    expect(button[0].position.z).toBe(0);
    expect(button[1].position.z).toBeCloseTo(.7);
    advance(3.2);
    expect(button[1].position.z).toBe(0);
    renderer.removeAt('8,1,8');
    expect(renderer.offLights).toEqual([]);
    for (const key of off) renderer.setLight(key,false);
    expect(renderer.offLights).toEqual(off);
    renderer.dispose();
    expect(advance(1)).toHaveLength(0);
  });
});
