import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {AnimationMixer, LoopOnce, Matrix4, Vector3} from 'three/webgpu';
import type {AnimationClip, Mesh, Object3D} from 'three/webgpu';
import {decodeModel} from '../src/assets/loaders/model';
import type {ManifestEntry, ModelAsset} from '../src/assets/types';
import type {AssetRegistry} from '../src/assets/registry';
import {Wardrobe} from '../src/render/wardrobe';
import {heroPose, movingPose, strikePose} from '../src/player/gait';

const files=JSON.parse(readFileSync('public/assets/real/manifest.json','utf8')) as ManifestEntry[];
const entry=(id:string)=>files.find(e=>e.id===id)!;
const store=new Map<string,ModelAsset>();

// Keep the actual geometry, animation and skinning. Node has no image decoder,
// so remove only material lookups in a private copy, retaining buffer offsets.
async function model(id:string) {
  if (store.has(id)) return store.get(id)!;
  const bytes=readFileSync('public/assets/'+entry(id).path);
  const size=bytes.readUInt32LE(12);
  const json=JSON.parse(bytes.toString('utf8',20,20+size));
  delete json.images; delete json.textures; delete json.materials;
  for(const mesh of json.meshes) for(const p of mesh.primitives) delete p.material;
  if(id.startsWith('character:hero_')) for(const a of json.animations){
    const mode=a.name==='cbbm_put'?'bt_blk_sld':a.name.startsWith('cbnm_')?'bt_emp_sld':'bt_swd_sld';
    expect(a.extras.controller).toMatch('/'+mode+'/'+a.name+'.controller');
    if(a.name.startsWith('cbnm_ladder_')) {
      expect(a.extras.loopTime).toBe(true);
      expect(a.extras.sampleRate).toBe(30);
      expect(a.channels).toHaveLength(55);
      const targets=new Set(a.channels.map((c:{target:{node:number}})=>json.nodes[c.target.node].name));
      for (const bone of ['j_te_l','j_te_r','j_asi_b_l','j_asi_b_r']) expect(targets.has(bone)).toBe(true);
    }
  }
  bytes.write(JSON.stringify(json).padEnd(size),20,size,'utf8');
  const decoded=await decodeModel(bytes,'');
  store.set(id,decoded);
  return decoded;
}
const registry={entry,model} as unknown as AssetRegistry;
type SampleMesh = Mesh & {isMesh:boolean;getVertexPosition(i:number,v:Vector3):Vector3};
type Point = Vector3 & {applyMatrix4(matrix:Matrix4):Vector3};
const transform=(v:Vector3,m:Matrix4)=>(v as Point).applyMatrix4(m);
const location=(node:Object3D)=>new Vector3().setFromMatrixColumn(node.matrixWorld,3);

// Locate a real triangle edge crossing the grip plane. A parent node can
// follow the correct bone while its skinned geometry stays at the origin.
function gripSurface(root:Object3D,shield:boolean) {
  let best=Infinity;
  let sample!:{mesh:SampleMesh;a:number;b:number;t:number;local:Vector3};
  root.traverse(node=>{
    const mesh=node as SampleMesh;
    if(!mesh.isMesh) return;
    const geom=mesh.geometry;
    const attr=geom.getAttribute('position')!;
    const index=geom.getIndex();
    const point=(i:number)=>new Vector3().set(attr.array[3*i],attr.array[3*i+1],attr.array[3*i+2]);
    for(let i=0;i<(index?.count??attr.count);i++){
      const next=i%3===2 ? i-2 : i+1;
      const a=index?.array[i]??i,b=index?.array[next]??next;
      const v=point(a),w=point(b);
      if (!shield && v.y*w.y>0) continue;
      const t=shield || w.y===v.y ? 0 : -v.y/(w.y-v.y);
      const local=v.lerp(w,t);
      const d=local.length();
      if(d<best) {best=d;sample={mesh,a,b,t,local};}
    }
  });
  if(!sample || (!shield && best>.07)) throw Error('Missing handle at item origin: '+best);
  return (plane=0) => {
    const {mesh,a,b,t,local}=sample;
    const start=mesh.getVertexPosition(a,new Vector3()),end=mesh.getVertexPosition(b,new Vector3());
    let u=t,expected=local.clone();
    if(plane) {
      // Shovel shaft spans local Y -0.55..0.525. The right palm slides
      // down it while the left hand takes hold near the old grip.
      const array=mesh.geometry.getAttribute('position')!.array;
      const raw=(i:number)=>new Vector3(array[3*i],array[3*i+1],array[3*i+2]);
      const v=raw(a),w=raw(b);
      u=(plane-v.y)/(w.y-v.y);
      if(!(u>=0 && u<=1)) throw Error('Palm beyond shovel handle');
      expected=v.lerp(w,u);
    }
    const world=transform(start.lerp(end,u),mesh.matrixWorld);
    const error=world.distanceTo(transform(expected,root.matrixWorld));
    if(!(error<.00002)) throw Error('Detached vertex: '+error);
    return world;
  };
}

