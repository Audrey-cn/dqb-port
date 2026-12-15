import type {Object3D,Scene} from 'three/webgpu';
import type {ChunkManager} from '../world/chunk-manager';

type Anchor = {x:number;z:number};
const anchors = new WeakMap<Object3D,Anchor>();

/** Batches never cross a 16×16 cell. Use the record's actual cell for
 * static props, and the live root position for moving actors. */
export function onTerrain(root:Object3D, anchor:Anchor=root.position):void {
  anchors.set(root,anchor);
}

/** A site may span many terrain columns. Keep its meshes ready, but hide
 * any without a first terrain mesh underneath for the duration of this
 * draw only. Preserve plot-hidden NPCs and the original model visibility. */
export function renderField(scene:Scene,terrain:Pick<ChunkManager,'columnReady'>,draw:()=>void):void {
  const hidden:Object3D[]=[];
  const columns=new Map<number,boolean>();
  for(const root of (scene as Scene & {children:readonly Object3D[]}).children){
    if(!root.visible)continue;
    const p=anchors.get(root);
    if(!p)continue;
    const cx=Math.floor(p.x/16),cz=Math.floor(p.z/16),k=cx+65536*cz;
    let ready=columns.get(k);
    if(ready===undefined)columns.set(k,ready=terrain.columnReady(cx,cz));
    if(!ready){
      root.visible=false;
      hidden.push(root);
    }
  }
  try {draw();}
  finally {for(const root of hidden)root.visible=true;}
}
