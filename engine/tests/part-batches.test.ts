import { describe,expect,it } from 'vitest';
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Scene } from 'three/webgpu';
import { PartBatches } from '../src/render/part-batches';
import { bgPartModelCentre, bgPartRotationY } from '../src/game/bgpart-geometry';

const records = [0,1,2,3].map(dir=>({dir,x:dir*3,y:1,z:7}));
const cell = {x:2,y:1,z:3};
function source() {
  const root = new Group();
  const a = new Mesh(new BoxGeometry(1,2,3),new MeshBasicMaterial());
  a.position.set(.2,1.25,-.27);
  a.rotation.y=.42;
  root.add(a,new Mesh(new BoxGeometry(2,1,2),new MeshBasicMaterial()));
  return root;
}
describe('static prop batching',()=>{
  it('preserves native map transforms and local offsets for all four rotations',()=>{
    const root=source(), scene=new Scene(), batch=new PartBatches(scene);
    expect(batch.add(root,cell,records)).toBe(true);
    scene.updateMatrixWorld(true);
    const draws:InstancedMesh[]=[];
    scene.traverse(n=>{if(n instanceof InstancedMesh) draws.push(n);});
    expect(draws).toHaveLength(2);
    records.forEach((r,i)=>{
      const position=bgPartModelCentre(r,cell,r.dir);
      const clone=root.clone(true);
      clone.position.set(position.x,position.y,position.z);
      clone.rotation.y=bgPartRotationY(r.dir+2);
      clone.updateMatrixWorld(true);
      let primitive=0;
      clone.traverse(n=>{
        if(!(n instanceof Mesh))return;
        const mesh=draws[primitive++], matrix=new Matrix4();
        mesh.getMatrixAt(i,matrix);
        expect(matrix.determinant()).toBeGreaterThan(0);
        matrix.premultiply(mesh.matrixWorld).elements.forEach((x,j)=>expect(x).toBeCloseTo(n.matrixWorld.elements[j],5));
      });
    });
    expect(batch.remove('3,1,7')).toBe(true);
    expect(batch.remove('3,1,7')).toBe(false);
    expect(batch.remove('9,1,7')).toBe(true);
    for(const mesh of draws) expect(mesh.count).toBe(2);
    batch.dispose();
    for(const mesh of draws) expect(mesh.parent).toBeNull();
  });
  it('does not batch partial transparent assemblies or unique props',()=>{
    const root=source(), batches=new PartBatches(new Scene());
    expect(batches.add(root,cell,records.slice(0,1))).toBe(false);
    root.add(new Mesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({transparent:true})));
    expect(batches.add(root,cell,records)).toBe(false);
  });
});