const attachments=files.filter(e=>e.id.startsWith('equipment:hand_'))
  .map(e=>Number(e.id.split('_').at(-1))).sort((a,b)=>a-b);
const weapons=attachments.filter(n=>n<22||n>28);
const shields=attachments.filter(n=>n>=22&&n<=28);

it('uses the selected movement and first-strike controllers in both published GLBs',async()=>{
  for (const [id,female] of [['c001',false],['c002',true]] as const) {
    const player=await model('character:hero_'+id);
    const names=new Set((player.animations as AnimationClip[]).map(c=>c.name));
    for (const action of ['id','up','down']) {
      const clip=(player.animations as AnimationClip[]).find(c=>c.name==='cbnm_ladder_'+action);
      expect(clip?.duration).toBeCloseTo(action==='id'?1:2/3,5);
    }
    for (const n of [0,...weapons]) {
      const pose=(speed:number)=>heroPose(true,0,speed,undefined,!n,female);
      const list=[pose(0),pose(1.29465),pose(4.4),strikePose(n,false),strikePose(n,true)];
      const pick=n>=12 && n<=21;
      expect(list).toEqual([female?'cbbm_lid0':'cbbm_id0',
        n?'cbbm_walk':'cbnm_walk', n?'cbbm_run':'cbnm_run',
        pick?'cbbm_pick1':n===35?'cbbm_shovel':n?'cbbm_atk1':'cbnm_atk1',
        pick?'cbbm_jpick':n?'cbbm_jatk':'cbnm_jatk']);
      expect(list.every(name=>names.has(name))).toBe(true);
      expect(list.map(movingPose)).toEqual([false,true,true,false,false]);
    }
  }
});

const source='../pipeline/out/data/gop/';
it.skipIf(!existsSync(source+'WeaponModelAsset.json'))('preserves both authored offsets on all 30 attachment models',()=>{
  const data=JSON.parse(readFileSync(source+'WeaponModelAsset.json','utf8')).assetList;
  for (const id of attachments) {
    const row=data.find((r:{_SelfId:number})=>r._SelfId===id);
    expect(entry('equipment:hand_'+id).meta?.attach).toEqual([0,1].map(i=>[
      row._AttachTransXs[i],row._AttachTransYs[i],row._AttachTransZs[i],
      row._AttachRotateXs[i],row._AttachRotateYs[i],row._AttachRotateZs[i],row._AttachScales[i],
    ]));
  }
});

it('uses the current placement pose even when an older load finishes later',async()=>{
  const id='character:hero_c001';
  const root=(await model(id)).scene;
  let release!:()=>void;
  const waiting=new Promise<void>(resolve=>{release=resolve;});
  const delayed={entry,model:async (key:string)=>{
    if (key==='equipment:hand_12') await waiting;
    return model(key);
  }} as unknown as AssetRegistry;
  const wardrobe=new Wardrobe(root,delayed,id);
  const held=(socket:string)=>{
    let result;
    root.getObjectByName(socket)!.traverse(n=>{if(n.userData.weaponModel)result=n.userData.weaponModel;});
    return result;
  };
  const first=wardrobe.wear({male:60,female:81,weapon:12,shield:0});
  const current=wardrobe.wear({male:60,female:81,weapon:35,shield:0});
  wardrobe.pose(true);
  await current;
  expect(held('n_buki_sebo')).toBe(35);
  expect(held('n_buki_r')).toBeUndefined();
  release();
  await first;
  wardrobe.pose(false);
  expect(held('n_buki_r')).toBe(35);
  expect(held('n_buki_sebo')).toBeUndefined();
  wardrobe.dispose();
});

