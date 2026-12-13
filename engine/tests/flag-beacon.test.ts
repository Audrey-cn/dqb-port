import {expect,it} from 'vitest';
import {Mesh, Scene} from 'three/webgpu';
import {CutsceneFx} from '../src/render/cutscene-fx';

it('stops driving removed light columns, including repeated survey/ceremony transitions',()=>{
  const scene=new Scene(),fx=new CutsceneFx(scene);
  for(let i=0;i<2;i++){
    fx.lightPillar(17.5,3,15.5);
    const visible:Mesh[]=[];
    scene.traverse(m=>{if(m instanceof Mesh)visible.push(m);});
    expect(visible.length).toBeGreaterThan(0);
    fx.update(.1,null);
    const size=visible[0].scale.x;
    fx.hideLightPillar();
    fx.update(.3,null);
    expect(visible[0].scale.x).toBe(size);
    expect(fx.pillarActive).toBe(false);
    expect(visible.every(m=>!!m.geometry.getAttribute('color'))).toBe(true);
  }
  fx.dispose();
});
