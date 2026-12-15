import {expect,it} from 'vitest';
import {BoxGeometry,Group,Mesh,MeshBasicMaterial,Scene} from 'three/webgpu';
import {onTerrain,renderField} from '../src/render/field-visibility';
import {PartBatches} from '../src/render/part-batches';

it('culls models over missing terrain, not a hidden quest actor, and restores after rendering',()=>{
  const actor=new Group(),pillar=new Group(),ground=new Group(),hidden=new Group(),scene=new Scene();
  scene.add(actor,pillar,ground,hidden);
  onTerrain(actor);onTerrain(hidden);
  onTerrain(pillar,{x:32,z:64});
  actor.position.x=15.5;
  hidden.visible=false;
  const columns={columnReady:(cx:number,cz:number)=>cx===0&&cz===0};
  renderField(scene,columns,()=>{
    expect([actor.visible,pillar.visible,ground.visible,hidden.visible]).toEqual([true,false,true,false]);
  });
  actor.position.x=16;
  expect(()=>renderField(scene,columns,()=>{
    expect([actor.visible,pillar.visible]).toEqual([false,false]);
    throw Error('interrupted draw');
  })).toThrow('interrupted draw');
  expect([actor.visible,pillar.visible,ground.visible,hidden.visible]).toEqual([true,true,true,false]);
});

it('splits and culls batches by support column and releases all empty GPU batches',()=>{
  const scene=new Scene(),batch=new PartBatches(scene);
  const source=new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial());
  const records=[0,1,16,17].map(x=>({x,y:1,z:0,dir:0}));
  const visible=()=>{
    let count=0;
    scene.traverseVisible(n=>{if(n instanceof Mesh)count++;});
    return count;
  };
  for(let i=0;i<4;i++){
    expect(batch.add(source,{x:1,y:1,z:1},records)).toBe(true);
    expect(visible()).toBe(2);
    renderField(scene,{columnReady:x=>x===1},()=>expect(visible()).toBe(1));
    for(const r of records)expect(batch.remove([r.x,r.y,r.z].join(','))).toBe(true);
    let total=0;
    scene.traverse(n=>{if(n instanceof Mesh)total++;});
    expect(total).toBe(0);
  }
  batch.dispose();
});