const stowed=(clip:AnimationClip)=>clip.name==='cbbm_put'||clip.name.startsWith('cbnm_ladder_');
// Wrist to projected shaft grip at equal blend weights on each original rig.
const shaftMidpoints:Readonly<Record<string,number>>={
  'cbbm_dokkan_1/cbbm_shovel':.14163596,
  'cbbm_dokkan_2/cbbm_shovel':.14163595,
  'cbbm_shovel/cbbm_dokkan_1':.1410924,
  'cbbm_shovel/cbbm_dokkan_2':.1410699,
};
for(const hero of ['c001','c002']) it(hero+' holds each attachment through every clip and ordered cross-fade',async()=>{
  const id='character:hero_'+hero;
  const {scene,animations}=await model(id);
  const clips=animations as AnimationClip[];
  expect(clips).toHaveLength(28);
  for(const [name,frames] of Object.entries({cbbm_atk2:35,cbbm_sht_carve2:47,cbbm_dokkan_1:9,cbbm_dokkan_2:45})) {
    expect(clips.find(c=>c.name===name)?.duration).toBeCloseTo(frames/30,5);
  }
  expect(weapons).toHaveLength(23);
  expect(shields).toHaveLength(7);
  const wardrobe=new Wardrobe(scene,registry,id);
  const mixer=new AnimationMixer(scene);
  const bone=(name:string)=>scene.getObjectByName(name)!;
  const palm=bone('e_te_r'), arm=bone('j_ude_b_l'),wrist=bone('j_te_r');
  const left=bone('n_buki_tate_l'),right=bone('n_buki_r'),back=bone('n_buki_sebo');
  const samples:Record<string,number>={};
  const maxima={palm:0,mesh:0,wrist:0,shield:0,back:0};
  const peak=(k:keyof typeof maxima,value:number,limit:number)=>{
    if(!(value<limit)) throw Error(hero+' '+k+' '+value+' >= '+limit);
    maxima[k]=Math.max(maxima[k],value);
  };
  let frames=0,transitions=0;
  for (const [i,weapon] of [...weapons,...Array<number>(shields.length).fill(35)].entries()) {
    const shield=shields[i%shields.length];
    await wardrobe.wear({male:60,female:81,weapon,shield});
    const held:Object3D[]=[];
    scene.traverse(n=>{if(n.userData.weaponModel || n.userData.shieldModel) held.push(n);});
    expect(held).toHaveLength(2);
    const item=held.find(n=>n.userData.weaponModel===weapon)!;
    const guard=held.find(n=>n.userData.shieldModel===shield)!;
    const handPoint=gripSurface(item,false), shieldPoint=gripSurface(guard,true);
    const offsets=entry('equipment:hand_'+weapon).meta!.attach as number[][];
    function check(placing:boolean,hammerShovelBlend?:number) {
      wardrobe.pose(placing);
      scene.position.set(frames%60*.06,2,3+Math.sin(frames*.1));
      scene.rotation.y=frames*.016;
      scene.updateMatrixWorld(true);
      if(item.parent!==(placing?back:right) || guard.parent!==left) throw Error('Wrong mount');
      const [x,y,z,rx,ry,rz,s]=offsets[+placing];
      const expected=transform(new Vector3(x,y,-z),item.parent.matrixWorld);
      if (location(item).distanceTo(expected)>.00001 || item.scale.x!==s ||
        item.rotation.x!==-rx || item.rotation.y!==-ry || item.rotation.z!==rz) throw Error('Wrong offset');
      const grip=location(item);
      let slide=0;
      if (weapon===35 && !placing) {
        const axis=new Vector3().setFromMatrixColumn(item.matrixWorld,1);
        slide=axis.dot(location(palm).sub(grip))/axis.lengthSq();
        grip.add(axis.multiplyScalar(slide));
      }
      const point=handPoint(slide);
      if(placing) peak('back',point.distanceTo(location(back)),.13);
      else {
        peak('palm',grip.distanceTo(location(palm)),.06);
        peak('mesh',point.distanceTo(location(palm)),.09);
        const wristDistance=grip.distanceTo(location(wrist));
        // A synthetic halfway switch between charged hammer and two-handed
        // shovel projects the palm farther down the shaft. Pin that exact
        // native blend. Keep the old limits on actual palm and mesh contact.
        if(hammerShovelBlend)expect(wristDistance).toBeCloseTo(hammerShovelBlend,6);
        peak('wrist',wristDistance,hammerShovelBlend ? .142 : .14);
      }
      peak('shield',shieldPoint().distanceTo(location(arm)),.34);
      if(guard.position.distanceTo(new Vector3(0,-.05,-.03))>.00001) throw Error('Shield offset');
      frames++;
    }
    const action=(clip:AnimationClip)=>{
      const act=mixer.clipAction(clip).reset().setLoop(LoopOnce,1).setEffectiveWeight(1).play();
      act.clampWhenFinished=true;
      return act;
    };
    for(const clip of clips) {
      if ((clip.name==='cbbm_shovel') !== (i>=weapons.length)) continue;
      const a=action(clip);
      const ticks=Math.round(clip.duration*60);
      expect(ticks).toBeGreaterThan(0);
      samples[clip.name]=ticks+1;
      for(let t=0;t<=ticks;t++){
        a.time=clip.duration*t/ticks;
        mixer.update(0);
        check(stowed(clip));
      }
      mixer.stopAllAction();
    }
    for(const from of clips) for(const to of clips) {
      if(from===to) continue;
      if ((from.name==='cbbm_shovel'||to.name==='cbbm_shovel') !== (i>=weapons.length)) continue;
      const a=action(from),b=action(to);
      for(const weight of [0,.003,.12,.5,.88,.997,1]){
        a.time=from.duration*(.21+.73*weight);
        b.time=to.duration*(.02+.68*weight);
        a.setEffectiveWeight(1-weight);b.setEffectiveWeight(weight);
        mixer.update(0);
        const shaftBlend=weight===.5 ? shaftMidpoints[from.name+'/'+to.name] : undefined;
        check((weight<1 && stowed(from)) || (weight>0 && stowed(to)),shaftBlend);
        transitions++;
      }
      mixer.stopAllAction();
    }
  }
  wardrobe.dispose();
  scene.traverse(n=>{if(n.userData.weaponModel || n.userData.shieldModel) throw Error('Attachment leaked');});
  const out=process.env.DQB_GRIP_OUT;
  if(out) writeFileSync(out+'/'+hero+'.json',JSON.stringify({hero,weapons,shields,samples,frames,transitions,maxima},null,2));
},30000);
